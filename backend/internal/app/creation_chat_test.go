package app

import (
	"encoding/json"
	"infinite-canvas/backend/internal/contextcontract"
	"infinite-canvas/backend/internal/creation"
	"infinite-canvas/backend/internal/model"
	"strings"
	"testing"
)

func TestCreationChatUsesExistingCustomTaskAdmission(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	if err := db.Create(&model.CreationConversation{UserID: "user", ConversationID: "chat", Revision: 1, RuntimeKind: "durable", Document: `{"id":"chat","messages":[]}`}).Error; err != nil {
		t.Fatal(err)
	}
	domain := s.creationChatDomain(s.repo)
	detail, err := domain.SaveChatDraft("user", "", "custom-operation", creation.ChatDraft{ConversationID: "chat", Kind: "image", Prompt: "海边散步", Model: "test-image", Count: 2})
	if err != nil {
		t.Fatal(err)
	}
	cmd := creation.ChatApproval{Revision: detail.Run.Revision, Count: 2, Request: creation.TaskRequest{Type: "canvas_image", Operation: "image", Model: "test-image", Prompt: "海边散步", Input: map[string]any{"mode": "image", "prompt": "海边散步", "config": map[string]any{"model": "test-image", "count": "1", "provider": "custom", "interfaceType": "openai-images", "baseUrl": "https://example.com/v1", "apiKey": "local-test-secret", "size": "1024x1024", "quality": "medium"}}}}
	quote, err := s.PrepareCreationChat("user", detail.Run.ID, cmd)
	if err != nil {
		t.Fatal(err)
	}
	var count int64
	if err := db.Model(&model.Task{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("prepare persisted tasks: %d %v", count, err)
	}
	cmd.SnapshotHash = quote["snapshotHash"].(string)
	first, err := s.ConfirmCreationChat("user", detail.Run.ID, cmd)
	if err != nil {
		t.Fatal(err)
	}
	again, err := s.ConfirmCreationChat("user", detail.Run.ID, cmd)
	if err != nil || len(first) != 2 || len(again) != 2 || first[0].ID != again[0].ID || first[1].ID != again[1].ID {
		t.Fatalf("confirmation replay: %v %v %v", first, again, err)
	}
	if err := db.Model(&model.Task{}).Count(&count).Error; err != nil || count != 2 {
		t.Fatalf("duplicate tasks: %d %v", count, err)
	}
	for _, task := range first {
		var stored model.Task
		if err := db.Where("id = ?", task.ID).First(&stored).Error; err != nil {
			t.Fatal(err)
		}
		var input map[string]any
		if err := json.Unmarshal([]byte(task.InputJSON), &input); err != nil {
			t.Fatal(err)
		}
		if strings.Contains(task.InputJSON, "local-test-secret") || strings.Contains(stored.InputJSON, "local-test-secret") {
			t.Fatal("raw task credential persisted")
		}
		if task.Type != "canvas_image" || task.CreationSubmissionID == nil {
			t.Fatal("existing task admission contract lost")
		}
	}
}

func TestCreationChatManagedModelRejectsChangedCapability(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	capability := mustEncodeModelCapabilityConfig(t, DefaultModelCapabilityConfigForModel(string(model.ChannelInterfaceOpenAIImage), "image-test"))
	cm := model.ChannelModel{ID: "chat-image", ChannelID: "channel", ModelKey: "image-test", Capability: "image", Protocol: model.ChannelInterfaceOpenAIImage, CapabilityConfigJSON: capability, Enabled: true}
	if err := db.Create(&cm).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.CreationConversation{UserID: "user", ConversationID: "managed-chat", Revision: 1, RuntimeKind: "durable", Document: `{"id":"managed-chat","messages":[]}`}).Error; err != nil {
		t.Fatal(err)
	}
	detail, err := s.creationChatDomain(s.repo).SaveChatDraft("user", "", "managed-op", creation.ChatDraft{ConversationID: "managed-chat", Kind: "image", Prompt: "海边", Model: "channel::image-test", Count: 1})
	if err != nil {
		t.Fatal(err)
	}
	cmd := creation.ChatApproval{Revision: detail.Run.Revision, Count: 1, Request: creation.TaskRequest{Type: "canvas_image", Operation: "image", Model: "channel::image-test", Prompt: "海边", Input: map[string]any{"mode": "image", "prompt": "海边", "config": map[string]any{"channelId": "channel", "model": "image-test", "count": "1", "size": "1024x1024", "quality": "medium"}}}}
	quote, err := s.PrepareCreationChat("user", detail.Run.ID, cmd)
	if err != nil {
		t.Fatal(err)
	}
	cmd.SnapshotHash = quote["snapshotHash"].(string)
	if err := db.Model(&cm).Update("capability_version", 2).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.ConfirmCreationChat("user", detail.Run.ID, cmd); err == nil {
		t.Fatal("changed managed capability admitted")
	}
	var count int64
	if err := db.Model(&model.Task{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("unexpected task admission: %d %v", count, err)
	}
}

func TestCreationChatDirectGenerationWithTextImageReference(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	if err := db.Create(&model.CreationConversation{UserID: "user", ConversationID: "reference-chat", Revision: 1, RuntimeKind: "durable", Document: `{"id":"reference-chat","messages":[]}`}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.Resource{ID: "text-image", UserID: "user", Kind: "image", Status: model.ResourceStatusReady, MimeType: "image/png", Size: 1234, Width: 1024, Height: 1024}).Error; err != nil {
		t.Fatal(err)
	}
	cmd := creation.ChatGeneration{ClientRequestID: "reference-request", Draft: creation.ChatDraft{ConversationID: "reference-chat", Kind: "image", Prompt: "参考图片画一只猫", Model: "test-image", Count: 1, Options: map[string]string{"size": "1824x1024", "quality": "medium"}, References: []string{"text-image"}}, Request: creation.TaskRequest{Type: "canvas_image", Operation: "image", Model: "test-image", Prompt: "参考图片画一只猫", Input: map[string]any{"mode": "image", "prompt": "参考图片画一只猫", "config": map[string]any{"model": "test-image", "count": "1", "provider": "custom", "interfaceType": "openai-images", "baseUrl": "https://example.com/v1", "apiKey": "test-only-secret", "size": "1824x1024", "quality": "medium"}, "referenceImages": []any{map[string]any{"id": "text-image", "name": "reference.png", "type": "image/png", "storageKey": "resource:text-image", "dataUrl": "", "url": "", "bytes": float64(1234)}}}}}
	if _, err := s.GenerateCreationChat("user", "reference-chat", cmd); err == nil {
		t.Fatal("generation without frozen preparation was admitted")
	}
	result := contextcontract.Result{SchemaVersion: 1, Status: "ready", RawPrompt: cmd.Draft.Prompt, Prompt: cmd.Draft.Prompt, HistoryRevision: "reference-history", Operation: "reference", References: []contextcontract.Reference{{ResourceID: "text-image", Role: "style"}}}
	frozen := contextcontract.Envelope{Input: contextcontract.Input{Kind: cmd.Draft.Kind, RawPrompt: cmd.Draft.Prompt, Preferences: contextcontract.Preferences{RequestID: cmd.ClientRequestID, Model: cmd.Draft.Model, Count: cmd.Draft.Count, Options: cmd.Draft.Options}}, Result: &result}
	if err := frozen.ValidateResult(result); err != nil {
		t.Fatal(err)
	}
	raw, err := json.Marshal(frozen)
	if err != nil {
		t.Fatal(err)
	}
	cmd.OriginTurnID = "reference-prepared"
	if err := db.Create(&model.AssistantTurn{TurnID: cmd.OriginTurnID, UserID: "user", ScopeKind: "creation", ScopeID: "reference-chat", State: "settled", ContextJSON: string(raw)}).Error; err != nil {
		t.Fatal(err)
	}
	cmd.Draft.Intent = &creation.ChatGenerationIntent{Operation: result.Operation, References: []creation.ChatGenerationReference{{ResourceID: "text-image", Role: "style"}}}
	cmd.Draft.Prompt = contextcontract.ExecutionPrompt(result, map[string]string{"text-image": "image"})
	cmd.Request.Prompt = cmd.Draft.Prompt
	cmd.Request.Input["prompt"] = cmd.Draft.Prompt
	cmd.Request.Input["metadata"] = map[string]any{"generationIntent": cmd.Draft.Intent}
	detail, err := s.GenerateCreationChat("user", "reference-chat", cmd)
	if err != nil {
		t.Fatal(err)
	}
	if len(detail.Submissions) != 1 || detail.Submissions[0].TaskID == nil {
		t.Fatal("reference generation missing task")
	}
	var task model.Task
	if err := db.First(&task, "id = ?", *detail.Submissions[0].TaskID).Error; err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(task.InputJSON, "resource:text-image") || strings.Contains(task.InputJSON, "test-only-secret") {
		t.Fatal("reference identity or credential protection lost")
	}
	if task.RequestID != cmd.ClientRequestID {
		t.Fatal("generation receipt cannot be correlated with task logs")
	}
}
