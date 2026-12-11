// Package desktopcontrol implements the private desktop host transport.
package desktopcontrol

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"unicode/utf8"
)

const MaxFrameBytes = 1 << 20

var (
	ErrFrameSize = errors.New("desktop control: invalid frame size")
	ErrFrameJSON = errors.New("desktop control: frame is not UTF-8 JSON")
)

// ReadFrame reads exactly one frame. Only EOF before the header is a clean
// close; any other error is terminal for the channel. Never resynchronize.
func ReadFrame(r io.Reader) (json.RawMessage, error) {
	var header [4]byte
	if _, err := io.ReadFull(r, header[:]); err != nil {
		return nil, err
	}
	size := binary.BigEndian.Uint32(header[:])
	if size == 0 || size > MaxFrameBytes {
		return nil, ErrFrameSize
	}
	body := make(json.RawMessage, int(size))
	if _, err := io.ReadFull(r, body); err != nil {
		if errors.Is(err, io.EOF) {
			return nil, io.ErrUnexpectedEOF
		}
		return nil, err
	}
	if err := validateFrame(body); err != nil {
		return nil, err
	}
	return body, nil
}

// WriteFrame requires a single writer per channel. A partial write makes the
// channel unusable. Validation never includes the payload in an error.
func WriteFrame(w io.Writer, body json.RawMessage) error {
	if err := validateFrame(body); err != nil {
		return err
	}
	var header [4]byte
	binary.BigEndian.PutUint32(header[:], uint32(len(body)))
	if err := writeFull(w, header[:]); err != nil {
		return err
	}
	return writeFull(w, body)
}

func validateFrame(body []byte) error {
	if len(body) == 0 || len(body) > MaxFrameBytes {
		return ErrFrameSize
	}
	if !utf8.Valid(body) || !json.Valid(body) {
		return ErrFrameJSON
	}
	return nil
}

func writeFull(w io.Writer, data []byte) error {
	for len(data) != 0 {
		n, err := w.Write(data)
		if err != nil {
			return err
		}
		if n <= 0 || n > len(data) {
			return io.ErrShortWrite
		}
		data = data[n:]
	}
	return nil
}
