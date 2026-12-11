package contextcontract

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"sort"
	"strings"
)

// Snapshot freezes the protected host projection; it never grants resource access.
type Snapshot struct {
	SchemaVersion   int    `json:"schemaVersion"`
	ContextEpoch    string `json:"contextEpoch"`
	Revision        int64  `json:"revision"`
	Hash            string `json:"hash"`
	WorkItemID      string `json:"workItemId"`
	CanonicalJSON   string `json:"canonicalJSON"`
	EstimatedTokens int    `json:"estimatedTokens"`
	ReserveTokens   int    `json:"reserveTokens"`
}

// CanonicalJSON uses UTF-8 key ordering, Go/JS shared string escaping and integer
// JSON numbers. Source hashes are always hashes of the original UTF-8 text.
func CanonicalJSON(raw []byte) ([]byte, error) {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var value any
	if err := decoder.Decode(&value); err != nil {
		return nil, err
	}
	if decoder.Decode(new(any)) != io.EOF {
		return nil, errors.New("context_json_invalid")
	}
	var encode func(any) ([]byte, error)
	encode = func(value any) ([]byte, error) {
		switch item := value.(type) {
		case map[string]any:
			keys := make([]string, 0, len(item))
			for key := range item {
				keys = append(keys, key)
			}
			sort.Strings(keys)
			parts := make([][]byte, 0, len(keys))
			for _, key := range keys {
				name, _ := json.Marshal(key)
				child, err := encode(item[key])
				if err != nil {
					return nil, err
				}
				parts = append(parts, append(append(name, ':'), child...))
			}
			return append(append([]byte{'{'}, bytes.Join(parts, []byte{','})...), '}'), nil
		case []any:
			parts := make([][]byte, 0, len(item))
			for _, child := range item {
				raw, err := encode(child)
				if err != nil {
					return nil, err
				}
				parts = append(parts, raw)
			}
			return append(append([]byte{'['}, bytes.Join(parts, []byte{','})...), ']'), nil
		case json.Number:
			number, err := item.Int64()
			if err != nil || number > 9007199254740991 || number < -9007199254740991 {
				return nil, errors.New("context_number_invalid")
			}
			return json.Marshal(number)
		default:
			return json.Marshal(item)
		}
	}
	return encode(value)
}

func (s Snapshot) Validate(scope, sessionID string) error {
	invalid := errors.New("context_snapshot_invalid")
	if s.SchemaVersion != 1 || s.ContextEpoch == "" || s.WorkItemID == "" || s.Revision < 0 || len(s.CanonicalJSON) > 20000 || s.EstimatedTokens < 0 || s.ReserveTokens < 0 {
		return invalid
	}
	raw, err := CanonicalJSON([]byte(s.CanonicalJSON))
	if err != nil || string(raw) != s.CanonicalJSON {
		return invalid
	}
	digest := sha256.Sum256(raw)
	if hex.EncodeToString(digest[:]) != s.Hash {
		return invalid
	}
	var projection struct {
		SchemaVersion int    `json:"schemaVersion"`
		Scope         string `json:"scope"`
		SessionID     string `json:"sessionId"`
		ContextEpoch  string `json:"contextEpoch"`
		Revision      int64  `json:"revision"`
		FocusID       string `json:"focusId"`
	}
	if json.Unmarshal(raw, &projection) != nil || projection.SchemaVersion != 1 || projection.ContextEpoch != s.ContextEpoch || projection.Revision != s.Revision || projection.FocusID != s.WorkItemID || (scope != "" && projection.Scope != scope) || (sessionID != "" && projection.SessionID != sessionID) || !strings.HasPrefix(projection.SessionID, "durable:") {
		return invalid
	}
	return nil
}

func (s Snapshot) SourceTurns(selected []Constraint) ([]string, error) {
	var projection struct {
		Scope     string `json:"scope"`
		SessionID string `json:"sessionId"`
		WorkItems []struct {
			ID           string `json:"id"`
			Status       string `json:"status"`
			ContextEpoch string `json:"contextEpoch"`
		} `json:"workItems"`
		Sources []struct {
			ID           string `json:"id"`
			TurnID       string `json:"turnId"`
			EntryID      int64  `json:"entryId"`
			Hash         string `json:"hash"`
			WorkItemID   string `json:"workItemId"`
			ContextEpoch string `json:"contextEpoch"`
			Processed    bool   `json:"processed"`
		} `json:"sources"`
		Constraints []struct {
			WorkItemID string `json:"workItemId"`
			Status     string `json:"status"`
			Text       string `json:"text"`
			Evidence   string `json:"evidence"`
			Source     struct {
				ID           string `json:"id"`
				TurnID       string `json:"turnId"`
				EntryID      int64  `json:"entryId"`
				Hash         string `json:"hash"`
				ContextEpoch string `json:"contextEpoch"`
				Scope        string `json:"scope"`
				SessionID    string `json:"sessionId"`
				StartByte    int    `json:"startByte"`
				EndByte      int    `json:"endByte"`
			} `json:"source"`
		} `json:"constraints"`
	}
	invalid := errors.New("context_snapshot_constraints_invalid")
	if json.Unmarshal([]byte(s.CanonicalJSON), &projection) != nil {
		return nil, invalid
	}
	active := false
	for _, work := range projection.WorkItems {
		if work.ID == s.WorkItemID && work.ContextEpoch == s.ContextEpoch && work.Status == "active" {
			active = true
		}
	}
	if !active {
		return nil, invalid
	}
	allowed := map[Constraint]bool{}
	for _, item := range projection.Constraints {
		if item.WorkItemID != s.WorkItemID {
			continue
		}
		if item.Status == "conflict" {
			return nil, invalid
		}
		if item.Status == "active" {
			anchor := item.Source
			found := false
			for _, source := range projection.Sources {
				if source.ID == anchor.ID && source.Processed && source.WorkItemID == s.WorkItemID && source.ContextEpoch == s.ContextEpoch && source.TurnID == anchor.TurnID && source.EntryID == anchor.EntryID && source.Hash == anchor.Hash {
					found = true
				}
			}
			digest, err := hex.DecodeString(anchor.Hash)
			if !found || err != nil || len(digest) != sha256.Size || anchor.TurnID == "" || anchor.EntryID < 0 || anchor.ContextEpoch != s.ContextEpoch || anchor.Scope != projection.Scope || anchor.SessionID != projection.SessionID || anchor.StartByte < 0 || anchor.EndByte-anchor.StartByte != len([]byte(item.Text)) || item.Evidence != "user_statement" {
				return nil, invalid
			}
			allowed[Constraint{TurnID: item.Source.TurnID, Text: item.Text}] = true
		}
	}
	seen := map[string]bool{}
	turns := []string{}
	for _, item := range selected {
		if !allowed[item] {
			return nil, invalid
		}
		if !seen[item.TurnID] {
			seen[item.TurnID] = true
			turns = append(turns, item.TurnID)
		}
	}
	return turns, nil
}
