package conversation

import (
	"encoding/json"
	"errors"
	"log"
	"sort"
	"strings"
	"time"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"

	"gorm.io/gorm"
)

// Service owns /create conversation persistence. CreationRun orchestration
// and pi session transcripts stay outside this type.
type Service struct {
	store Store
	now   func() time.Time
}

func New(store Store) *Service {
	return &Service{store: store, now: func() time.Time { return time.Now().UTC() }}
}

func (s *Service) Available() bool {
	return s.storeReady()
}

// WithRepository returns a copy bound to repo, including a transaction-backed
// repository. Later task binders use this to share one commit.
func (s *Service) WithRepository(repo *repository.Repository) *Service {
	if s == nil {
		return New(NewStore(repo))
	}
	clone := *s
	clone.store = NewStore(repo)
	return &clone
}

// WithTx binds writes to an existing caller transaction. Nested root-DB
// transactions deadlock SQLite, so this must not open a second one.
func (s *Service) WithTx(tx *gorm.DB) *Service {
	if s == nil {
		return nil
	}
	clone := *s
	if s.store == nil {
		clone.store = NewStore(repository.New(tx)).BoundTo(tx)
	} else {
		clone.store = s.store.BoundTo(tx)
	}
	return &clone
}

type Record struct {
	RuntimeKind      string          `json:"runtimeKind,omitempty"`
	RuntimeSessionID string          `json:"runtimeSessionId,omitempty"`
	ID               string          `json:"id"`
	Revision         int64           `json:"revision"`
	UpdatedAt        time.Time       `json:"updatedAt"`
	Deleted          bool            `json:"deleted,omitempty"`
	Document         json.RawMessage `json:"document,omitempty"`
	// 以下字段是列表用的派生信号，不落库：状态由轮次与任务聚合推导。
	Status       string     `json:"status,omitempty"`
	Unread       bool       `json:"unread,omitempty"`
	LastActiveAt *time.Time `json:"lastActiveAt,omitempty"`
	LastViewedAt *time.Time `json:"lastViewedAt,omitempty"`
	ArchivedAt   *time.Time `json:"archivedAt,omitempty"`
	PurgedAt     *time.Time `json:"purgedAt,omitempty"`
}

// 列表状态只描述“需要用户注意什么”，不替代任务自身的状态机。
const (
	StatusIdle      = "idle"
	StatusRunning   = "running"
	StatusUncertain = "uncertain"
	StatusFailed    = "failed"
	StatusCompleted = "completed"
)

type ListResult struct {
	Conversations []Record `json:"conversations"`
	DeletedIDs    []string `json:"deletedIds"`
}

// Summary 是侧栏角标用的轻量计数，不返回对话正文。
type Summary struct {
	Unread  int `json:"unread"`
	Running int `json:"running"`
}

type ImportResult struct {
	Imported     bool   `json:"imported"`
	ID           string `json:"id"`
	Deleted      bool   `json:"deleted,omitempty"`
	Conversation Record `json:"conversation"`
}

type AttachInput struct {
	ConversationID string
	MessageID      string
	TaskID         string
	EffectKey      string
	ResultURLs     []string
	Status         string
	Content        string
}

func (s *Service) List(userID string) (ListResult, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return ListResult{}, errIdentity()
	}
	if !s.storeReady() {
		return ListResult{}, errUnavailable()
	}
	var result ListResult
	err := s.inTx(func(tx *gorm.DB) error {
		rows, listErr := s.store.List(tx, userID)
		if listErr != nil {
			return listErr
		}
		deleted, deletedErr := s.store.ListDeletedIDs(tx, userID)
		if deletedErr != nil {
			return deletedErr
		}
		entries, inboxErr := s.store.Inbox(tx, userID)
		if inboxErr != nil {
			return inboxErr
		}
		records := make([]Record, 0, len(rows))
		for _, row := range rows {
			record, recErr := recordFromRow(&row)
			if recErr != nil {
				// 单条记录损坏不能让整个历史列表消失：跳过并记下 ID，原始数据保留在库中供排查。
				log.Printf("creation_conversation_list_skip_corrupt conversation=%q", row.ConversationID)
				continue
			}
			applyInbox(&record, &row, entries[row.ConversationID])
			records = append(records, record)
		}
		sortRecordsByActivity(records)
		result = ListResult{Conversations: records, DeletedIDs: deleted}
		return nil
	})
	return result, err
}

// Summary 汇总未读与运行中的会话数，供侧栏角标使用。已归档会话不计入。
func (s *Service) Summary(userID string) (Summary, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return Summary{}, errIdentity()
	}
	if !s.storeReady() {
		return Summary{}, errUnavailable()
	}
	var summary Summary
	err := s.inTx(func(tx *gorm.DB) error {
		rows, listErr := s.store.InboxState(tx, userID)
		if listErr != nil {
			return listErr
		}
		entries, inboxErr := s.store.Inbox(tx, userID)
		if inboxErr != nil {
			return inboxErr
		}
		for _, row := range rows {
			entry := entries[row.ConversationID]
			if effectiveArchivedAt(row.ArchivedAt, entry) != nil {
				continue
			}
			if conversationStatus(entry, row.LastViewedAt) == StatusRunning {
				summary.Running++
			}
			if conversationUnread(entry, row.LastViewedAt) {
				summary.Unread++
			}
		}
		return nil
	})
	return summary, err
}

// MarkViewed 记录当前用户已看到该会话的完成结果；它不推进 revision。
func (s *Service) MarkViewed(userID, conversationID string) (Record, error) {
	userID = strings.TrimSpace(userID)
	conversationID = strings.TrimSpace(conversationID)
	if userID == "" {
		return Record{}, errIdentity()
	}
	if _, err := requiredID(conversationID, "对话"); err != nil {
		return Record{}, err
	}
	if !s.storeReady() {
		return Record{}, errUnavailable()
	}
	var record Record
	err := s.inTx(func(tx *gorm.DB) error {
		row, getErr := s.store.Get(tx, userID, conversationID)
		if errors.Is(getErr, gorm.ErrRecordNotFound) {
			return errNotFound()
		}
		if getErr != nil {
			return getErr
		}
		if row.Deleted {
			return errNotFound()
		}
		viewedAt := s.now()
		if _, markErr := s.store.MarkViewed(tx, userID, conversationID, viewedAt); markErr != nil {
			return markErr
		}
		row.LastViewedAt = &viewedAt
		decoded, recErr := recordFromRow(row)
		if recErr != nil {
			return recErr
		}
		entries, inboxErr := s.store.Inbox(tx, userID)
		if inboxErr != nil {
			return inboxErr
		}
		applyInbox(&decoded, row, entries[conversationID])
		record = decoded
		return nil
	})
	return record, err
}

// Archive 只把会话从默认列表隐藏，可随时撤销；运行中的会话不允许归档。
func (s *Service) Archive(userID, conversationID string) (Record, error) {
	return s.setArchived(userID, conversationID, true)
}

// Unarchive 撤销归档。
func (s *Service) Unarchive(userID, conversationID string) (Record, error) {
	return s.setArchived(userID, conversationID, false)
}

func (s *Service) setArchived(userID, conversationID string, archived bool) (Record, error) {
	userID = strings.TrimSpace(userID)
	conversationID = strings.TrimSpace(conversationID)
	if userID == "" {
		return Record{}, errIdentity()
	}
	if _, err := requiredID(conversationID, "对话"); err != nil {
		return Record{}, err
	}
	if !s.storeReady() {
		return Record{}, errUnavailable()
	}
	var record Record
	err := s.inTx(func(tx *gorm.DB) error {
		row, getErr := s.store.Get(tx, userID, conversationID)
		if errors.Is(getErr, gorm.ErrRecordNotFound) {
			return errNotFound()
		}
		if getErr != nil {
			return getErr
		}
		if row.Deleted {
			return errNotFound()
		}
		entries, inboxErr := s.store.Inbox(tx, userID)
		if inboxErr != nil {
			return inboxErr
		}
		entry := entries[conversationID]
		// 归档后又有新活动的会话已自动回到列表，再次归档要重新记时间，否则仍会被判为未归档。
		if archived && effectiveArchivedAt(row.ArchivedAt, entry) == nil {
			if row.RuntimeKind == "durable" {
				if idleErr := ensureConversationIdle(entry); idleErr != nil {
					return idleErr
				}
			}
			archivedAt := s.now()
			if _, setErr := s.store.SetArchived(tx, userID, conversationID, &archivedAt); setErr != nil {
				return setErr
			}
			row.ArchivedAt = &archivedAt
		} else if !archived && row.ArchivedAt != nil {
			if _, setErr := s.store.SetArchived(tx, userID, conversationID, nil); setErr != nil {
				return setErr
			}
			row.ArchivedAt = nil
		}
		decoded, recErr := recordFromRow(row)
		if recErr != nil {
			return recErr
		}
		applyInbox(&decoded, row, entry)
		record = decoded
		return nil
	})
	return record, err
}

// ensureConversationIdle 与列表“执行中”同口径：直接读同一份收件箱聚合，
// 避免列表显示空闲、归档却被拒绝（或反过来）。
func ensureConversationIdle(entry repository.CreationConversationInboxEntry) error {
	if entry.OpenTurns > 0 {
		return errInvalid("请先停止正在运行的对话")
	}
	if entry.ActiveTasks > 0 {
		return errInvalid("请先完成或取消正在运行的生成任务")
	}
	return nil
}

func (s *Service) Get(userID, conversationID string) (Record, error) {
	userID = strings.TrimSpace(userID)
	conversationID = strings.TrimSpace(conversationID)
	if userID == "" {
		return Record{}, errIdentity()
	}
	if _, err := requiredID(conversationID, "对话"); err != nil {
		return Record{}, err
	}
	if !s.storeReady() {
		return Record{}, errUnavailable()
	}
	var record Record
	err := s.inTx(func(tx *gorm.DB) error {
		row, getErr := s.store.Get(tx, userID, conversationID)
		if getErr != nil {
			if errors.Is(getErr, gorm.ErrRecordNotFound) {
				return errNotFound()
			}
			return getErr
		}
		if row.Deleted {
			return errNotFound()
		}
		decoded, recErr := recordFromRow(row)
		if recErr != nil {
			return recErr
		}
		record = decoded
		return nil
	})
	return record, err
}

func (s *Service) Put(userID, conversationID string, expectedRevision int64, raw json.RawMessage) (Record, error) {
	userID = strings.TrimSpace(userID)
	conversationID = strings.TrimSpace(conversationID)
	if userID == "" {
		return Record{}, errIdentity()
	}
	if expectedRevision < 0 {
		return Record{}, errInvalid("对话版本无效")
	}
	doc, err := NormalizeDocument(conversationID, raw)
	if err != nil {
		return Record{}, err
	}
	if !s.storeReady() {
		return Record{}, errUnavailable()
	}
	var record Record
	err = s.inTx(func(tx *gorm.DB) error {
		existing, getErr := s.store.Get(tx, userID, doc.id)
		now := s.now()
		if errors.Is(getErr, gorm.ErrRecordNotFound) {
			if expectedRevision != 0 {
				return errConflict()
			}
			row := &model.CreationConversation{
				UserID: userID, ConversationID: doc.id, Revision: 1,
				Document: string(doc.raw), CreatedAt: now, UpdatedAt: now,
			}
			inserted, insErr := s.store.Insert(tx, row)
			if insErr != nil {
				return insErr
			}
			if !inserted {
				return errConflict()
			}
			decoded, recErr := recordFromRow(row)
			if recErr != nil {
				return recErr
			}
			record = decoded
			return nil
		}
		if getErr != nil {
			return getErr
		}
		if existing.Deleted {
			return errDeleted()
		}
		if existing.RuntimeKind == "durable" {
			return errInvalid("助手会话只允许修改元数据，不能覆盖消息或运行时状态")
		}
		if existing.Revision != expectedRevision {
			if existing.Revision == expectedRevision+1 && DocumentHash([]byte(existing.Document)) == DocumentHash(doc.raw) {
				decoded, recErr := recordFromRow(existing)
				if recErr != nil {
					return recErr
				}
				record = decoded
				return nil
			}
			if err := scrubConversationPrivateData(tx, userID, conversationID); err != nil {
				return err
			}
			return errConflict()
		}
		next := *existing
		next.Revision = existing.Revision + 1
		next.Document = string(doc.raw)
		next.UpdatedAt = now
		swapped, casErr := s.store.CompareAndSwap(tx, userID, doc.id, expectedRevision, &next)
		if casErr != nil {
			return casErr
		}
		if !swapped {
			return errConflict()
		}
		decoded, recErr := recordFromRow(&next)
		if recErr != nil {
			return recErr
		}
		record = decoded
		return nil
	})
	return record, err
}

func (s *Service) Delete(userID, conversationID string, expectedRevision int64) (Record, error) {
	userID = strings.TrimSpace(userID)
	conversationID = strings.TrimSpace(conversationID)
	if userID == "" {
		return Record{}, errIdentity()
	}
	if _, err := requiredID(conversationID, "对话"); err != nil {
		return Record{}, err
	}
	if expectedRevision < 0 {
		return Record{}, errInvalid("对话版本无效")
	}
	if !s.storeReady() {
		return Record{}, errUnavailable()
	}
	var record Record
	err := s.inTx(func(tx *gorm.DB) error {
		existing, getErr := s.store.Get(tx, userID, conversationID)
		if errors.Is(getErr, gorm.ErrRecordNotFound) {
			if expectedRevision != 0 {
				return errNotFound()
			}
			now := s.now()
			row := &model.CreationConversation{
				UserID: userID, ConversationID: conversationID, Revision: 1,
				Document: "{}", Deleted: true, CreatedAt: now, UpdatedAt: now,
			}
			inserted, insErr := s.store.Insert(tx, row)
			if insErr != nil {
				return insErr
			}
			if !inserted {
				current, curErr := s.store.Get(tx, userID, conversationID)
				if curErr != nil {
					return errConflict()
				}
				if !current.Deleted {
					return errConflict()
				}
				decoded, recErr := recordFromRow(current)
				if recErr != nil {
					return recErr
				}
				decoded.Document = nil
				record = decoded
				return nil
			}
			decoded, recErr := recordFromRow(row)
			if recErr != nil {
				return recErr
			}
			decoded.Document = nil
			record = decoded
			return nil
		}
		if getErr != nil {
			return getErr
		}
		if existing.Deleted {
			if err := scrubConversationPrivateData(tx, userID, conversationID); err != nil {
				return err
			}
			decoded, recErr := recordFromRow(existing)
			if recErr != nil {
				return recErr
			}
			decoded.Document = nil
			record = decoded
			return nil
		}
		if existing.Revision != expectedRevision {
			return errConflict()
		}
		if existing.ArchivedAt == nil {
			return errInvalid("请先归档对话，再删除")
		}
		next := *existing
		next.Deleted = true
		var active int64
		if err := tx.Model(&model.AssistantTurn{}).Where("user_id = ? AND scope_kind = ? AND scope_id = ? AND state = ?", userID, "creation", conversationID, "open").Count(&active).Error; err != nil {
			return err
		}
		if active != 0 {
			return errInvalid("请先停止正在运行的对话")
		}
		if err := tx.Table("tasks AS t").
			Joins("JOIN creation_submissions AS s ON s.task_id = t.id AND s.user_id = t.user_id").
			Joins("JOIN creation_runs AS r ON r.id = s.run_id AND r.user_id = s.user_id").
			Where("r.user_id = ? AND r.conversation_id = ? AND t.status NOT IN ?", userID, conversationID, []model.TaskStatus{model.TaskStatusSucceeded, model.TaskStatusFailed, model.TaskStatusCancelled}).
			Count(&active).Error; err != nil {
			return err
		}
		if active != 0 {
			return errInvalid("请先完成或取消正在运行的生成任务")
		}
		if err := scrubConversationPrivateData(tx, userID, conversationID); err != nil {
			return err
		}
		next.Revision = existing.Revision + 1
		next.UpdatedAt = s.now()
		swapped, casErr := s.store.CompareAndSwap(tx, userID, conversationID, existing.Revision, &next)
		if casErr != nil {
			return casErr
		}
		if !swapped {
			return errConflict()
		}
		decoded, recErr := recordFromRow(&next)
		if recErr != nil {
			return recErr
		}
		decoded.Document = nil
		record = decoded
		return nil
	})
	return record, err
}

// PendingPurges returns tombstoned conversations whose Durable files have not
// yet been removed. The caller is the local assistant host runtime only.
func (s *Service) PendingPurges(userID string) ([]string, error) {
	userID = strings.TrimSpace(userID)
	if userID == "" {
		return nil, errIdentity()
	}
	if !s.storeReady() {
		return nil, errUnavailable()
	}
	var ids []string
	err := s.inTx(func(tx *gorm.DB) error {
		if err := tx.Model(&model.CreationConversation{}).
			Where("user_id = ? AND deleted = ? AND purged_at IS NULL", userID, true).
			Order("updated_at ASC, conversation_id ASC").Pluck("conversation_id", &ids).Error; err != nil {
			return err
		}
		for _, id := range ids {
			if err := scrubConversationPrivateData(tx, userID, id); err != nil {
				return err
			}
		}
		return nil
	})
	return ids, err
}

func scrubConversationPrivateData(tx *gorm.DB, userID, conversationID string) error {
	var turnIDs []string
	if err := tx.Model(&model.AssistantTurn{}).Select("turn_id").Where("user_id = ? AND scope_kind = ? AND scope_id = ?", userID, "creation", conversationID).Scan(&turnIDs).Error; err != nil {
		return err
	}
	if len(turnIDs) > 0 {
		if err := tx.Model(&model.ApiCallLog{}).Where("user_id = ? AND turn_id IN ?", userID, turnIDs).
			Updates(map[string]any{"request_body": "", "response_body": ""}).Error; err != nil {
			return err
		}
		if err := tx.Model(&model.AssistantTurn{}).Where("user_id = ? AND scope_kind = ? AND scope_id = ?", userID, "creation", conversationID).
			Update("context_json", "").Error; err != nil {
			return err
		}
	}
	return nil
}

// MarkPurged records that the host successfully removed the conversation files.
func (s *Service) MarkPurged(userID, conversationID string) (Record, error) {
	userID, conversationID = strings.TrimSpace(userID), strings.TrimSpace(conversationID)
	if userID == "" {
		return Record{}, errIdentity()
	}
	if _, err := requiredID(conversationID, "对话"); err != nil {
		return Record{}, err
	}
	if !s.storeReady() {
		return Record{}, errUnavailable()
	}
	var record Record
	err := s.inTx(func(tx *gorm.DB) error {
		row, err := s.store.Get(tx, userID, conversationID)
		if err != nil {
			return err
		}
		if !row.Deleted {
			return errInvalid("只能清理已删除的对话")
		}
		if row.PurgedAt == nil {
			now := s.now()
			if err := tx.Model(&model.CreationConversation{}).Where("user_id = ? AND conversation_id = ? AND deleted = ? AND purged_at IS NULL", userID, conversationID, true).Update("purged_at", now).Error; err != nil {
				return err
			}
			row.PurgedAt = &now
		}
		record, err = recordFromRow(row)
		if err == nil {
			record.Document = nil
		}
		return err
	})
	return record, err
}

func (s *Service) Import(userID, operationID, clientHash string, raw json.RawMessage) (ImportResult, error) {
	userID = strings.TrimSpace(userID)
	operationID = strings.TrimSpace(operationID)
	clientHash = strings.TrimSpace(strings.ToLower(clientHash))
	if userID == "" {
		return ImportResult{}, errIdentity()
	}
	if operationID == "" {
		return ImportResult{}, errInvalid("缺少导入操作标识")
	}
	if !importOperationPattern(operationID) {
		return ImportResult{}, errInvalid("导入操作标识无效")
	}
	doc, err := NormalizeDocument("", raw)
	if err != nil {
		return ImportResult{}, err
	}
	hash := DocumentHash(doc.raw)
	if clientHash != "" && clientHash != hash {
		return ImportResult{}, errConflict()
	}
	if !s.storeReady() {
		return ImportResult{}, errUnavailable()
	}
	var result ImportResult
	err = s.inTx(func(tx *gorm.DB) error {
		byOp, opErr := s.store.GetByImportOperation(tx, userID, operationID)
		if opErr != nil && !errors.Is(opErr, gorm.ErrRecordNotFound) {
			return opErr
		}
		if opErr == nil {
			if byOp.ImportHash != hash {
				return errConflict()
			}
			decoded, recErr := recordFromRow(byOp)
			if recErr != nil {
				return recErr
			}
			result = ImportResult{Imported: false, ID: decoded.ID, Deleted: byOp.Deleted, Conversation: decoded}
			if byOp.Deleted {
				result.Conversation.Document = nil
			}
			return nil
		}
		existing, getErr := s.store.Get(tx, userID, doc.id)
		if getErr != nil && !errors.Is(getErr, gorm.ErrRecordNotFound) {
			return getErr
		}
		if getErr == nil {
			decoded, recErr := recordFromRow(existing)
			if recErr != nil {
				return recErr
			}
			result = ImportResult{Imported: false, ID: decoded.ID, Deleted: existing.Deleted, Conversation: decoded}
			if existing.Deleted {
				result.Conversation.Document = nil
			}
			return nil
		}
		now := s.now()
		row := &model.CreationConversation{
			UserID: userID, ConversationID: doc.id, Revision: 1,
			Document: string(doc.raw), ImportOperationID: operationID, ImportHash: hash,
			CreatedAt: now, UpdatedAt: now,
		}
		inserted, insErr := s.store.Insert(tx, row)
		if insErr != nil {
			if !isUniqueConflict(insErr) {
				return insErr
			}
			return replayImportByOperation(s, tx, userID, operationID, hash, &result)
		}
		if !inserted {
			if replayErr := replayImportByOperation(s, tx, userID, operationID, hash, &result); replayErr == nil {
				return nil
			} else if !isNotFound(replayErr) {
				return replayErr
			}
			current, curErr := s.store.Get(tx, userID, doc.id)
			if curErr != nil {
				return errConflict()
			}
			decoded, recErr := recordFromRow(current)
			if recErr != nil {
				return recErr
			}
			result = ImportResult{Imported: false, ID: decoded.ID, Deleted: current.Deleted, Conversation: decoded}
			if current.Deleted {
				result.Conversation.Document = nil
			}
			return nil
		}
		decoded, recErr := recordFromRow(row)
		if recErr != nil {
			return recErr
		}
		result = ImportResult{Imported: true, ID: decoded.ID, Conversation: decoded}
		return nil
	})
	return result, err
}

// AttachMessageResult updates only result fields of one existing message.
// Task binding itself is not implemented here; a later binder must call this
// inside the same caller transaction via WithTx/WithRepository after it has
// verified the task result's exact ownership.
func (s *Service) AttachMessageResult(userID string, input AttachInput) (Record, error) {
	userID = strings.TrimSpace(userID)
	input.ConversationID = strings.TrimSpace(input.ConversationID)
	input.MessageID = strings.TrimSpace(input.MessageID)
	input.TaskID = strings.TrimSpace(input.TaskID)
	input.EffectKey = strings.TrimSpace(input.EffectKey)
	input.Status = strings.TrimSpace(input.Status)
	if userID == "" {
		return Record{}, errIdentity()
	}
	if _, err := requiredID(input.ConversationID, "对话"); err != nil {
		return Record{}, err
	}
	if _, err := requiredID(input.MessageID, "消息"); err != nil {
		return Record{}, err
	}
	if _, err := requiredID(input.TaskID, "任务"); err != nil {
		return Record{}, err
	}
	if input.Status != "" && input.Status != "done" && input.Status != "error" && input.Status != "cancelled" && input.Status != "pending" && input.Status != "streaming" {
		return Record{}, errInvalid("消息状态无效")
	}
	cleanedURLs := make([]string, 0, len(input.ResultURLs))
	for _, url := range input.ResultURLs {
		text := strings.TrimSpace(url)
		if text == "" {
			continue
		}
		if isTempMediaBlob(text) {
			return Record{}, errInvalid("结果不能包含临时媒体")
		}
		cleanedURLs = append(cleanedURLs, text)
	}
	if !s.storeReady() {
		return Record{}, errUnavailable()
	}
	var record Record
	err := s.inTx(func(tx *gorm.DB) error {
		existing, getErr := s.store.Get(tx, userID, input.ConversationID)
		if errors.Is(getErr, gorm.ErrRecordNotFound) {
			return errNotFound()
		}
		if getErr != nil {
			return getErr
		}
		if existing.Deleted {
			return errDeleted()
		}
		object, decodeErr := decodeObject(json.RawMessage(existing.Document))
		if decodeErr != nil {
			return decodeErr
		}
		messages, _ := object["messages"].([]any)
		var target map[string]any
		for _, item := range messages {
			message, ok := item.(map[string]any)
			if !ok {
				continue
			}
			if strings.TrimSpace(fmtString(message["id"])) == input.MessageID {
				target = message
				break
			}
		}
		if target == nil {
			return errNotFound()
		}
		if !containsString(stringList(target["taskIds"]), input.TaskID) {
			return errMessageTaskMismatch()
		}
		effectKeys := stringList(target["generationEffectKeys"])
		if input.EffectKey != "" && containsString(effectKeys, input.EffectKey) {
			decoded, recErr := recordFromRow(existing)
			if recErr != nil {
				return recErr
			}
			record = decoded
			return nil
		}
		if input.EffectKey != "" {
			effectKeys = append(effectKeys, input.EffectKey)
			asAny := make([]any, 0, len(effectKeys))
			for _, key := range effectKeys {
				asAny = append(asAny, key)
			}
			target["generationEffectKeys"] = asAny
		}
		if len(cleanedURLs) > 0 {
			merged := stringList(target["resultUrls"])
			for _, url := range cleanedURLs {
				if !containsString(merged, url) {
					merged = append(merged, url)
				}
			}
			asAny := make([]any, 0, len(merged))
			for _, url := range merged {
				asAny = append(asAny, url)
			}
			target["resultUrls"] = asAny
		}
		if input.Status != "" {
			target["status"] = input.Status
		}
		if text := strings.TrimSpace(input.Content); text != "" {
			target["content"] = text
		}
		encoded, marshalErr := json.Marshal(object)
		if marshalErr != nil {
			return errInvalid("对话内容无法保存")
		}
		if len(encoded) > maxDocumentBytes {
			return errInvalid("对话内容过大")
		}
		next := *existing
		next.Revision = existing.Revision + 1
		next.Document = string(encoded)
		next.UpdatedAt = s.now()
		swapped, casErr := s.store.CompareAndSwap(tx, userID, input.ConversationID, existing.Revision, &next)
		if casErr != nil {
			return casErr
		}
		if !swapped {
			return errConflict()
		}
		decoded, recErr := recordFromRow(&next)
		if recErr != nil {
			return recErr
		}
		record = decoded
		return nil
	})
	return record, err
}

func (s *Service) storeReady() bool {
	return s != nil && s.store != nil && s.store.Available()
}

func (s *Service) inTx(fn func(*gorm.DB) error) error {
	if !s.storeReady() {
		return errUnavailable()
	}
	if tx := s.store.CurrentTx(); tx != nil {
		return fn(tx)
	}
	db := s.store.DB()
	if db == nil {
		return errUnavailable()
	}
	return db.Transaction(fn)
}

func recordFromRow(row *model.CreationConversation) (Record, error) {
	if row == nil {
		return Record{}, errNotFound()
	}
	record := Record{
		RuntimeKind: row.RuntimeKind, RuntimeSessionID: row.RuntimeSessionID,
		ID:           row.ConversationID,
		Revision:     row.Revision,
		UpdatedAt:    row.UpdatedAt,
		Deleted:      row.Deleted,
		LastViewedAt: row.LastViewedAt,
		ArchivedAt:   row.ArchivedAt,
		PurgedAt:     row.PurgedAt,
	}
	if !row.Deleted {
		if strings.TrimSpace(row.Document) == "" || !json.Valid([]byte(row.Document)) {
			return Record{}, errInvalid("对话记录损坏，已保留现场")
		}
		record.Document = json.RawMessage(row.Document)
	}
	return record, nil
}

// applyInbox 把聚合信号投影到列表记录上。状态是派生值，不写回数据库。
func applyInbox(record *Record, row *model.CreationConversation, entry repository.CreationConversationInboxEntry) {
	record.Status = conversationStatus(entry, row.LastViewedAt)
	record.Unread = conversationUnread(entry, row.LastViewedAt)
	record.ArchivedAt = effectiveArchivedAt(row.ArchivedAt, entry)
	active := row.CreatedAt
	for _, candidate := range []time.Time{row.UpdatedAt, entry.LastTurnAt, entry.LastTaskAt} {
		if candidate.After(active) {
			active = candidate
		}
	}
	record.LastActiveAt = &active
}

// effectiveArchivedAt 返回对外可见的归档时间。归档要求会话空闲，所以归档之后出现的
// 未结束轮次、新轮次或新的任务终态都只能来自用户继续使用；这时会话自动回到默认列表，
// 让新结果的状态点和侧栏角标不被归档隐藏。派生判断覆盖发送、生成和重试所有入口。
func effectiveArchivedAt(archivedAt *time.Time, entry repository.CreationConversationInboxEntry) *time.Time {
	if archivedAt == nil || entry.OpenTurns > 0 || entry.ActiveTasks > 0 ||
		entry.LastTurnAt.After(*archivedAt) || entry.LastTaskAt.After(*archivedAt) {
		return nil
	}
	return archivedAt
}

// conversationStatus 从轮次和任务推导会话状态，而不是维护第二套状态机。
// 只有真的发出去了的回合才算进行中：已提交且未结束的轮次或生成任务；草稿、空会话不算。
// 非运行状态在查看过后直接清空，状态描述的是“还没处理完的结果”，不是历史记录。
func conversationStatus(entry repository.CreationConversationInboxEntry, lastViewedAt *time.Time) string {
	if entry.OpenTurns > 0 || entry.ActiveTasks > 0 {
		return StatusRunning
	}
	if lastViewedAt != nil && !entry.LatestSettledAt.After(*lastViewedAt) {
		return StatusIdle
	}
	// submission_unknown 的任务 status 仍是 failed，必须先看 stage，否则橙点永远显示不出来。
	if entry.LatestStage == "submission_unknown" {
		return StatusUncertain
	}
	switch entry.LatestStatus {
	case model.TaskStatusFailed:
		return StatusFailed
	case model.TaskStatusSucceeded:
		return StatusCompleted
	}
	return StatusIdle
}

// conversationUnread 与列表状态同源：查看前的结果都算未处理，
// 这样侧栏角标和列表里的红/橙/绿点不会各说一套。取消和空闲不算。
func conversationUnread(entry repository.CreationConversationInboxEntry, lastViewedAt *time.Time) bool {
	switch conversationStatus(entry, lastViewedAt) {
	case StatusCompleted, StatusUncertain, StatusFailed:
		return true
	}
	return false
}

func sortRecordsByActivity(records []Record) {
	sort.SliceStable(records, func(i, j int) bool {
		left, right := records[i].LastActiveAt, records[j].LastActiveAt
		switch {
		case left == nil && right == nil:
			return records[i].ID < records[j].ID
		case left == nil:
			return false
		case right == nil:
			return true
		case !left.Equal(*right):
			return left.After(*right)
		default:
			return records[i].ID < records[j].ID
		}
	})
}

func importOperationPattern(value string) bool {
	if utf8Len(value) == 0 || utf8Len(value) > 160 {
		return false
	}
	for _, r := range value {
		if (r >= 'A' && r <= 'Z') || (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '.' || r == '_' || r == ':' || r == '-' {
			continue
		}
		return false
	}
	return true
}

func utf8Len(value string) int {
	return len([]rune(value))
}

func replayImportByOperation(s *Service, tx *gorm.DB, userID, operationID, hash string, result *ImportResult) error {
	byOp, opErr := s.store.GetByImportOperation(tx, userID, operationID)
	if errors.Is(opErr, gorm.ErrRecordNotFound) {
		return errNotFound()
	}
	if opErr != nil {
		return opErr
	}
	if byOp.ImportHash != hash {
		return errConflict()
	}
	decoded, recErr := recordFromRow(byOp)
	if recErr != nil {
		return recErr
	}
	*result = ImportResult{Imported: false, ID: decoded.ID, Deleted: byOp.Deleted, Conversation: decoded}
	if byOp.Deleted {
		result.Conversation.Document = nil
	}
	return nil
}

func isUniqueConflict(err error) bool {
	if err == nil {
		return false
	}
	return strings.Contains(strings.ToLower(err.Error()), "unique constraint failed")
}

func isNotFound(err error) bool {
	var convErr *Error
	return errors.As(err, &convErr) && convErr.Reason == ReasonNotFound
}

func fmtString(value any) string {
	if value == nil {
		return ""
	}
	text, _ := value.(string)
	if text != "" {
		return text
	}
	encoded, err := json.Marshal(value)
	if err != nil {
		return ""
	}
	return strings.Trim(string(encoded), `"`)
}
