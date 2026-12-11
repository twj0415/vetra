package conversation

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
	"strings"
)

// CreateAssistant owns identity and metadata; pi remains the transcript owner.
func (s *Service) CreateAssistant(userID string) (Record, error) {
	if strings.TrimSpace(userID) == "" {
		return Record{}, errIdentity()
	}
	if !s.storeReady() {
		return Record{}, errUnavailable()
	}
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		return Record{}, err
	}
	conversationID := hex.EncodeToString(id[:])
	raw, err := json.Marshal(map[string]any{"id": conversationID, "title": "新对话", "messages": []any{}})
	if err != nil {
		return Record{}, err
	}
	now := s.now()
	row := &model.CreationConversation{UserID: userID, ConversationID: conversationID, Revision: 1, RuntimeKind: "durable", Document: string(raw), CreatedAt: now, UpdatedAt: now}
	err = s.inTx(func(tx *gorm.DB) error {
		inserted, err := s.store.Insert(tx, row)
		if err != nil {
			return err
		}
		if !inserted {
			return errConflict()
		}
		return nil
	})
	if err != nil {
		return Record{}, err
	}
	return recordFromRow(row)
}

func (s *Service) RenameAssistant(userID, id string, revision int64, title string) (Record, error) {
	if !s.storeReady() {
		return Record{}, errUnavailable()
	}
	normalized, err := optionalTitle(title)
	if err != nil {
		return Record{}, err
	}
	var record Record
	err = s.inTx(func(tx *gorm.DB) error {
		row, err := s.store.Get(tx, userID, id)
		if err != nil {
			return err
		}
		if row.Deleted {
			return errDeleted()
		}
		if row.RuntimeKind != "durable" || row.Revision != revision {
			return errConflict()
		}
		var doc map[string]any
		if err := json.Unmarshal([]byte(row.Document), &doc); err != nil {
			return err
		}
		doc["title"] = normalized
		raw, err := json.Marshal(doc)
		if err != nil {
			return err
		}
		next := *row
		next.Document = string(raw)
		next.Revision++
		next.UpdatedAt = s.now()
		swapped, err := s.store.CompareAndSwap(tx, userID, id, revision, &next)
		if err != nil {
			return err
		}
		if !swapped {
			return errConflict()
		}
		record, err = recordFromRow(&next)
		return err
	})
	return record, err
}
