package app

import (
	"infinite-canvas/backend/internal/assistantturns"
	"infinite-canvas/backend/internal/model"
	"reflect"
	"testing"
)

func TestAssistantProjectRulesFreezeSavedProjectAndRespectOwnership(t *testing.T) {
	s, db, _, _ := creationTestService(t)
	project := model.Project{ID: "context-project", UserID: "user", Name: "context-project", Status: model.ProjectStatusActive, Revision: 2, AspectRatio: "9:16", StyleProfileJSON: `{"schemaVersion":1,"presetId":"film","title":"电影","prompt":"自然光","negativePrompt":"过曝","revision":3,"source":"user","assets":[{"id":"ref","title":"ref","provider":"local","kind":"reference","status":"draft","referenceResourceIds":["resource-1","resource-1"]},{"id":"disabled","title":"disabled","provider":"local","kind":"reference","status":"draft","enabled":false,"referenceResourceIds":["resource-2"]}]}`}
	canvas := model.CanvasProject{ID: "context-canvas", UserID: "user", ProjectID: project.ID, Title: "canvas", PayloadJSON: "{}"}
	for _, row := range []any{&project, &canvas} {
		if err := db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	scope := assistantturns.BusinessScope{Kind: "canvas", ID: canvas.ID}
	first, err := s.AssistantProjectRules("user", scope)
	if err != nil {
		t.Fatal(err)
	}
	if first.ProjectRevision != 2 || first.ProfileRevision != 3 || first.Prompt != "自然光" || first.AspectRatio != "9:16" || len(first.Hash) != 64 || !reflect.DeepEqual(first.ReferenceResourceIDs, []string{"resource-1"}) {
		t.Fatalf("unexpected rules: %+v", first)
	}
	if err := db.Model(&project).Updates(map[string]any{"revision": 3, "aspect_ratio": "16:9"}).Error; err != nil {
		t.Fatal(err)
	}
	second, err := s.AssistantProjectRules("user", scope)
	if err != nil || second.Hash == first.Hash || second.ProjectRevision != 3 || first.AspectRatio != "9:16" {
		t.Fatalf("rules were not frozen/refreshed: %+v %v", second, err)
	}
	if _, err := s.AssistantProjectRules("other", scope); err == nil {
		t.Fatal("foreign user read project rules")
	}
	if rules, err := s.AssistantProjectRules("user", assistantturns.BusinessScope{Kind: "creation", ID: "chat"}); err != nil || rules != nil {
		t.Fatal("creation inherited an implicit project")
	}
	if err := db.Model(&project).Update("status", model.ProjectStatusArchived).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := s.AssistantProjectRules("user", scope); err == nil {
		t.Fatal("archived project supplied active rules")
	}
}
