package desktopcontrol

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"

	contract "infinite-canvas/backend/contracts/desktop"
)

type Session struct {
	ProtocolVersion int    `json:"protocolVersion"`
	InstanceID      string `json:"instanceId"`
	Epoch           int    `json:"epoch"`
}

type Build struct {
	AppVersion string `json:"appVersion"`
	BuildID    string `json:"buildId"`
}

type message struct {
	Session
	Build
	Kind      string          `json:"kind"`
	Method    string          `json:"method"`
	RequestID string          `json:"requestId"`
	TimeoutMS int             `json:"timeoutMs"`
	Payload   json.RawMessage `json:"payload"`
}

var errMessage = errors.New("desktop control: invalid message")

func parseMessage(raw json.RawMessage) (message, error) {
	if err := validateMessage(raw); err != nil {
		return message{}, err
	}
	var msg message
	if err := json.Unmarshal(raw, &msg); err != nil {
		return message{}, errMessage
	}
	return msg, nil
}

func validateMessage(raw json.RawMessage) error {
	reader := json.NewDecoder(bytes.NewReader(raw))
	reader.UseNumber()
	value, err := readValue(reader, 0)
	if err != nil {
		return errMessage
	}
	if _, err := reader.Token(); err != io.EOF {
		return errMessage
	}
	return contract.ValidateControl(value)
}

// Duplicate keys are a wire error before schema evaluation; otherwise two
// decoders could validate different values. Bound collections before schema evaluation.
func readValue(reader *json.Decoder, depth int) (any, error) {
	if depth > 8 {
		return nil, errMessage
	}
	token, err := reader.Token()
	if err != nil {
		return nil, errMessage
	}
	if n, ok := token.(json.Number); ok {
		return n.Int64()
	}
	d, isDelim := token.(json.Delim)
	if !isDelim {
		return token, nil
	}
	if d == '[' {
		items := make([]any, 0)
		for reader.More() {
			if len(items) >= MaxExportItems {
				return nil, errMessage
			}
			item, err := readValue(reader, depth+1)
			if err != nil {
				return nil, err
			}
			items = append(items, item)
		}
		_, err := reader.Token()
		return items, err
	}
	if d != '{' {
		return nil, errMessage
	}
	object := make(map[string]any)
	for reader.More() {
		key, err := reader.Token()
		name, ok := key.(string)
		if err != nil || !ok || len(object) >= 16 {
			return nil, errMessage
		}
		if _, exists := object[name]; exists {
			return nil, errMessage
		}
		if object[name], err = readValue(reader, depth+1); err != nil {
			return nil, errMessage
		}
	}
	if _, err := reader.Token(); err != nil {
		return nil, errMessage
	}
	return object, nil
}
