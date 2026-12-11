package repository

import (
	"encoding/json"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
	"strings"
)

func (r *Repository) chatCreationRunsQuery(userID, conversationID string, beforeID ...string) (*gorm.DB, error) {
	query := r.db.Model(&model.CreationRun{}).Where("user_id = ? AND conversation_id = ?", userID, conversationID)
	if len(beforeID) > 0 && beforeID[0] != "" {
		var anchor model.CreationRun
		if err := r.db.Select("id", "created_at").Where("id = ? AND user_id = ? AND conversation_id = ?", beforeID[0], userID, conversationID).First(&anchor).Error; err != nil {
			return nil, err
		}
		query = query.Where("created_at < ? OR (created_at = ? AND id < ?)", anchor.CreatedAt, anchor.CreatedAt, anchor.ID)
	}
	return query.Order("created_at DESC, id DESC").Limit(100), nil
}

func (r *Repository) ChatCreationRuns(userID, conversationID string, beforeID ...string) ([]model.CreationRun, error) {
	rows := []model.CreationRun{}
	query, err := r.chatCreationRunsQuery(userID, conversationID, beforeID...)
	if err != nil {
		return nil, err
	}
	err = query.Find(&rows).Error
	for left, right := 0, len(rows)-1; left < right; left, right = left+1, right-1 {
		rows[left], rows[right] = rows[right], rows[left]
	}
	return rows, err
}
func (r *Repository) SaveChatCreationRun(run *model.CreationRun) error { return r.db.Save(run).Error }

func (r *Repository) CreationRunForTask(userID, taskID string) (*model.CreationRun, error) {
	var run model.CreationRun
	err := r.db.Model(&model.CreationRun{}).
		Select("creation_runs.*").
		Joins("JOIN creation_submissions ON creation_submissions.run_id = creation_runs.id AND creation_submissions.user_id = creation_runs.user_id").
		Joins("JOIN tasks ON tasks.creation_submission_id = creation_submissions.id AND tasks.user_id = creation_submissions.user_id").
		Where("tasks.id = ? AND tasks.user_id = ?", taskID, userID).
		Take(&run).Error
	if err != nil {
		return nil, err
	}
	return &run, nil
}

func (r *Repository) ChatCreationSubmissions(userID, conversationID string, beforeID ...string) ([]model.CreationSubmission, error) {
	rows := []model.CreationSubmission{}
	query, err := r.chatCreationRunsQuery(userID, conversationID, beforeID...)
	if err != nil {
		return nil, err
	}
	err = r.db.Where("user_id = ? AND run_id IN (?)", userID, query.Select("id")).Order("created_at ASC, id ASC").Find(&rows).Error
	return rows, err
}

func (r *Repository) ChatCreationTaskIDs(userID, conversationID string) ([]string, error) {
	ids := []string{}
	err := r.db.Table("creation_submissions AS s").Joins("JOIN creation_runs AS r ON r.id = s.run_id AND r.user_id = s.user_id").Where("r.user_id = ? AND r.conversation_id = ? AND s.task_id IS NOT NULL", userID, conversationID).Order("s.created_at DESC").Limit(64).Pluck("s.task_id", &ids).Error
	return ids, err
}

// ChatContextSubmission is one submitted generation slot of a chat run.
type ChatContextSubmission struct {
	TaskID string
	RunID  string
}

// ChatCreationContextSubmissions returns the latest submitted slots, newest
// first, in the page's order: runs by creation time, a run's slots by item key.
func (r *Repository) ChatCreationContextSubmissions(userID, conversationID string) ([]ChatContextSubmission, error) {
	rows := []ChatContextSubmission{}
	err := r.db.Table("creation_submissions AS s").
		Select("s.task_id AS task_id, s.run_id AS run_id").
		Joins("JOIN creation_runs AS r ON r.id = s.run_id AND r.user_id = s.user_id").
		Where("r.user_id = ? AND r.conversation_id = ? AND s.task_id IS NOT NULL AND s.revoked_at IS NULL", userID, conversationID).
		Where("NOT EXISTS (SELECT 1 FROM assistant_turns AS t WHERE t.user_id = r.user_id AND t.scope_kind = ? AND t.scope_id = r.conversation_id AND t.turn_id = r.origin_turn_id AND t.undone = ?)", "creation", true).
		Order("r.created_at DESC, r.id DESC, s.item_key DESC, s.created_at DESC, s.id DESC").Limit(64).Scan(&rows).Error
	return rows, err
}

func (r *Repository) ChatReferencedResources(userID, conversationID string) (map[string]bool, error) {
	var turns []model.AssistantTurn
	if err := r.db.Select("referenced_asset_ids").Where("user_id = ? AND scope_kind = ? AND scope_id = ? AND undone = ?", userID, "creation", conversationID, false).Order("created_at DESC").Limit(64).Find(&turns).Error; err != nil {
		return nil, err
	}
	assetIDs := map[string]bool{}
	for _, turn := range turns {
		// The assistant turn ledger stores an empty reference list as empty text.
		raw := strings.TrimSpace(turn.ReferencedAssetIDs)
		if raw == "" {
			continue
		}
		var ids []string
		if err := json.Unmarshal([]byte(raw), &ids); err != nil {
			return nil, err
		}
		for _, id := range ids {
			assetIDs[id] = true
		}
	}
	list := []string{}
	for id := range assetIDs {
		list = append(list, id)
	}
	var assets []model.Asset
	if len(list) > 0 {
		if err := r.db.Where("user_id = ? AND id IN ?", userID, list).Find(&assets).Error; err != nil {
			return nil, err
		}
	}
	out := map[string]bool{}
	var visit func(any)
	visit = func(value any) {
		switch item := value.(type) {
		case map[string]any:
			for key, v := range item {
				if key == "resourceId" {
					if id, ok := v.(string); ok {
						out[id] = true
					}
				}
				if key == "storageKey" || key == "content" {
					if key, ok := v.(string); ok && strings.HasPrefix(key, "resource:") {
						out[strings.TrimPrefix(key, "resource:")] = true
					}
				}
				visit(v)
			}
		case []any:
			for _, v := range item {
				visit(v)
			}
		}
	}
	for _, asset := range assets {
		var value any
		if err := json.Unmarshal([]byte(asset.PayloadJSON), &value); err != nil {
			return nil, err
		}
		visit(value)
	}
	return out, nil
}
