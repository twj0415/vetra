package creation

import (
	"encoding/json"
	"maps"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/contextcontract"
	"infinite-canvas/backend/internal/model"
)

func directCommand(t *testing.T) (*harness, ChatGeneration) {
	t.Helper()
	h, detail, approval := chatHarness(t)
	var draft ChatDraft
	raw, _ := json.Marshal(detail.Run.State)
	if err := json.Unmarshal(raw, &draft); err != nil {
		t.Fatal(err)
	}
	draft.ID, draft.ExpectedRevision = "", 0
	cmd := ChatGeneration{ClientRequestID: "direct-request", Draft: draft, Request: approval.Request}
	freezeChatCommand(t, h, &cmd, "direct-prepared")
	return h, cmd
}

func preparedChatTurn(t *testing.T, h *harness, cmd ChatGeneration, id string) model.AssistantTurn {
	t.Helper()
	frozen := contextcontract.Envelope{Input: contextcontract.Input{Kind: cmd.Draft.Kind, RawPrompt: cmd.Draft.Prompt, Preferences: contextcontract.Preferences{RequestID: cmd.ClientRequestID, Model: cmd.Draft.Model, Count: cmd.Draft.Count, Options: cmd.Draft.Options}}, Result: &contextcontract.Result{SchemaVersion: 1, Status: "ready", RawPrompt: cmd.Draft.Prompt, Prompt: cmd.Draft.Prompt, HistoryRevision: "fixture-history", Operation: "create"}}
	raw, err := json.Marshal(frozen)
	if err != nil {
		t.Fatal(err)
	}
	return model.AssistantTurn{TurnID: id, UserID: h.user, ScopeKind: "creation", ScopeID: "chat", ClientRequestID: "context:" + cmd.ClientRequestID, State: "settled", ContextJSON: string(raw)}
}

func freezeChatCommand(t *testing.T, h *harness, cmd *ChatGeneration, id string) {
	t.Helper()
	cmd.Draft.Intent = &ChatGenerationIntent{Operation: "create"}
	cmd.Request.Input["metadata"] = map[string]any{"generationIntent": cmd.Draft.Intent}
	turn := preparedChatTurn(t, h, *cmd, id)
	if err := h.db.Create(&turn).Error; err != nil {
		t.Fatal(err)
	}
	cmd.OriginTurnID = id
}

func TestDirectChatGenerationKeepsOriginalTasksAndSnapshot(t *testing.T) {
	h, cmd := directCommand(t)
	first, err := h.svc.GenerateChat(h.user, "chat", cmd)
	if err != nil {
		t.Fatal(err)
	}
	again, err := h.svc.GenerateChat(h.user, "chat", cmd)
	if err != nil || again.Run.ID != first.Run.ID || h.tasks.admitN.Load() != 2 {
		t.Fatalf("duplicate submission: %v", err)
	}
	receipt, err := h.svc.ResolveChatGeneration(h.user, "chat", cmd.ClientRequestID)
	if err != nil || receipt.Run.Status != "submitted" || receipt.Submissions[0].TaskID == nil || first.Submissions[0].TaskID == nil || *receipt.Submissions[0].TaskID != *first.Submissions[0].TaskID {
		t.Fatalf("original receipt: %v", err)
	}
	raw, _ := json.Marshal(receipt)
	if strings.Contains(string(raw), "test-only-secret") {
		t.Fatal("credentials in output")
	}
	cmd.Draft.Prompt = "different prompt"
	if _, err := h.svc.GenerateChat(h.user, "chat", cmd); err == nil {
		t.Fatal("changed snapshot accepted")
	}
}

func TestDirectChatGenerationPersistsPreparedTurnAndOriginalReceipt(t *testing.T) {
	h, cmd := directCommand(t)
	turn := preparedChatTurn(t, h, cmd, "prepared-turn")
	if err := h.db.Create(&turn).Error; err != nil {
		t.Fatal(err)
	}
	cmd.OriginTurnID = turn.TurnID
	first, err := h.svc.GenerateChat(h.user, "chat", cmd)
	if err != nil {
		t.Fatal(err)
	}
	again, err := h.svc.GenerateChat(h.user, "chat", cmd)
	if err != nil || again.Run.ID != first.Run.ID || again.Run.OriginTurnID != turn.TurnID || h.tasks.admitN.Load() != 2 {
		t.Fatalf("prepared duplicate: %#v %v", again, err)
	}
	for _, read := range []func(string, string, string) (*Detail, error){h.svc.ChatGenerationReceipt, h.svc.ResolveChatGeneration} {
		receipt, err := read(h.user, "chat", cmd.ClientRequestID)
		if err != nil || receipt.Run.OriginTurnID != turn.TurnID || receipt.Run.ID != first.Run.ID {
			t.Fatalf("prepared receipt: %#v %v", receipt, err)
		}
	}
	items, err := h.svc.ChatDrafts(h.user, "chat")
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, item := range items {
		if item.Run.ID == first.Run.ID {
			found = true
			if item.Run.OriginTurnID != turn.TurnID {
				t.Fatal("history lost prepared turn")
			}
		}
	}
	if !found {
		t.Fatal("generation missing from history")
	}
	cmd.OriginTurnID = ""
	if _, err := h.svc.GenerateChat(h.user, "chat", cmd); err == nil {
		t.Fatal("request changed its origin")
	}
	cmd.ClientRequestID = "another-request"
	freezeChatCommand(t, h, &cmd, "next-prepared")
	next, err := h.svc.GenerateChat(h.user, "chat", cmd)
	if err != nil || next.Run.ID == first.Run.ID || h.tasks.admitN.Load() != 4 {
		t.Fatalf("intentional repeated prompt: %#v %v", next, err)
	}
}

func TestDirectChatGenerationRetryCannotCreateAnotherRecord(t *testing.T) {
	h, cmd := directCommand(t)
	turn := preparedChatTurn(t, h, cmd, "prepared-turn")
	if err := h.db.Create(&turn).Error; err != nil {
		t.Fatal(err)
	}
	cmd.OriginTurnID = turn.TurnID
	first, err := h.svc.GenerateChat(h.user, "chat", cmd)
	if err != nil {
		t.Fatal(err)
	}
	retry := cmd
	retry.ClientRequestID = "retry-request"
	retry.Draft.Count = 1
	retry.Request.Input = maps.Clone(cmd.Request.Input)
	for _, source := range []any{*first.Submissions[0].TaskID, "", 123, nil} {
		retry.Request.Input["metadata"] = map[string]any{"retryOf": source}
		if _, err := h.svc.GenerateChat(h.user, "chat", retry); err == nil {
			t.Fatalf("retry created a new generation: %#v", source)
		}
	}
	items, err := h.svc.ChatDrafts(h.user, "chat")
	if err != nil || len(items) != 2 || h.tasks.admitN.Load() != 2 {
		t.Fatalf("retry changed original receipts: %#v %v", items, err)
	}
}

func TestDirectChatGenerationRejectsUnrelatedRetrySource(t *testing.T) {
	h, cmd := directCommand(t)
	turn := preparedChatTurn(t, h, cmd, "prepared-turn")
	if err := h.db.Create(&turn).Error; err != nil {
		t.Fatal(err)
	}
	cmd.OriginTurnID = turn.TurnID
	first, err := h.svc.GenerateChat(h.user, "chat", cmd)
	if err != nil {
		t.Fatal(err)
	}

	retry := cmd
	retry.ClientRequestID = "retry-request"
	retry.Draft.Count = 1
	retry.Request.Input = maps.Clone(cmd.Request.Input)
	retry.Request.Input["metadata"] = map[string]any{"retryOf": "missing-task"}
	if _, err := h.svc.GenerateChat(h.user, "chat", retry); err == nil {
		t.Fatal("unknown retry task accepted")
	}
	retry.Request.Input["metadata"].(map[string]any)["retryOf"] = *first.Submissions[0].TaskID
	retry.Request.Prompt = "rewritten prompt"
	if _, err := h.svc.GenerateChat(h.user, "chat", retry); err == nil {
		t.Fatal("changed retry prompt accepted")
	}
	retry.Request.Prompt = cmd.Request.Prompt
	originalTaskID := *first.Submissions[0].TaskID
	if err := h.db.Model(&model.Task{}).Where("id = ?", originalTaskID).Update("user_id", "foreign").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := h.svc.GenerateChat(h.user, "chat", retry); err == nil {
		t.Fatal("foreign retry task accepted")
	}
	if err := h.db.Model(&model.Task{}).Where("id = ?", originalTaskID).Update("user_id", h.user).Error; err != nil {
		t.Fatal(err)
	}
	if err := h.db.Model(&model.CreationRun{}).Where("id = ?", first.Run.ID).Update("conversation_id", "another-chat").Error; err != nil {
		t.Fatal(err)
	}
	if _, err := h.svc.GenerateChat(h.user, "chat", retry); err == nil {
		t.Fatal("cross-conversation retry accepted")
	}
	if h.tasks.admitN.Load() != 2 {
		t.Fatal("invalid retry admitted tasks")
	}
}

func TestDirectChatGenerationRejectsInvalidPreparedTurn(t *testing.T) {
	for _, name := range []string{"missing", "foreign", "scope_kind", "conversation", "request", "open", "undone", "spaced", "long"} {
		t.Run(name, func(t *testing.T) {
			h, cmd := directCommand(t)
			turn := preparedChatTurn(t, h, cmd, "prepared-turn")
			switch name {
			case "foreign":
				turn.UserID = "foreign"
			case "scope_kind":
				turn.ScopeKind = "canvas"
			case "conversation":
				turn.ScopeID = "another-chat"
			case "request":
				turn.ContextJSON = strings.Replace(turn.ContextJSON, "direct-request", "another-request", 1)
			case "open":
				turn.State = "open"
			case "undone":
				turn.Undone = true
			}
			if name != "missing" {
				if err := h.db.Create(&turn).Error; err != nil {
					t.Fatal(err)
				}
			}
			cmd.OriginTurnID = turn.TurnID
			if name == "spaced" {
				cmd.OriginTurnID = " prepared-turn "
			}
			if name == "long" {
				cmd.OriginTurnID = strings.Repeat("x", 65)
			}
			if _, err := h.svc.GenerateChat(h.user, "chat", cmd); err == nil {
				t.Fatal("invalid prepared turn accepted")
			}
			if h.tasks.admitN.Load() != 0 {
				t.Fatal("invalid origin admitted tasks")
			}
		})
	}
}

func TestDirectChatGenerationResolutionFencesDelayedRequest(t *testing.T) {
	h, cmd := directCommand(t)
	receipt, err := h.svc.ResolveChatGeneration(h.user, "chat", cmd.ClientRequestID)
	if err != nil || receipt.Run.Status != "cancelled" {
		t.Fatalf("missing request fence: %v", err)
	}
	if _, err := h.svc.GenerateChat(h.user, "chat", cmd); err == nil {
		t.Fatal("delayed request executed")
	}
	if h.tasks.admitN.Load() != 0 {
		t.Fatal("fenced request admitted task")
	}
	cmd.ClientRequestID = "fresh-request"
	freezeChatCommand(t, h, &cmd, "fresh-prepared")
	if _, err := h.svc.GenerateChat(h.user, "chat", cmd); err != nil {
		t.Fatal(err)
	}
}

func TestDirectChatVideoGenerationAndInvalidRequestIdentity(t *testing.T) {
	h, cmd := directCommand(t)
	cmd.Draft.Kind, cmd.Draft.Count, cmd.Draft.Model = "video", 1, "custom-video"
	cmd.Request.Type, cmd.Request.Operation, cmd.Request.Model = "canvas_video", "video", "custom-video"
	cmd.Request.Input["mode"] = "video"
	cmd.Request.Input["config"].(map[string]any)["model"] = "custom-video"
	freezeChatCommand(t, h, &cmd, "video-prepared")
	first, err := h.svc.GenerateChat(h.user, "chat", cmd)
	if err != nil || len(first.Submissions) != 1 || h.tasks.admitN.Load() != 1 {
		t.Fatalf("video submission: %v", err)
	}
	for _, invalid := range []string{"", " spaced ", strings.Repeat("x", 81)} {
		cmd.ClientRequestID = invalid
		if _, err := h.svc.GenerateChat(h.user, "chat", cmd); err == nil {
			t.Fatal("invalid generation identity")
		}
		if _, err := h.svc.ChatGenerationReceipt(h.user, "chat", invalid); err == nil {
			t.Fatal("invalid receipt identity")
		}
		if _, err := h.svc.ResolveChatGeneration(h.user, "chat", invalid); err == nil {
			t.Fatal("invalid resolution identity")
		}
	}
}

func TestDirectChatGenerationRejectsForeignDeletedAndRollsBackBatch(t *testing.T) {
	h, cmd := directCommand(t)
	if _, err := h.svc.GenerateChat("foreign", "chat", cmd); err == nil {
		t.Fatal("foreign generation allowed")
	}
	if _, err := h.svc.ResolveChatGeneration("foreign", "chat", cmd.ClientRequestID); err == nil {
		t.Fatal("foreign resolution allowed")
	}
	h.tasks.failAdmit, h.tasks.failAdmitAt = Conflict("capacity"), 2
	if _, err := h.svc.GenerateChat(h.user, "chat", cmd); err == nil {
		t.Fatal("partial batch allowed")
	}
	var count int64
	if err := h.db.Model(&model.Task{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("partial batch persisted: %d %v", count, err)
	}
	if err := h.db.Model(&model.CreationConversation{}).Where("conversation_id = ?", "chat").Update("deleted", true).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := h.svc.GenerateChat(h.user, "chat", cmd); err == nil {
		t.Fatal("deleted generation allowed")
	}
}
