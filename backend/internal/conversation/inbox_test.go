package conversation_test

import (
	"testing"
	"time"

	"gorm.io/gorm"

	"infinite-canvas/backend/internal/conversation"
	"infinite-canvas/backend/internal/model"
)

// seedConversationTask 写入一条 生成草稿 -> 提交 -> 任务 链路，供状态派生测试使用。
func seedConversationTask(t *testing.T, db *gorm.DB, conversationID, taskID string, status model.TaskStatus, stage string, completedAt *time.Time) {
	t.Helper()
	runID := "run-" + taskID
	statusPtr := taskID
	if err := db.Create(&model.CreationRun{
		ID: runID, UserID: "owner", ConversationID: conversationID, ClientKey: runID, Status: "submitted",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.CreationSubmission{
		ID: "submission-" + taskID, UserID: "owner", RunID: runID, ItemKey: taskID, TaskID: &statusPtr,
	}).Error; err != nil {
		t.Fatal(err)
	}
	createdAt := time.Now().UTC().Add(-time.Minute)
	if err := db.Create(&model.Task{
		ID: taskID, UserID: "owner", Status: status, Stage: stage, CreatedAt: createdAt, CompletedAt: completedAt,
	}).Error; err != nil {
		t.Fatal(err)
	}
}

func seedOpenTurn(t *testing.T, db *gorm.DB, conversationID, turnID string) {
	t.Helper()
	if err := db.Create(&model.AssistantTurn{
		TurnID: turnID, UserID: "owner", ScopeKind: "creation", ScopeID: conversationID, State: "open",
		CanvasID: conversationID, CreatedAt: time.Now().UTC(),
	}).Error; err != nil {
		t.Fatal(err)
	}
}

func conversationRecord(t *testing.T, svc *conversation.Service, id string) conversation.Record {
	t.Helper()
	list, err := svc.List("owner")
	if err != nil {
		t.Fatal(err)
	}
	for _, record := range list.Conversations {
		if record.ID == id {
			return record
		}
	}
	t.Fatalf("conversation %s missing from list", id)
	return conversation.Record{}
}

func TestCreationConversationStatusFollowsTurnsAndTasks(t *testing.T) {
	completedAt := time.Now().UTC().Add(-10 * time.Second)
	for _, tc := range []struct {
		name       string
		openTurn   bool
		status     model.TaskStatus
		stage      string
		finishedAt *time.Time
		want       string
	}{
		{name: "running on open turn", openTurn: true, status: model.TaskStatusSucceeded, finishedAt: &completedAt, want: conversation.StatusRunning},
		// 已发出、还没结束的轮次或生成任务都算进行中；空会话和草稿不算。
		{name: "running on queued task", status: model.TaskStatusQueued, want: conversation.StatusRunning},
		{name: "uncertain before failed", status: model.TaskStatusFailed, stage: "submission_unknown", finishedAt: &completedAt, want: conversation.StatusUncertain},
		{name: "failed", status: model.TaskStatusFailed, finishedAt: &completedAt, want: conversation.StatusFailed},
		{name: "completed", status: model.TaskStatusSucceeded, finishedAt: &completedAt, want: conversation.StatusCompleted},
		{name: "cancelled stays idle", status: model.TaskStatusCancelled, finishedAt: &completedAt, want: conversation.StatusIdle},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, _, svc := openConversationFixture(t)
			created, err := svc.CreateAssistant("owner")
			if err != nil {
				t.Fatal(err)
			}
			seedConversationTask(t, db, created.ID, "task-1", tc.status, tc.stage, tc.finishedAt)
			if tc.openTurn {
				seedOpenTurn(t, db, created.ID, "turn-1")
			}
			if got := conversationRecord(t, svc, created.ID).Status; got != tc.want {
				t.Fatalf("status = %s want %s", got, tc.want)
			}
		})
	}
}

// 最近一次终态任务决定失败/完成，更早的成功记录不应覆盖它。
func TestCreationConversationStatusUsesLatestSettledTask(t *testing.T) {
	db, _, svc := openConversationFixture(t)
	created, err := svc.CreateAssistant("owner")
	if err != nil {
		t.Fatal(err)
	}
	older := time.Now().UTC().Add(-time.Hour)
	newer := time.Now().UTC().Add(-time.Minute)
	seedConversationTask(t, db, created.ID, "task-old", model.TaskStatusSucceeded, "", &older)
	seedConversationTask(t, db, created.ID, "task-new", model.TaskStatusFailed, "", &newer)
	if got := conversationRecord(t, svc, created.ID).Status; got != conversation.StatusFailed {
		t.Fatalf("status = %s want %s", got, conversation.StatusFailed)
	}
}

func TestMarkViewedClearsUnreadWithoutTouchingRevision(t *testing.T) {
	db, _, svc := openConversationFixture(t)
	created, err := svc.CreateAssistant("owner")
	if err != nil {
		t.Fatal(err)
	}
	finishedAt := time.Now().UTC().Add(-time.Second)
	seedConversationTask(t, db, created.ID, "task-1", model.TaskStatusSucceeded, "", &finishedAt)
	if record := conversationRecord(t, svc, created.ID); !record.Unread {
		t.Fatal("completed conversation must be unread before it is viewed")
	}
	summary, err := svc.Summary("owner")
	if err != nil || summary.Unread != 1 {
		t.Fatalf("summary = %+v err = %v", summary, err)
	}
	viewed, err := svc.MarkViewed("owner", created.ID)
	if err != nil {
		t.Fatal(err)
	}
	if viewed.Unread {
		t.Fatal("marking viewed must clear unread")
	}
	if viewed.Status != conversation.StatusIdle {
		t.Fatalf("marking viewed must clear status, got %s", viewed.Status)
	}
	if viewed.Revision != created.Revision {
		t.Fatalf("marking viewed changed revision: %d -> %d", created.Revision, viewed.Revision)
	}
	if summary, err := svc.Summary("owner"); err != nil || summary.Unread != 0 {
		t.Fatalf("summary after view = %+v err = %v", summary, err)
	}
}

// 未查看过的失败结果保持红点；查看后清空，但进行中的会话仍然显示运行中。
func TestViewedStatusClearsButRunningStays(t *testing.T) {
	db, _, svc := openConversationFixture(t)
	created, err := svc.CreateAssistant("owner")
	if err != nil {
		t.Fatal(err)
	}
	finishedAt := time.Now().UTC().Add(-time.Second)
	seedConversationTask(t, db, created.ID, "task-1", model.TaskStatusFailed, "", &finishedAt)
	if got := conversationRecord(t, svc, created.ID).Status; got != conversation.StatusFailed {
		t.Fatalf("status = %s want %s", got, conversation.StatusFailed)
	}
	if _, err := svc.MarkViewed("owner", created.ID); err != nil {
		t.Fatal(err)
	}
	if got := conversationRecord(t, svc, created.ID).Status; got != conversation.StatusIdle {
		t.Fatalf("viewed status = %s want idle", got)
	}
	seedOpenTurn(t, db, created.ID, "turn-1")
	if got := conversationRecord(t, svc, created.ID).Status; got != conversation.StatusRunning {
		t.Fatalf("running status = %s want running", got)
	}
}

// 未读与状态必须同源：失败的结果也算“还没看过”，侧栏角标不能漏掉它。
func TestUnreadMatchesUnsettledStatus(t *testing.T) {
	db, _, svc := openConversationFixture(t)
	created, err := svc.CreateAssistant("owner")
	if err != nil {
		t.Fatal(err)
	}
	finishedAt := time.Now().UTC().Add(-time.Second)
	seedConversationTask(t, db, created.ID, "task-failed", model.TaskStatusFailed, "", &finishedAt)
	record := conversationRecord(t, svc, created.ID)
	if record.Status != conversation.StatusFailed || !record.Unread {
		t.Fatalf("failed result must be unread: status = %s unread = %v", record.Status, record.Unread)
	}
	if summary, err := svc.Summary("owner"); err != nil || summary.Unread != 1 {
		t.Fatalf("summary = %+v err = %v", summary, err)
	}
	// 取消不是待处理结果，既不显示状态也不计未读。
	other, err := svc.CreateAssistant("owner")
	if err != nil {
		t.Fatal(err)
	}
	seedConversationTask(t, db, other.ID, "task-cancelled", model.TaskStatusCancelled, "", &finishedAt)
	cancelled := conversationRecord(t, svc, other.ID)
	if cancelled.Status != conversation.StatusIdle || cancelled.Unread {
		t.Fatalf("cancelled result must stay idle: status = %s unread = %v", cancelled.Status, cancelled.Unread)
	}
	if summary, err := svc.Summary("owner"); err != nil || summary.Unread != 1 {
		t.Fatalf("summary after cancel = %+v err = %v", summary, err)
	}
}

func TestArchiveRejectsActiveConversationAndIsReversible(t *testing.T) {
	db, _, svc := openConversationFixture(t)
	created, err := svc.CreateAssistant("owner")
	if err != nil {
		t.Fatal(err)
	}
	seedOpenTurn(t, db, created.ID, "turn-1")
	if _, err := svc.Archive("owner", created.ID); err == nil {
		t.Fatal("archiving a conversation with an open turn must fail")
	}
	if err := db.Model(&model.AssistantTurn{}).Where("turn_id = ?", "turn-1").Update("state", "settled").Error; err != nil {
		t.Fatal(err)
	}
	archived, err := svc.Archive("owner", created.ID)
	if err != nil {
		t.Fatal(err)
	}
	if archived.ArchivedAt == nil || archived.Revision != created.Revision {
		t.Fatalf("archive = %+v", archived)
	}
	// 重复归档是幂等的：时间不变，也不新增写入错误。
	again, err := svc.Archive("owner", created.ID)
	if err != nil || again.ArchivedAt == nil || !again.ArchivedAt.Equal(*archived.ArchivedAt) {
		t.Fatalf("repeated archive = %+v err = %v", again, err)
	}
	restored, err := svc.Unarchive("owner", created.ID)
	if err != nil {
		t.Fatal(err)
	}
	if restored.ArchivedAt != nil {
		t.Fatalf("unarchive = %+v", restored)
	}
}
