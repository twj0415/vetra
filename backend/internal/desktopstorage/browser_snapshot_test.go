package desktopstorage

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestBrowserSnapshotResumesAndKeepsSource(t *testing.T) {
	dir := t.TempDir()
	store := NewBrowserSnapshots(dir, "workspace-a")
	newCollection := func(name, payload string) BrowserCollection {
		return BrowserCollection{Name: name, Count: 1, Checksum: fmt.Sprintf("%x", sha256.Sum256([]byte(payload))), Payload: payload}
	}
	drafts := newCollection("canvas-drafts", `[["infinite-canvas:sync-draft-index:user:workspace-a","[]"]]`)
	drawings := newCollection("drawings", `[["workspace-a:project:drawing",["object",[]]]]`)
	snapshot := BrowserSnapshot{SnapshotVersion: 1, SourceAppVersion: "test", SourceScope: "workspace-a", Collections: []BrowserCollection{drafts, drawings}}
	if pending, err := store.Pending(); err != nil || pending != nil {
		t.Fatalf("unstaged snapshot = %v, %v", pending, err)
	}
	badScope := snapshot
	badScope.SourceScope = "workspace-b"
	if err := saveStorageMetadata(dir, browserSnapshotFile, badScope); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Pending(); err != ErrInvalidBrowserSnapshot {
		t.Fatalf("cross-scope snapshot = %v", err)
	}
	if err := saveStorageMetadata(dir, browserSnapshotFile, snapshot); err != nil {
		t.Fatal(err)
	}
	staged, err := store.Pending()
	if err != nil || staged == nil {
		t.Fatalf("pending snapshot = %#v, %v", staged, err)
	}
	if _, err := store.Commit(staged.Receipt.SnapshotID, drafts.Name, drawings.Checksum, 0); err != ErrInvalidBrowserSnapshot {
		t.Fatalf("bad commit = %v", err)
	}
	if _, err := store.Commit(staged.Receipt.SnapshotID, drafts.Name, drafts.Checksum, drafts.Count+1); err != ErrInvalidBrowserSnapshot {
		t.Fatalf("invalid conflict count = %v", err)
	}
	if _, err := store.Commit(staged.Receipt.SnapshotID, drafts.Name, drafts.Checksum, 1); err != nil {
		t.Fatal(err)
	}
	store = NewBrowserSnapshots(dir, "workspace-a")
	pending, err := store.Pending()
	if err != nil || pending == nil || pending.Receipt.Committed[drafts.Name] != drafts.Checksum || pending.Receipt.Conflicts[drafts.Name] != 1 || pending.Receipt.Complete {
		t.Fatalf("persisted receipt = %#v, %v", pending, err)
	}
	if _, err := store.Commit(staged.Receipt.SnapshotID, drafts.Name, drafts.Checksum, 1); err != nil {
		t.Fatal(err)
	}
	receipt, err := store.Commit(staged.Receipt.SnapshotID, drawings.Name, drawings.Checksum, 0)
	if err != nil || !receipt.Complete {
		t.Fatalf("final commit = %#v, %v", receipt, err)
	}
	if pending, err := store.Pending(); pending != nil || err != nil {
		t.Fatalf("completed snapshot = %#v, %v", pending, err)
	}
	if _, err := os.Stat(filepath.Join(dir, browserSnapshotFile)); err != nil {
		t.Fatalf("source snapshot disappeared: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, browserSnapshotFile), []byte(`{"sourceScope":"unknown"}`), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Pending(); err != ErrInvalidBrowserSnapshot {
		t.Fatalf("corrupted snapshot = %v", err)
	}
}

func TestBrowserSnapshotChunksMustMatchStagedManifest(t *testing.T) {
	dir := t.TempDir()
	store := NewBrowserSnapshots(dir, "workspace-a")
	part := []byte("some attachment bytes")
	digest := browserChunkHash(part)
	payload := fmt.Sprintf(`[["video:workspace-a:media",["blob-chunks","video/mp4",[%q]]]]`, digest)
	entry := BrowserCollection{Name: "media", Count: 1, Checksum: browserChunkHash([]byte(payload)), Payload: payload}
	snapshot := BrowserSnapshot{SnapshotVersion: 2, SourceAppVersion: "test", SourceScope: "workspace-a", Collections: []BrowserCollection{entry}, Chunks: map[string]int{digest: len(part)}}
	if err := saveStorageMetadata(dir, browserSnapshotFile, snapshot); err != nil {
		t.Fatal(err)
	}
	staged, err := store.Pending()
	if err != nil || staged == nil {
		t.Fatalf("pending snapshot = %#v, %v", staged, err)
	}
	if _, err := store.ReadChunk(staged.Receipt.SnapshotID, digest); err == nil {
		t.Fatal("read a missing attachment")
	}
	if err := store.writeChunk(digest, part); err != nil {
		t.Fatal(err)
	}
	store = NewBrowserSnapshots(dir, "workspace-a")
	if _, err := store.ReadChunk(staged.Receipt.SnapshotID, digest); err != ErrInvalidBrowserSnapshot {
		t.Fatalf("unopened snapshot chunk = %v", err)
	}
	if pending, err := store.Pending(); err != nil || pending == nil || pending.Receipt.SnapshotID != staged.Receipt.SnapshotID {
		t.Fatalf("pending manifest = %+v, %v", pending, err)
	}
	if _, err := store.ReadChunk("wrong", digest); err != ErrInvalidBrowserSnapshot {
		t.Fatalf("wrong snapshot chunk = %v", err)
	}
	if got, err := store.ReadChunk(staged.Receipt.SnapshotID, digest); err != nil || !bytes.Equal(got, part) {
		t.Fatalf("restored chunk = %q, %v", got, err)
	}
	file := filepath.Join(dir, browserChunksDir, digest)
	if err := os.WriteFile(file, bytes.Repeat([]byte("x"), len(part)), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := store.ReadChunk(staged.Receipt.SnapshotID, digest); err != ErrInvalidBrowserSnapshot {
		t.Fatalf("corrupted chunk = %v", err)
	}
	if err := os.WriteFile(file, part, 0600); err != nil {
		t.Fatal(err)
	}
	if receipt, err := store.Commit(staged.Receipt.SnapshotID, entry.Name, entry.Checksum, 0); err != nil || !receipt.Complete {
		t.Fatalf("final receipt = %+v, %v", receipt, err)
	}
	if _, err := store.ReadChunk(staged.Receipt.SnapshotID, digest); err != ErrInvalidBrowserSnapshot {
		t.Fatalf("completed snapshot chunk = %v", err)
	}
	archive := filepath.Join(t.TempDir(), "recovery.zip")
	recovery, err := OpenBrowserRecovery(dir)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := recovery.Export(t.Context(), archive); err != nil {
		t.Fatal(err)
	}
	if _, err := recovery.Export(t.Context(), archive); !os.IsExist(err) {
		t.Fatalf("export overwrote a recovery archive: %v", err)
	}
	badArchive := filepath.Join(t.TempDir(), "bad.zip")
	if err := os.WriteFile(badArchive, []byte("bad archive"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := recovery.Cleanup(t.Context(), badArchive, staged.Receipt.SnapshotID); err == nil {
		t.Fatal("invalid archive authorized cleanup")
	}
	if got, err := os.ReadFile(file); err != nil || !bytes.Equal(got, part) {
		t.Fatal("failed cleanup modified the original attachment")
	}
	for range 2 {
		recovery, err = OpenBrowserRecovery(dir)
		if err != nil {
			t.Fatal(err)
		}
		if err := recovery.Cleanup(t.Context(), archive, staged.Receipt.SnapshotID); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := os.Stat(file); !os.IsNotExist(err) {
		t.Fatalf("cleaned attachment still present: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, browserSnapshotFile)); !os.IsNotExist(err) {
		t.Fatalf("cleaned snapshot still present: %v", err)
	}
	if _, err := recovery.Restore(t.Context(), archive, staged.Receipt.SnapshotID); err != nil {
		t.Fatal(err)
	}
	store = NewBrowserSnapshots(dir, "workspace-a")
	if pending, err := store.Pending(); err != nil || pending == nil || pending.Receipt.SnapshotID != staged.Receipt.SnapshotID {
		t.Fatalf("restored snapshot = %#v, %v", pending, err)
	}
	if got, err := store.ReadChunk(staged.Receipt.SnapshotID, digest); err != nil || !bytes.Equal(got, part) {
		t.Fatalf("restored attachment = %q, %v", got, err)
	}
}
