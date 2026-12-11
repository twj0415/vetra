package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"image"
	"image/png"
	"testing"
	"time"

	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/operations"
)

func TestCreationImageHistoryRetainsConversationAuthorizationAcrossTurns(t *testing.T) {
	svc, db, _, _ := creationTestService(t)
	const conversationID = "image-history-chat"
	const session = "durable:44444444-4444-4444-4444-444444444444"
	const origin = "dddddddddddddddd"
	const current = "eeeeeeeeeeeeeeee"
	if err := db.Create(&model.CreationConversation{UserID: "user", ConversationID: conversationID, RuntimeKind: "durable", RuntimeSessionID: session, Document: "{}"}).Error; err != nil {
		t.Fatal(err)
	}
	var input bytes.Buffer
	if err := png.Encode(&input, image.NewRGBA(image.Rect(0, 0, 80, 40))); err != nil {
		t.Fatal(err)
	}
	resource, err := svc.UploadResourceFile("user", "generated.png", int64(input.Len()), "image", 80, 40, 0, bytes.NewReader(input.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	taskID, submissionID := "history-image-task", "history-image-submission"
	run := model.CreationRun{ID: "history-image-run", UserID: "user", ClientKey: "history-image", ConversationID: conversationID}
	submission := model.CreationSubmission{ID: submissionID, UserID: "user", RunID: run.ID, ItemKey: "image", TaskID: &taskID}
	task := model.Task{ID: taskID, UserID: "user", Type: "canvas_image", Status: model.TaskStatusSucceeded, CreationSubmissionID: &submissionID, ResultJSON: fmt.Sprintf(`{"images":[{"storageKey":"resource:%s","url":"/api/resources/%s/file"}]}`, resource.ID, resource.ID)}
	for _, row := range []any{&run, &submission, &task} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	hash := sha256.Sum256(input.Bytes())
	source := operations.MediaSource{ConversationID: conversationID, ResourceID: resource.ID, Version: hex.EncodeToString(hash[:])}
	turnInput := AssistantTurnInput{BusinessScope: assistantturns.BusinessScope{Kind: "creation", ID: conversationID}}
	for _, turnID := range []string{origin, current} {
		if _, err := svc.BeginAssistantTurn("user", "", turnID, turnInput); err != nil {
			t.Fatal(err)
		}
		if err := svc.BindAssistantDurableSession("user", turnID, session, false); err != nil {
			t.Fatal(err)
		}
		if err := svc.RegisterAssistantNativeSource(context.Background(), "user", turnID, origin, session, source); err != nil {
			t.Fatalf("turn %s could not authorize generated image: %v", turnID, err)
		}
		if _, err := svc.RevalidateAssistantNativeSource(context.Background(), "user", turnID, origin, session, source); err != nil {
			t.Fatalf("turn %s could not reread generated image: %v", turnID, err)
		}
		if turnID == origin {
			if err := svc.FinalizeAssistantTurn(turnID); err != nil {
				t.Fatal(err)
			}
		}
	}
	for _, invalid := range []operations.MediaSource{
		{ConversationID: "foreign-chat", ResourceID: resource.ID, Version: source.Version},
		{ConversationID: conversationID, ResourceID: "foreign-resource", Version: source.Version},
		{ConversationID: conversationID, ResourceID: resource.ID, Version: "changed"},
	} {
		if err := svc.RegisterAssistantNativeSource(context.Background(), "user", current, origin, session, invalid); err == nil {
			t.Fatalf("unauthorized source accepted: %+v", invalid)
		}
	}
	if _, err := svc.RevalidateAssistantNativeSource(context.Background(), "other", current, origin, session, source); err == nil {
		t.Fatal("foreign owner read image history")
	}
	if err := db.Model(&model.CreationSubmission{}).Where("id = ?", submissionID).Update("revoked_at", time.Now()).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := svc.RevalidateAssistantNativeSource(context.Background(), "user", current, origin, session, source); operations.AsError(err).Reason != "media_not_referenced" {
		t.Fatalf("revoked image remained authorized: %v", err)
	}
}
