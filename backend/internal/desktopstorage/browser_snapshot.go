package desktopstorage

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sync"
)

const (
	BrowserSnapshotLimit = 128 << 20
	browserSnapshotFile  = ".desktop-browser-snapshot.json"
	browserReceiptFile   = ".desktop-browser-receipt.json"
)

var (
	ErrInvalidBrowserSnapshot  = errors.New("invalid browser snapshot")
	ErrBrowserSnapshotConflict = errors.New("another browser snapshot is already staged")
)

var browserCollections = map[string]bool{
	"images": true, "media": true, "drawings": true, "drawing-previews": true, "drawing-renders": true,
	"canvas-drafts": true, "canvas-journals": true, "canvas-history": true, "canvas-cache": true,
	"asset-drafts": true, "creation-drafts": true, "director-drafts": true, "inspirations": true,
	"assistant-drafts": true, "folder-pending": true, "legacy-folder-pending": true, "creation-confirmations": true,
	"creation-retries": true, "generation-receipts": true,
	"resource-cache-bytes": true, "resource-cache-meta": true,
	"plugin-preferences": true,
}

type BrowserCollection struct {
	Name     string `json:"name"`
	Count    int    `json:"count"`
	Checksum string `json:"checksum"`
	Payload  string `json:"payload"`
}

type BrowserSnapshot struct {
	SnapshotVersion  int                 `json:"snapshotVersion"`
	SourceAppVersion string              `json:"sourceAppVersion"`
	SourceScope      string              `json:"sourceScope"`
	Collections      []BrowserCollection `json:"collections"`
	Chunks           map[string]int      `json:"chunks,omitempty"`
}

type BrowserReceipt struct {
	SnapshotID string            `json:"snapshotId"`
	Committed  map[string]string `json:"committed"`
	Conflicts  map[string]int    `json:"conflicts,omitempty"`
	Complete   bool              `json:"complete"`
}

type StagedBrowserSnapshot struct {
	Snapshot BrowserSnapshot `json:"snapshot"`
	Receipt  BrowserReceipt  `json:"receipt"`
}

// The workspace lock prevents other desktop processes from opening the store.
// The mutex orders concurrent requests inside its owning runtime.
type BrowserSnapshots struct {
	dir, scope      string
	mu              sync.Mutex
	chunkCount      int
	chunkCountKnown bool
	readableID      string
	readableChunks  map[string]int
}

func NewBrowserSnapshots(dir, scope string) *BrowserSnapshots {
	return &BrowserSnapshots{dir: dir, scope: scope}
}

func (s *BrowserSnapshots) Pending() (*StagedBrowserSnapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	current, err := s.read()
	if current != nil && current.Receipt.Complete {
		return nil, nil
	}
	if current != nil && err == nil {
		s.readableID = current.Receipt.SnapshotID
		s.readableChunks = current.Snapshot.Chunks
	}
	return current, err
}

func (s *BrowserSnapshots) Commit(id, collection, checksum string, conflicts int) (BrowserReceipt, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	current, err := s.read()
	if err != nil {
		return BrowserReceipt{}, err
	}
	if current == nil || current.Receipt.SnapshotID != id {
		return BrowserReceipt{}, ErrInvalidBrowserSnapshot
	}
	for _, expected := range current.Snapshot.Collections {
		if expected.Name != collection || expected.Checksum != checksum {
			continue
		}
		if conflicts < 0 || conflicts > expected.Count {
			return BrowserReceipt{}, ErrInvalidBrowserSnapshot
		}
		receipt := current.Receipt
		if receipt.Committed[collection] == checksum {
			if receipt.Conflicts[collection] != conflicts {
				return BrowserReceipt{}, ErrInvalidBrowserSnapshot
			}
			return receipt, nil
		}
		receipt.Committed[collection] = checksum
		if conflicts > 0 {
			if receipt.Conflicts == nil {
				receipt.Conflicts = make(map[string]int)
			}
			receipt.Conflicts[collection] = conflicts
		}
		receipt.Complete = len(receipt.Committed) == len(current.Snapshot.Collections)
		if err := saveStorageMetadata(s.dir, browserReceiptFile, receipt); err != nil {
			return BrowserReceipt{}, err
		}
		if receipt.Complete {
			s.readableID, s.readableChunks = "", nil
		}
		return receipt, nil
	}
	return BrowserReceipt{}, ErrInvalidBrowserSnapshot
}

func (s *BrowserSnapshots) read() (*StagedBrowserSnapshot, error) {
	var snapshot BrowserSnapshot
	if err := readBrowserMetadata(s.dir, browserSnapshotFile, BrowserSnapshotLimit, &snapshot); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	id, err := snapshot.identity(s.scope)
	if err != nil {
		return nil, err
	}
	receipt := BrowserReceipt{SnapshotID: id, Committed: map[string]string{}, Complete: len(snapshot.Collections) == 0}
	if err := readBrowserMetadata(s.dir, browserReceiptFile, 16<<10, &receipt); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if receipt.SnapshotID != id || !validBrowserReceipt(snapshot, receipt) {
		return nil, ErrInvalidBrowserSnapshot
	}
	return &StagedBrowserSnapshot{Snapshot: snapshot, Receipt: receipt}, nil
}

func validBrowserReceipt(snapshot BrowserSnapshot, receipt BrowserReceipt) bool {
	if receipt.Committed == nil || receipt.Complete != (len(receipt.Committed) == len(snapshot.Collections)) {
		return false
	}
	committed, conflicted := 0, 0
	for _, collection := range snapshot.Collections {
		if receipt.Committed[collection.Name] == collection.Checksum {
			committed++
			if count := receipt.Conflicts[collection.Name]; count > 0 && count <= collection.Count {
				conflicted++
			}
		}
	}
	return committed == len(receipt.Committed) && conflicted == len(receipt.Conflicts)
}

func (s BrowserSnapshot) identity(scope string) (string, error) {
	if scope == "" || s.SourceScope != scope || (s.SnapshotVersion != 1 && s.SnapshotVersion != 2) || len(s.SourceAppVersion) == 0 || len(s.SourceAppVersion) > 128 || s.Collections == nil || len(s.Collections) > len(browserCollections) {
		return "", ErrInvalidBrowserSnapshot
	}
	if (s.SnapshotVersion == 1 && len(s.Chunks) != 0) || len(s.Chunks) > maxBrowserChunks || (len(s.Collections) == 0 && len(s.Chunks) != 0) {
		return "", ErrInvalidBrowserSnapshot
	}
	for digest, size := range s.Chunks {
		if !validBrowserDigest(digest) || size <= 0 || size > BrowserChunkLimit {
			return "", ErrInvalidBrowserSnapshot
		}
	}
	seen := make(map[string]bool, len(s.Collections))
	for _, collection := range s.Collections {
		hash := sha256.Sum256([]byte(collection.Payload))
		if !browserCollections[collection.Name] || seen[collection.Name] || collection.Count < 1 || collection.Count > 100000 || collection.Checksum != hex.EncodeToString(hash[:]) {
			return "", ErrInvalidBrowserSnapshot
		}
		var entries []json.RawMessage
		if err := json.Unmarshal([]byte(collection.Payload), &entries); err != nil || len(entries) != collection.Count {
			return "", ErrInvalidBrowserSnapshot
		}
		seen[collection.Name] = true
	}
	// Use the same representation as the atomic writer, including JSON escapes.
	canonical, err := json.Marshal(s)
	if err != nil || len(canonical) > BrowserSnapshotLimit {
		return "", ErrInvalidBrowserSnapshot
	}
	digest := sha256.Sum256(canonical)
	return hex.EncodeToString(digest[:]), nil
}

func readBrowserMetadata(dir, name string, limit int64, target any) error {
	path := filepath.Join(dir, name)
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Size() > limit {
		return ErrInvalidBrowserSnapshot
	}
	file, err := os.Open(path)
	if err != nil {
		return err
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !os.SameFile(info, opened) {
		return ErrInvalidBrowserSnapshot
	}
	data, err := io.ReadAll(io.LimitReader(file, limit+1))
	if err != nil {
		return err
	}
	if int64(len(data)) > limit || json.Unmarshal(data, target) != nil {
		return ErrInvalidBrowserSnapshot
	}
	return nil
}
