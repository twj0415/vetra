package desktopstorage

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"io/fs"
	"os"
)

const BrowserChunkLimit = 4 << 20
const maxBrowserChunks = 8192
const browserChunksDir = ".desktop-browser-chunks"

func validBrowserDigest(digest string) bool {
	if len(digest) != 64 {
		return false
	}
	for _, c := range digest {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f') {
			return false
		}
	}
	return true
}

func browserChunkHash(data []byte) string {
	digest := sha256.Sum256(data)
	return hex.EncodeToString(digest[:])
}

func (s *BrowserSnapshots) openChunks(create bool) (*os.Root, error) {
	workspace, err := os.OpenRoot(s.dir)
	if err != nil {
		return nil, err
	}
	defer workspace.Close()
	if create {
		if err := workspace.Mkdir(browserChunksDir, 0700); err != nil && !errors.Is(err, os.ErrExist) {
			return nil, err
		}
	}
	info, err := workspace.Lstat(browserChunksDir)
	if err != nil {
		return nil, err
	}
	if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
		return nil, ErrInvalidBrowserSnapshot
	}
	return workspace.OpenRoot(browserChunksDir)
}

func readBrowserChunk(root *os.Root, digest string, expectedSize int) ([]byte, error) {
	info, err := root.Lstat(digest)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() != int64(expectedSize) {
		return nil, ErrInvalidBrowserSnapshot
	}
	file, err := root.Open(digest)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !os.SameFile(info, opened) {
		return nil, ErrInvalidBrowserSnapshot
	}
	data, err := io.ReadAll(io.LimitReader(file, int64(expectedSize)+1))
	if err != nil {
		return nil, err
	}
	if len(data) != expectedSize || browserChunkHash(data) != digest {
		return nil, ErrInvalidBrowserSnapshot
	}
	return data, nil
}

func (s *BrowserSnapshots) writeChunk(digest string, data []byte) error {
	root, err := s.openChunks(true)
	if err != nil {
		return err
	}
	defer root.Close()
	if _, err := readBrowserChunk(root, digest, len(data)); !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if !s.chunkCountKnown {
		entries, err := fs.ReadDir(root.FS(), ".")
		if err != nil {
			return err
		}
		s.chunkCount, s.chunkCountKnown = len(entries), true
	}
	if s.chunkCount >= maxBrowserChunks {
		return ErrInvalidBrowserSnapshot
	}
	tmp := ".chunk-" + rand.Text()
	file, err := root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer root.Remove(tmp)
	if _, err = file.Write(data); err == nil {
		err = file.Sync()
	}
	if closeErr := file.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err := root.Rename(tmp, digest); err != nil {
		return err
	}
	s.chunkCount++
	return nil
}

func (s *BrowserSnapshots) ReadChunk(id, digest string) ([]byte, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if id == "" || id != s.readableID || s.readableChunks[digest] == 0 {
		return nil, ErrInvalidBrowserSnapshot
	}
	root, err := s.openChunks(false)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	return readBrowserChunk(root, digest, s.readableChunks[digest])
}
