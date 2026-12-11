package repository

import (
	"errors"
	"strings"
	"time"

	"infinite-canvas/backend/internal/model"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// CreationConversationInboxEntry 是一次聚合出来的会话收件箱信号。
// 时间统一取 Unix 秒：SQLite 聚合表达式列没有声明类型，直接扫进 time.Time 不可靠。
// 零值表示没有对应记录。
type CreationConversationInboxEntry struct {
	OpenTurns   int64
	ActiveTasks int64
	LastTurnAt  time.Time
	LastTaskAt  time.Time
	// LatestSettledAt 是最近一次终态任务的完成时间，用于判断结果是否已被查看。
	LatestSettledAt time.Time
	LatestStatus    model.TaskStatus
	LatestStage     string
}

func (r *Repository) creationConversationDB(tx *gorm.DB) *gorm.DB {
	if tx != nil {
		return tx
	}
	if r == nil {
		return nil
	}
	return r.db
}

func (r *Repository) CreationConversation(tx *gorm.DB, userID, conversationID string) (*model.CreationConversation, error) {
	db := r.creationConversationDB(tx)
	if db == nil {
		return nil, errors.New("创作对话存储不可用")
	}
	var row model.CreationConversation
	err := db.Where("user_id = ? AND conversation_id = ?", strings.TrimSpace(userID), strings.TrimSpace(conversationID)).First(&row).Error
	if err != nil {
		return nil, err
	}
	return &row, nil
}

func (r *Repository) CreationConversationByImportOperation(tx *gorm.DB, userID, operationID string) (*model.CreationConversation, error) {
	db := r.creationConversationDB(tx)
	if db == nil {
		return nil, errors.New("创作对话存储不可用")
	}
	operationID = strings.TrimSpace(operationID)
	if operationID == "" {
		return nil, gorm.ErrRecordNotFound
	}
	var row model.CreationConversation
	err := db.Where("user_id = ? AND import_operation_id = ?", strings.TrimSpace(userID), operationID).First(&row).Error
	if err != nil {
		return nil, err
	}
	return &row, nil
}

func (r *Repository) ListCreationConversations(tx *gorm.DB, userID string) ([]model.CreationConversation, error) {
	db := r.creationConversationDB(tx)
	if db == nil {
		return nil, errors.New("创作对话存储不可用")
	}
	var rows []model.CreationConversation
	err := db.Where("user_id = ? AND deleted = ?", strings.TrimSpace(userID), false).
		Order("updated_at DESC").
		Find(&rows).Error
	return rows, err
}

func (r *Repository) ListDeletedCreationConversationIDs(tx *gorm.DB, userID string) ([]string, error) {
	db := r.creationConversationDB(tx)
	if db == nil {
		return nil, errors.New("创作对话存储不可用")
	}
	var rows []model.CreationConversation
	if err := db.Select("conversation_id").
		Where("user_id = ? AND deleted = ?", strings.TrimSpace(userID), true).
		Find(&rows).Error; err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ConversationID)
	}
	return ids, nil
}

func (r *Repository) InsertCreationConversation(tx *gorm.DB, row *model.CreationConversation) (bool, error) {
	db := r.creationConversationDB(tx)
	if db == nil {
		return false, errors.New("创作对话存储不可用")
	}
	result := db.Clauses(clause.OnConflict{DoNothing: true}).Create(row)
	if result.Error != nil {
		return false, result.Error
	}
	return result.RowsAffected == 1, nil
}

func (r *Repository) CompareAndSwapCreationConversation(tx *gorm.DB, userID, conversationID string, expectedRevision int64, next *model.CreationConversation) (bool, error) {
	db := r.creationConversationDB(tx)
	if db == nil {
		return false, errors.New("创作对话存储不可用")
	}
	if next == nil {
		return false, errors.New("创作对话内容无效")
	}
	result := db.Model(&model.CreationConversation{}).
		Where("user_id = ? AND conversation_id = ? AND revision = ?", strings.TrimSpace(userID), strings.TrimSpace(conversationID), expectedRevision).
		Updates(map[string]any{
			"revision":            next.Revision,
			"document":            next.Document,
			"deleted":             next.Deleted,
			"import_operation_id": next.ImportOperationID,
			"import_hash":         next.ImportHash,
			"updated_at":          next.UpdatedAt,
		})
	if result.Error != nil {
		return false, result.Error
	}
	return result.RowsAffected == 1, nil
}

// ListCreationConversationInboxState 只取收件箱判定需要的列，不加载对话正文。
func (r *Repository) ListCreationConversationInboxState(tx *gorm.DB, userID string) ([]model.CreationConversation, error) {
	db := r.creationConversationDB(tx)
	if db == nil {
		return nil, errors.New("创作对话存储不可用")
	}
	var rows []model.CreationConversation
	err := db.Select("conversation_id", "last_viewed_at", "archived_at", "created_at", "updated_at").
		Where("user_id = ? AND deleted = ?", strings.TrimSpace(userID), false).
		Find(&rows).Error
	return rows, err
}

// CreationConversationInbox 一次取出某用户全部创作会话的收件箱聚合。
// 三条查询都按 conversation 分组，避免列表逐条回查任务和轮次。
func (r *Repository) CreationConversationInbox(tx *gorm.DB, userID string) (map[string]CreationConversationInboxEntry, error) {
	db := r.creationConversationDB(tx)
	if db == nil {
		return nil, errors.New("创作对话存储不可用")
	}
	userID = strings.TrimSpace(userID)
	entries := map[string]CreationConversationInboxEntry{}

	var turns []struct {
		ConversationID string
		OpenTurns      int64
		LastTurnAt     int64
	}
	if err := db.Raw(`
		SELECT scope_id AS conversation_id,
			SUM(CASE WHEN state = ? AND undone = 0 THEN 1 ELSE 0 END) AS open_turns,
			COALESCE(MAX(`+sqliteEpochMillis("created_at")+`), 0) AS last_turn_at
		FROM assistant_turns
		WHERE user_id = ? AND scope_kind = ?
		GROUP BY scope_id
	`, "open", userID, "creation").Scan(&turns).Error; err != nil {
		return nil, err
	}
	for _, row := range turns {
		entry := entries[row.ConversationID]
		entry.OpenTurns = row.OpenTurns
		entry.LastTurnAt = unixOrZero(row.LastTurnAt)
		entries[row.ConversationID] = entry
	}

	var tasks []struct {
		ConversationID string
		ActiveTasks    int64
		LastTaskAt     int64
	}
	if err := db.Raw(`
		SELECT r.conversation_id AS conversation_id,
			SUM(CASE WHEN t.status IN ('queued','running') THEN 1 ELSE 0 END) AS active_tasks,
			COALESCE(MAX(`+sqliteEpochMillis("COALESCE(t.completed_at, t.created_at)")+`), 0) AS last_task_at
		FROM creation_runs r
		JOIN creation_submissions s ON s.run_id = r.id AND s.user_id = r.user_id
		JOIN tasks t ON t.id = s.task_id AND t.user_id = s.user_id
		WHERE r.user_id = ? AND s.revoked_at IS NULL
		GROUP BY r.conversation_id
	`, userID).Scan(&tasks).Error; err != nil {
		return nil, err
	}
	for _, row := range tasks {
		entry := entries[row.ConversationID]
		entry.ActiveTasks = row.ActiveTasks
		entry.LastTaskAt = unixOrZero(row.LastTaskAt)
		entries[row.ConversationID] = entry
	}

	// 最近一次终态任务决定红点/橙点；只取状态、阶段和完成时间。
	var latest []struct {
		ConversationID string
		Status         string
		Stage          string
		SettledAt      int64
	}
	if err := db.Raw(`
		SELECT conversation_id, status, stage, settled_at FROM (
			SELECT r.conversation_id AS conversation_id, t.status AS status, t.stage AS stage,
				COALESCE(`+sqliteEpochMillis("t.completed_at")+`, 0) AS settled_at,
				ROW_NUMBER() OVER (PARTITION BY r.conversation_id ORDER BY t.completed_at DESC, t.created_at DESC, t.id DESC) AS rank
			FROM creation_runs r
			JOIN creation_submissions s ON s.run_id = r.id AND s.user_id = r.user_id
			JOIN tasks t ON t.id = s.task_id AND t.user_id = s.user_id
			WHERE r.user_id = ? AND s.revoked_at IS NULL AND t.completed_at IS NOT NULL
		) WHERE rank = 1
	`, userID).Scan(&latest).Error; err != nil {
		return nil, err
	}
	for _, row := range latest {
		entry := entries[row.ConversationID]
		entry.LatestStatus = model.TaskStatus(row.Status)
		entry.LatestStage = row.Stage
		entry.LatestSettledAt = unixOrZero(row.SettledAt)
		entries[row.ConversationID] = entry
	}
	return entries, nil
}

// MarkCreationConversationViewed 推进会话的查看时间。它不改 revision、不改 updated_at。
func (r *Repository) MarkCreationConversationViewed(tx *gorm.DB, userID, conversationID string, at time.Time) (bool, error) {
	db := r.creationConversationDB(tx)
	if db == nil {
		return false, errors.New("创作对话存储不可用")
	}
	result := db.Model(&model.CreationConversation{}).
		Where("user_id = ? AND conversation_id = ? AND deleted = ?", strings.TrimSpace(userID), strings.TrimSpace(conversationID), false).
		UpdateColumn("last_viewed_at", at)
	if result.Error != nil {
		return false, result.Error
	}
	return result.RowsAffected == 1, nil
}

// SetCreationConversationArchived 设置或清除归档时间。nil 表示取消归档。
func (r *Repository) SetCreationConversationArchived(tx *gorm.DB, userID, conversationID string, archivedAt *time.Time) (bool, error) {
	db := r.creationConversationDB(tx)
	if db == nil {
		return false, errors.New("创作对话存储不可用")
	}
	result := db.Model(&model.CreationConversation{}).
		Where("user_id = ? AND conversation_id = ? AND deleted = ?", strings.TrimSpace(userID), strings.TrimSpace(conversationID), false).
		UpdateColumn("archived_at", archivedAt)
	if result.Error != nil {
		return false, result.Error
	}
	return result.RowsAffected == 1, nil
}

// sqliteEpochMillis 把 SQLite 时间列换成 Unix 毫秒。秒级 strftime('%s') 会截掉同一秒内的先后，
// 让“查看后又完成”“归档后又发送”判错；SQLite 内部按毫秒保存时间，向下取整不会把早的算成晚的。
func sqliteEpochMillis(column string) string {
	return "CAST((julianday(" + column + ") - 2440587.5) * 86400000 AS INTEGER)"
}

func unixOrZero(millis int64) time.Time {
	if millis <= 0 {
		return time.Time{}
	}
	return time.UnixMilli(millis).UTC()
}
