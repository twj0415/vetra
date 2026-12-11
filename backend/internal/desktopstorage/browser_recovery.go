package desktopstorage

import (
	"archive/zip"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// BrowserRecovery is opened only after taking the profile and workspace locks.
type BrowserRecovery struct {
	store *BrowserSnapshots
}

type BrowserResourceExtraction struct {
	SnapshotID string `json:"snapshotId"`
	Size       int64  `json:"size"`
	MIMEType   string `json:"mimeType"`
}

type BrowserCollectionExtraction struct {
	SnapshotID string `json:"snapshotId"`
	Collection string `json:"collection"`
	Count      int    `json:"count"`
	Checksum   string `json:"checksum"`
}

func OpenBrowserRecovery(dir string) (*BrowserRecovery, error) {
	var snapshot BrowserSnapshot
	err := readBrowserMetadata(dir, browserSnapshotFile, BrowserSnapshotLimit, &snapshot)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	return &BrowserRecovery{store: NewBrowserSnapshots(dir, snapshot.SourceScope)}, nil
}

func (r *BrowserRecovery) Export(ctx context.Context, path string) (BrowserReceipt, error) {
	current, err := r.store.read()
	if err != nil {
		return BrowserReceipt{}, err
	}
	if current == nil {
		return BrowserReceipt{}, os.ErrNotExist
	}
	if err := writeNewRecoveryFile(path, func(file *os.File) error {
		archive := zip.NewWriter(file)
		if err := r.writeArchive(ctx, archive, current); err != nil {
			return err
		}
		return archive.Close()
	}); err != nil {
		return BrowserReceipt{}, err
	}
	return current.Receipt, nil
}

// ExtractCollection exports the original JSON records. Binary references still point to the ZIP chunks.
func (r *BrowserRecovery) ExtractCollection(ctx context.Context, archivePath, previousDir, outputPath, id, name string) (BrowserCollectionExtraction, error) {
	var result BrowserCollectionExtraction
	if !browserCollections[name] {
		return result, ErrInvalidBrowserSnapshot
	}
	output, err := recoveryExternalPath(r.store.dir, previousDir, outputPath)
	if err != nil {
		return result, err
	}
	receipt, err := r.completedReceipt(id)
	if err != nil {
		return result, err
	}
	archive, err := zip.OpenReader(archivePath)
	if err != nil {
		return result, err
	}
	defer archive.Close()
	snapshot, _, err := readRecoveryArchive(archive.File, receipt)
	if err != nil {
		return result, err
	}
	for _, collection := range snapshot.Collections {
		if collection.Name != name {
			continue
		}
		if err := writeNewRecoveryFile(output, func(file *os.File) error {
			if err := ctx.Err(); err != nil {
				return err
			}
			_, err := file.WriteString(collection.Payload)
			return err
		}); err != nil {
			return result, err
		}
		return BrowserCollectionExtraction{SnapshotID: id, Collection: name, Count: collection.Count, Checksum: collection.Checksum}, nil
	}
	return result, os.ErrNotExist
}

// ExtractResource writes a cached resource to an external path without changing workspace data.
func (r *BrowserRecovery) ExtractResource(ctx context.Context, archivePath, previousDir, outputPath, id, resourceID string) (BrowserResourceExtraction, error) {
	var result BrowserResourceExtraction
	if resourceID == "" || strings.Contains(resourceID, ":") {
		return result, ErrInvalidBrowserSnapshot
	}
	output, err := recoveryExternalPath(r.store.dir, previousDir, outputPath)
	if err != nil {
		return result, err
	}
	receipt, err := r.completedReceipt(id)
	if err != nil {
		return result, err
	}
	archive, err := zip.OpenReader(archivePath)
	if err != nil {
		return result, err
	}
	defer archive.Close()
	snapshot, entries, err := readRecoveryArchive(archive.File, receipt)
	if err != nil {
		return result, err
	}
	mime, digests, err := resourceRecoveryParts(snapshot, resourceID)
	if err != nil {
		return result, err
	}
	result = BrowserResourceExtraction{SnapshotID: id, MIMEType: mime}
	if err := writeNewRecoveryFile(output, func(file *os.File) error {
		for _, digest := range digests {
			if err := ctx.Err(); err != nil {
				return err
			}
			chunk, err := recoveryChunk(entries, digest, snapshot.Chunks[digest])
			if err != nil {
				return err
			}
			n, err := file.Write(chunk)
			if err != nil {
				return err
			}
			result.Size += int64(n)
		}
		return nil
	}); err != nil {
		return BrowserResourceExtraction{}, err
	}
	return result, nil
}

func (r *BrowserRecovery) completedReceipt(id string) (BrowserReceipt, error) {
	if !validBrowserDigest(id) {
		return BrowserReceipt{}, ErrInvalidBrowserSnapshot
	}
	var receipt BrowserReceipt
	if err := readBrowserMetadata(r.store.dir, browserReceiptFile, 16<<10, &receipt); err != nil {
		return BrowserReceipt{}, err
	}
	if !receipt.Complete || receipt.SnapshotID != id {
		return BrowserReceipt{}, ErrBrowserSnapshotConflict
	}
	return receipt, nil
}

func writeNewRecoveryFile(path string, write func(*os.File) error) error {
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	complete := false
	defer func() {
		_ = file.Close()
		if !complete {
			_ = os.Remove(path)
		}
	}()
	if err := write(file); err != nil {
		return err
	}
	if err := file.Sync(); err != nil {
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	complete = true
	return nil
}

func resourceRecoveryParts(snapshot BrowserSnapshot, resourceID string) (string, []string, error) {
	key := snapshot.SourceScope + ":" + resourceID + ":file"
	var value json.RawMessage
	for _, collection := range snapshot.Collections {
		if collection.Name != "resource-cache-bytes" {
			continue
		}
		var records [][]json.RawMessage
		if err := json.Unmarshal([]byte(collection.Payload), &records); err != nil {
			return "", nil, ErrInvalidBrowserSnapshot
		}
		for _, record := range records {
			var storedKey string
			if len(record) != 2 || json.Unmarshal(record[0], &storedKey) != nil {
				return "", nil, ErrInvalidBrowserSnapshot
			}
			if storedKey != key {
				continue
			}
			if value != nil {
				return "", nil, ErrInvalidBrowserSnapshot
			}
			value = record[1]
		}
	}
	if value == nil {
		return "", nil, os.ErrNotExist
	}
	var fields []json.RawMessage
	if snapshot.SnapshotVersion != 2 || json.Unmarshal(value, &fields) != nil || len(fields) < 3 {
		return "", nil, ErrInvalidBrowserSnapshot
	}
	var kind, mime string
	var digests []string
	if json.Unmarshal(fields[0], &kind) != nil || json.Unmarshal(fields[1], &mime) != nil || json.Unmarshal(fields[2], &digests) != nil || digests == nil || len(digests) > maxBrowserChunks {
		return "", nil, ErrInvalidBrowserSnapshot
	}
	if (kind != "blob-chunks" || len(fields) != 3) && (kind != "file-chunks" || len(fields) != 5) {
		return "", nil, ErrInvalidBrowserSnapshot
	}
	for index, digest := range digests {
		size, listed := snapshot.Chunks[digest]
		if !listed || (index < len(digests)-1 && size != BrowserChunkLimit) {
			return "", nil, ErrInvalidBrowserSnapshot
		}
	}
	return mime, digests, nil
}

func (r *BrowserRecovery) writeArchive(ctx context.Context, archive *zip.Writer, current *StagedBrowserSnapshot) error {
	for _, entry := range []struct {
		name string
		data any
	}{{"snapshot.json", current.Snapshot}, {"receipt.json", current.Receipt}} {
		writer, err := archive.Create(entry.name)
		if err != nil {
			return err
		}
		if err := json.NewEncoder(writer).Encode(entry.data); err != nil {
			return err
		}
	}
	if len(current.Snapshot.Chunks) == 0 {
		return nil
	}
	root, err := r.store.openChunks(false)
	if err != nil {
		return err
	}
	defer root.Close()
	for digest, size := range current.Snapshot.Chunks {
		if err := ctx.Err(); err != nil {
			return err
		}
		chunk, err := readBrowserChunk(root, digest, size)
		if err != nil {
			return err
		}
		writer, err := archive.CreateHeader(&zip.FileHeader{Name: "chunks/" + digest, Method: zip.Store})
		if err != nil {
			return err
		}
		if _, err := writer.Write(chunk); err != nil {
			return err
		}
	}
	return nil
}

// Cleanup verifies the external recovery archive before removing only the owned
// snapshot and its segments. The complete receipt remains as a tombstone.
func (r *BrowserRecovery) Cleanup(ctx context.Context, path, id string) error {
	if !validBrowserDigest(id) {
		return ErrInvalidBrowserSnapshot
	}
	var receipt BrowserReceipt
	if err := readBrowserMetadata(r.store.dir, browserReceiptFile, 16<<10, &receipt); err != nil {
		return err
	}
	if !receipt.Complete || receipt.SnapshotID != id {
		return ErrBrowserSnapshotConflict
	}
	snapshot, err := verifyRecoveryArchive(ctx, path, receipt, nil)
	if err != nil {
		return err
	}
	current, err := r.store.read()
	if err != nil {
		return err
	}
	if current == nil {
		return nil
	}
	if current.Receipt.SnapshotID != id {
		return ErrBrowserSnapshotConflict
	}
	if len(snapshot.Chunks) > 0 {
		if err := r.removeChunks(ctx, snapshot.Chunks); err != nil {
			return err
		}
	}
	return os.Remove(filepath.Join(r.store.dir, browserSnapshotFile))
}

// Restore rearms the same migration after checking the retained local receipt.
// Until the pending receipt is written, a restart cannot import partial data.
func (r *BrowserRecovery) Restore(ctx context.Context, path, id string) (BrowserReceipt, error) {
	if !validBrowserDigest(id) {
		return BrowserReceipt{}, ErrInvalidBrowserSnapshot
	}
	var previous BrowserReceipt
	if err := readBrowserMetadata(r.store.dir, browserReceiptFile, 16<<10, &previous); err != nil {
		return BrowserReceipt{}, err
	}
	if !previous.Complete || previous.SnapshotID != id {
		return BrowserReceipt{}, ErrBrowserSnapshotConflict
	}
	current, err := r.store.read()
	if err != nil {
		return BrowserReceipt{}, err
	}
	if current != nil && current.Receipt.SnapshotID != id {
		return BrowserReceipt{}, ErrBrowserSnapshotConflict
	}
	snapshot, err := verifyRecoveryArchive(ctx, path, previous, func(digest string, part []byte) error {
		return r.store.writeChunk(digest, part)
	})
	if err != nil {
		return BrowserReceipt{}, err
	}
	if current == nil {
		if err := saveStorageMetadata(r.store.dir, browserSnapshotFile, snapshot); err != nil {
			return BrowserReceipt{}, err
		}
	}
	next := BrowserReceipt{SnapshotID: id, Committed: map[string]string{}, Complete: len(snapshot.Collections) == 0}
	if err := saveStorageMetadata(r.store.dir, browserReceiptFile, next); err != nil {
		return BrowserReceipt{}, err
	}
	return next, nil
}

func (r *BrowserRecovery) removeChunks(ctx context.Context, chunks map[string]int) error {
	root, err := r.store.openChunks(false)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer root.Close()
	for digest := range chunks {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := root.Remove(digest); err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
	}
	return nil
}

func readRecoveryEntry(entry *zip.File, limit int64) ([]byte, error) {
	if entry == nil || !entry.Mode().IsRegular() || entry.UncompressedSize64 > uint64(limit) {
		return nil, ErrInvalidBrowserSnapshot
	}
	file, err := entry.Open()
	if err != nil {
		return nil, err
	}
	defer file.Close()
	data, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil || uint64(len(data)) != entry.UncompressedSize64 {
		return nil, ErrInvalidBrowserSnapshot
	}
	return data, nil
}

func verifyRecoveryArchive(ctx context.Context, path string, receipt BrowserReceipt, restoreChunk func(string, []byte) error) (BrowserSnapshot, error) {
	archive, err := zip.OpenReader(path)
	if err != nil {
		return BrowserSnapshot{}, err
	}
	defer archive.Close()
	snapshot, entries, err := readRecoveryArchive(archive.File, receipt)
	if err != nil {
		return BrowserSnapshot{}, err
	}
	for digest, size := range snapshot.Chunks {
		if err := ctx.Err(); err != nil {
			return BrowserSnapshot{}, err
		}
		chunk, err := recoveryChunk(entries, digest, size)
		if err != nil {
			return BrowserSnapshot{}, err
		}
		if restoreChunk != nil {
			if err := restoreChunk(digest, chunk); err != nil {
				return BrowserSnapshot{}, err
			}
		}
	}
	return snapshot, nil
}

func readRecoveryArchive(files []*zip.File, receipt BrowserReceipt) (BrowserSnapshot, map[string]*zip.File, error) {
	if len(files) > maxBrowserChunks+2 {
		return BrowserSnapshot{}, nil, ErrInvalidBrowserSnapshot
	}
	entries := make(map[string]*zip.File, len(files))
	for _, file := range files {
		if entries[file.Name] != nil {
			return BrowserSnapshot{}, nil, ErrInvalidBrowserSnapshot
		}
		entries[file.Name] = file
	}
	var snapshot BrowserSnapshot
	data, err := readRecoveryEntry(entries["snapshot.json"], BrowserSnapshotLimit+1)
	if err != nil || json.Unmarshal(data, &snapshot) != nil {
		return BrowserSnapshot{}, nil, ErrInvalidBrowserSnapshot
	}
	id, err := snapshot.identity(snapshot.SourceScope)
	if err != nil || id != receipt.SnapshotID || !receipt.Complete || !validBrowserReceipt(snapshot, receipt) || len(entries) != len(snapshot.Chunks)+2 {
		return BrowserSnapshot{}, nil, ErrInvalidBrowserSnapshot
	}
	var archivedReceipt BrowserReceipt
	data, err = readRecoveryEntry(entries["receipt.json"], 16<<10)
	if err != nil || json.Unmarshal(data, &archivedReceipt) != nil || archivedReceipt.SnapshotID != id || !archivedReceipt.Complete || !validBrowserReceipt(snapshot, archivedReceipt) {
		return BrowserSnapshot{}, nil, ErrInvalidBrowserSnapshot
	}
	return snapshot, entries, nil
}

func recoveryChunk(entries map[string]*zip.File, digest string, size int) ([]byte, error) {
	chunk, err := readRecoveryEntry(entries["chunks/"+digest], int64(size))
	if err != nil || len(chunk) != size || browserChunkHash(chunk) != digest {
		return nil, ErrInvalidBrowserSnapshot
	}
	return chunk, nil
}

// RecoveryArchivePath keeps a recovery copy outside workspace cleanup boundaries.
func RecoveryArchivePath(dir, previous, path string) (string, error) {
	if !strings.EqualFold(filepath.Ext(path), ".zip") {
		return "", errors.New("恢复归档必须使用 .zip 文件")
	}
	return recoveryExternalPath(dir, previous, path)
}

func recoveryExternalPath(dir, previous, path string) (string, error) {
	path, err := canonical(path)
	if err != nil {
		return "", err
	}
	for _, root := range []string{dir, previous} {
		if root == "" {
			continue
		}
		root, err = canonical(root)
		if err != nil {
			return "", err
		}
		if contains(root, path) {
			return "", errors.New("恢复归档必须位于工作区及原目录之外")
		}
	}
	return path, nil
}
