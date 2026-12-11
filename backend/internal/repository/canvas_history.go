package repository

import (
	"errors"
	"slices"
	"time"

	"infinite-canvas/backend/internal/model"

	"gorm.io/gorm"
)

var ErrCanvasHistoryResourceMissing = errors.New("canvas history resource missing")
var ErrCanvasHistoryResourceReferenced = errors.New("resource referenced by canvas history")

func requireLiveCanvasLibraryFolder(tx *gorm.DB, userID, folderID string) error {
	if folderID == "" || !tx.Migrator().HasTable(&model.CanvasLibraryFolder{}) {
		return nil
	}
	var count int64
	if err := liveCanvasLibraryFolders(tx.Model(&model.CanvasLibraryFolder{})).
		Where("id = ? AND user_id = ?", folderID, userID).Count(&count).Error; err != nil {
		return err
	}
	if count != 1 {
		return ErrCanvasLibraryFolderMissing
	}
	return nil
}

const canvasSnapshotSummaryColumns = "id, canvas_id, user_id, revision, title, node_count, connection_count, payload_bytes, reason, content_updated_at, created_at"

func (r *Repository) CanvasProjectMetadata(userID, id string) (*model.CanvasProject, error) {
	var project model.CanvasProject
	err := r.db.Omit("payload_json").Where("id = ? AND user_id = ?", id, userID).First(&project).Error
	return &project, err
}

func (r *Repository) CanvasSnapshots(userID, canvasID string, limit int) ([]model.CanvasSnapshot, error) {
	items := []model.CanvasSnapshot{}
	err := r.db.Select(canvasSnapshotSummaryColumns).Where("user_id = ? AND canvas_id = ?", userID, canvasID).
		Order("revision DESC").Limit(limit).Find(&items).Error
	return items, err
}

func (r *Repository) CanvasSnapshot(userID, canvasID, id string) (*model.CanvasSnapshot, error) {
	var item model.CanvasSnapshot
	err := r.db.Where("id = ? AND user_id = ? AND canvas_id = ?", id, userID, canvasID).First(&item).Error
	return &item, err
}

func (r *Repository) SaveCanvasWithSnapshot(project *model.CanvasProject, snapshot *model.CanvasSnapshot, resourceIDs, restoredResourceIDs []string, cutoff time.Time, limit int, force bool) error {
	next := *project
	history := canvasHistoryChange{
		snapshot: snapshot, snapshotResources: resourceIDs, restoredResources: restoredResourceIDs,
		cutoff: cutoff, keep: limit, forceCapture: force,
	}
	err := r.db.Transaction(func(tx *gorm.DB) error {
		return New(tx).writeCanvasHistory(&next, history)
	})
	if err == nil {
		*project = next
	}
	return err
}

type canvasHistoryChange struct {
	snapshot          *model.CanvasSnapshot
	snapshotResources []string
	restoredResources []string
	cutoff            time.Time
	keep              int
	forceCapture      bool
}

// writeCanvasHistory operates inside the caller's transaction. The revision
// check acquires the canvas row before evaluating the snapshot policy.
func (r *Repository) writeCanvasHistory(project *model.CanvasProject, change canvasHistoryChange) error {
	if err := requireLiveCanvasLibraryFolder(r.db, project.UserID, project.LibraryFolderID); err != nil {
		return err
	}
	if err := r.UpsertCanvasProject(project); err != nil || change.snapshot == nil {
		return err
	}

	capture, err := change.shouldCapture(r.db, project.ID)
	if err != nil {
		return err
	}
	required := slices.Clone(change.restoredResources)
	if capture {
		required = append(required, change.snapshotResources...)
	}
	if err := requireReadySnapshotResources(r.db, required); err != nil || !capture {
		return err
	}
	return r.storeCanvasSnapshot(project.ID, change)
}

func (change canvasHistoryChange) shouldCapture(tx *gorm.DB, canvasID string) (bool, error) {
	var latest model.CanvasSnapshot
	query := tx.Select("revision", "created_at").Order("revision DESC")
	err := query.Take(&latest, "canvas_id = ?", canvasID).Error
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		return true, nil
	case err != nil:
		return false, err
	case latest.Revision == change.snapshot.Revision:
		return false, nil
	default:
		return change.forceCapture || !latest.CreatedAt.After(change.cutoff), nil
	}
}

func requireReadySnapshotResources(tx *gorm.DB, required []string) error {
	if len(required) == 0 {
		return nil
	}
	slices.Sort(required)
	distinct := slices.Compact(required)
	var ready []string
	query := tx.Model(&model.Resource{}).Where("status = ? AND id IN ?", model.ResourceStatusReady, distinct)
	if err := query.Order("id").Pluck("id", &ready).Error; err != nil {
		return err
	}
	if len(distinct) != len(ready) {
		return ErrCanvasHistoryResourceMissing
	}
	return nil
}

func (r *Repository) storeCanvasSnapshot(canvasID string, change canvasHistoryChange) error {
	if err := r.db.Create(change.snapshot).Error; err != nil {
		return err
	}
	if count := len(change.snapshotResources); count != 0 {
		links := make([]model.CanvasSnapshotResource, count)
		for index, resource := range change.snapshotResources {
			links[index] = model.CanvasSnapshotResource{SnapshotID: change.snapshot.ID, ResourceID: resource}
		}
		if err := r.db.CreateInBatches(links, 200).Error; err != nil {
			return err
		}
	}
	var expired []string
	query := r.db.Model(&model.CanvasSnapshot{}).Where("canvas_id = ?", canvasID)
	if err := query.Order("revision DESC").Offset(change.keep).Limit(100).Pluck("id", &expired).Error; err != nil {
		return err
	}
	return deleteCanvasSnapshots(r.db, expired)
}

// SaveAssetsAndCanvasWithSnapshot commits the assets, canvas and history together.
func (r *Repository) SaveAssetsAndCanvasWithSnapshot(items []model.Asset, project *model.CanvasProject, snapshot *model.CanvasSnapshot, resourceIDs, restoredResourceIDs []string, cutoff time.Time, limit int, force bool) error {
	next := *project
	history := canvasHistoryChange{
		snapshot: snapshot, snapshotResources: resourceIDs, restoredResources: restoredResourceIDs,
		cutoff: cutoff, keep: limit, forceCapture: force,
	}
	err := r.db.Transaction(func(tx *gorm.DB) error {
		scoped := New(tx)
		for index := range items {
			if err := scoped.UpsertAsset(&items[index]); err != nil {
				return err
			}
		}
		return scoped.writeCanvasHistory(&next, history)
	})
	if err == nil {
		*project = next
	}
	return err
}

func (r *Repository) CanvasHistoryReferencesObject(resource *model.Resource) (bool, error) {
	var count int64
	aliases := r.db.Model(&model.Resource{}).Select("id").Where("endpoint = ? AND bucket = ? AND object_key = ?", resource.Endpoint, resource.Bucket, resource.ObjectKey)
	err := r.db.Model(&model.CanvasSnapshotResource{}).
		Where("resource_id = ? OR resource_id IN (?)", resource.ID, aliases).
		Count(&count).Error
	return count > 0, err
}

func deleteCanvasSnapshots(tx *gorm.DB, ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	if err := tx.Where("snapshot_id IN ?", ids).Delete(&model.CanvasSnapshotResource{}).Error; err != nil {
		return err
	}
	return tx.Where("id IN ?", ids).Delete(&model.CanvasSnapshot{}).Error
}

func (r *Repository) CanvasHistoryResourceReferences(resourceIDs []string) ([]ResourceDirectReference, error) {
	refs := []ResourceDirectReference{}
	if len(resourceIDs) == 0 {
		return refs, nil
	}
	err := r.db.Table("canvas_snapshot_resources AS refs").
		Select("'画布历史版本' AS kind, snapshots.canvas_id AS id, snapshots.title, refs.resource_id").
		Joins("JOIN canvas_snapshots AS snapshots ON snapshots.id = refs.snapshot_id").
		Where("refs.resource_id IN ?", resourceIDs).Distinct().Scan(&refs).Error
	return refs, err
}

func (r *Repository) RequireNoCanvasHistoryReferences(resourceIDs []string) error {
	if len(resourceIDs) == 0 {
		return nil
	}
	var resources []model.Resource
	query := r.db.Select("id").Where("id IN ?", resourceIDs).Order("id")
	if err := query.Find(&resources).Error; err != nil {
		return err
	}
	refs, err := r.CanvasHistoryResourceReferences(resourceIDs)
	if err != nil {
		return err
	}
	if len(refs) > 0 {
		return ErrCanvasHistoryResourceReferenced
	}
	return nil
}
