package repository

import (
	"time"

	"infinite-canvas/backend/internal/model"
)

// RemoveCreationOutput runs on the caller's locked creation transaction. The
// resource bytes and supplier receipt remain available for audit and cleanup.
func (r *Repository) RemoveCreationOutput(userID, taskID, resultID, assetID, resourceID, payload string, now time.Time) error {
	if err := guardAssetDeletionReferences(r.db, userID, assetID, []string{resourceID}); err != nil {
		return err
	}
	if err := r.RequireNoCanvasHistoryReferences([]string{resourceID}); err != nil {
		return err
	}
	if err := r.DeleteAssetAndResources(userID, assetID, nil, nil); err != nil {
		return err
	}
	result := r.db.Model(&model.Result{}).Where("id = ? AND user_id = ? AND task_id = ? AND kind = ?", resultID, userID, taskID, generationOutputResultKind).Updates(map[string]any{"payload": payload, "url": ""})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrCreationConflict
	}
	return r.db.Model(&model.Task{}).Where("id = ? AND user_id = ?", taskID, userID).UpdateColumn("updated_at", now).Error
}
