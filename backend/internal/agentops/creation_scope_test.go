package agentops_test

import (
	"encoding/json"
	"infinite-canvas/backend/internal/agentops"
	"infinite-canvas/backend/internal/assistantturns"
	"testing"
)

func TestCreationScopeCannotWriteCanvasOrApproveGeneration(t *testing.T) {
	scope := &agentops.AssistantScope{BusinessScope: assistantturns.BusinessScope{Kind: "creation", ID: "chat"}, PermissionMode: "full-access", AssetIDs: map[string]bool{"asset": true}, TaskIDs: map[string]bool{"task": true}}
	cases := []struct {
		id, params string
		allow      bool
	}{
		{"creation.draft.upsert", `{"conversationId":"chat"}`, false},
		{"creation.draft.upsert", `{"conversationId":"other"}`, false},
		{"asset.get", `{"assetId":"asset"}`, true},
		{"document.read", `{"assetId":"foreign"}`, false},
		{"task.get", `{"taskId":"task"}`, true},
		{"task.get", `{"taskId":"foreign"}`, false},
		{"canvas.nodes.create", `{"canvasId":"canvas"}`, false},
		{"canvas.generation.propose", `{"canvasId":"canvas"}`, false},
		{"media.inspect", `{"assetId":"asset","canvasId":""}`, true},
		{"media.inspect", `{"assetId":"asset","canvasId":"other"}`, false},
		{"media.overview", `{"conversationId":"chat","resourceId":"output","canvasId":""}`, true},
		{"media.inspect", `{"conversationId":"other","resourceId":"output","canvasId":""}`, false},
		{"media.inspect", `{"resourceId":"output","canvasId":""}`, false},
		{"media.inspect", `{"conversationId":"chat","canvasId":""}`, false},
		{"media.inspect", `{"conversationId":"chat","resourceId":"output","assetId":"asset","canvasId":""}`, false},
		{"media.inspect", `{"conversationId":"chat","resourceId":"output","nodeId":"node","canvasId":"canvas"}`, false},
	}
	for _, item := range cases {
		op := registeredScopeOp(t, item.id)
		if err := scope.Allows(op, json.RawMessage(item.params)); (err == nil) != item.allow {
			t.Fatalf("%s allowed=%v err=%v", item.id, item.allow, err)
		}
	}
	scope.PermissionMode = "read-only"
	op := registeredScopeOp(t, "creation.draft.upsert")
	if scope.Allows(op, json.RawMessage(`{"conversationId":"chat"}`)) == nil {
		t.Fatal("read-only scope wrote draft")
	}
}
