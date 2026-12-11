package canvas

import (
	"encoding/json"
	"infinite-canvas/backend/internal/model"
	"testing"
)

func TestCompletedTaskKeepsOriginalTarget(t *testing.T) {
	service := newCanvasHistoryTestService(t)
	raw := json.RawMessage(`{"id":"completion-canvas","title":"Original","revision":0,"nodes":[{"id":"video","type":"video","title":"Original shot","metadata":{"workflowKind":"shot","taskId":"finished-task","status":"loading"}}],"connections":[]}`)
	if _, err := service.UpsertUserCanvasProject("owner", raw); err != nil {
		t.Fatal(err)
	}
	task := model.Task{ID: "finished-task", UserID: "owner", ProjectID: "completion-canvas", Type: "canvas_video", Status: model.TaskStatusSucceeded, InputJSON: `{"metadata":{"source":"canvas","nodeId":"video"}}`}
	if err := service.repo.DB().Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	patch := TaskOutputBind{CanvasID: task.ProjectID, NodeID: "video", TaskID: task.ID, MediaType: "video", EffectKey: "attach-node:finished-task:video:0", Content: "generated-result"}
	result, err := service.BindTaskOutputToExistingNode("owner", patch)
	if err != nil {
		t.Fatalf("previously admitted task failed to complete: %v", err)
	}
	if result.Revision != 2 || result.Node["title"] != "Original shot" {
		t.Fatalf("completion changed unrelated fields: %+v", result)
	}
	replay, err := service.BindTaskOutputToExistingNode("owner", patch)
	if err != nil || replay.Revision != result.Revision {
		t.Fatalf("completion replay wrote twice: %+v %v", replay, err)
	}
	document, err := service.loadCanvasDoc("owner", task.ProjectID)
	if err != nil {
		t.Fatal(err)
	}
	node := findCanvasNode(document, patch.NodeID)
	meta := nodeMetadata(node)
	meta["content"] = "unapproved change"
	node["metadata"] = meta
	if _, err := service.saveCanvasDocWithRevision("owner", task.ProjectID, document, result.Revision); err != nil {
		t.Fatal(err)
	}
	patch.TaskID = "foreign-task"
	if _, err := service.BindTaskOutputToExistingNode("owner", patch); err == nil {
		t.Fatal("unrelated task overwrote target")
	}
}
