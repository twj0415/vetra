package app

import (
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
	localtask "infinite-canvas/backend/internal/task"
)

func TestSeedreamDeliveryRecoversAllOutputsWithoutResubmitting(t *testing.T) {
	svc, canvasID, revision := newAssistantTurnService(t)
	db := svc.repo.DB()
	task := model.Task{ID: "seedream-paid", UserID: "local", ProjectID: canvasID, Type: "canvas_image", Model: "channel::dola-seedream-5-0-pro-260628", Status: model.TaskStatusSucceeded,
		InputJSON: `{"metadata":{"nodeId":"root"}}`, CreatedAt: time.Now(), UpdatedAt: time.Now()}
	images := []map[string]any{}
	for i := 0; i < 3; i++ {
		id := fmt.Sprintf("seedream-resource-%d", i)
		if err := db.Create(&model.Resource{ID: id, UserID: "local", Kind: "image", MimeType: "image/png", Status: model.ResourceStatusReady, Width: 512, Height: 512, Size: 100}).Error; err != nil {
			t.Fatal(err)
		}
		images = append(images, map[string]any{"resourceId": id, "storageKey": "resource:" + id})
	}
	result, _ := json.Marshal(map[string]any{"images": images, "imageLayers": []any{map[string]any{"imageIndex": 1, "name": "Plant", "z_index": 1, "bounding_box": map[string]any{"absolute": []int{1, 2, 3, 4}}}}})
	task.ResultJSON = string(result)
	if err := db.Create(&task).Error; err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(map[string]any{"id": canvasID, "title": "Seedream", "revision": revision, "nodes": []any{map[string]any{"id": "root", "type": "image", "position": map[string]any{"x": 0, "y": 0}, "metadata": map[string]any{"taskId": task.ID, "content": "previous-last-output"}}}, "connections": []any{}})
	if _, err := svc.UpsertUserCanvasProject("local", raw); err != nil {
		t.Fatal(err)
	}
	if err := svc.DeliverSucceededTask(task); err != nil {
		t.Fatal(err)
	}
	read := func(s *Service) map[string]any {
		t.Helper()
		raw, err := s.UserCanvasProject("local", canvasID)
		if err != nil {
			t.Fatal(err)
		}
		var doc map[string]any
		if err := json.Unmarshal(raw, &doc); err != nil {
			t.Fatal(err)
		}
		return doc
	}
	doc := read(svc)
	nodes := doc["nodes"].([]any)
	if len(nodes) != 3 {
		t.Fatalf("got %d nodes, want all three outputs", len(nodes))
	}
	for i, rawNode := range nodes {
		node := rawNode.(map[string]any)
		meta := node["metadata"].(map[string]any)
		if node["id"] != localtask.SeedreamOutputNodeID(task, i) || meta["storageKey"] != fmt.Sprintf("resource:seedream-resource-%d", i) || meta["taskOutputIndex"] != float64(i) {
			t.Fatalf("output %d bound incorrectly: %#v", i, node)
		}
		if i == 1 && (node["title"] != "Plant" || meta["imageLayer"] == nil) {
			t.Fatal("layer metadata lost")
		}
	}
	// A new service has no in-memory effect registry. Recovery must rely on the
	// persisted identities and never need an upstream HTTP client.
	restarted := NewLocal(repository.New(db), svc.dataDir)
	if err := restarted.recoverCanvasTaskBindings(task); err != nil {
		t.Fatal(err)
	}
	if got := read(restarted); got["revision"] != doc["revision"] || len(got["nodes"].([]any)) != 3 {
		t.Fatal("restart duplicated or rewrote delivered outputs")
	}
	doc["nodes"] = []any{nodes[0], nodes[2]}
	deleted, _ := json.Marshal(doc)
	if _, err := restarted.UpsertUserCanvasProject("local", deleted); err != nil {
		t.Fatal(err)
	}
	if err := restarted.recoverCanvasTaskBindings(task); err != nil {
		t.Fatal(err)
	}
	if got := read(restarted); len(got["nodes"].([]any)) != 2 {
		t.Fatal("deleted output resurrected")
	}
	// Reusing the root for a single-output task must refresh both its content
	// and its layer metadata; the previous task's output markers are unrelated.
	nextTask := task
	nextTask.ID = "seedream-regenerated"
	nextResult, _ := json.Marshal(map[string]any{"images": []any{images[1]}, "imageLayers": []any{map[string]any{"imageIndex": 0, "name": "New base", "z_index": 0}}})
	nextTask.ResultJSON = string(nextResult)
	if err := db.Create(&nextTask).Error; err != nil {
		t.Fatal(err)
	}
	nextDoc := read(restarted)
	root := nextDoc["nodes"].([]any)[0].(map[string]any)
	root["metadata"].(map[string]any)["taskId"] = nextTask.ID
	nextRaw, _ := json.Marshal(nextDoc)
	if _, err := restarted.UpsertUserCanvasProject("local", nextRaw); err != nil {
		t.Fatal(err)
	}
	if err := restarted.DeliverSucceededTask(nextTask); err != nil {
		t.Fatal(err)
	}
	gotRoot := read(restarted)["nodes"].([]any)[0].(map[string]any)["metadata"].(map[string]any)
	if gotRoot["storageKey"] != "resource:seedream-resource-1" || gotRoot["imageLayer"].(map[string]any)["name"] != "New base" || gotRoot["generationOutputTaskId"] != nextTask.ID {
		t.Fatalf("single-output regeneration lost its result: %#v", gotRoot)
	}
}
