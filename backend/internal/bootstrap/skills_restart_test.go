package bootstrap

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"infinite-canvas/backend/internal/app"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
	"infinite-canvas/backend/internal/skills"
)

func TestRuntimeRestartPreservesSkillsWithoutReinitializing(t *testing.T) {
	cfg := Config{DataDir: t.TempDir(), AutoMigrate: true}
	open := func() *Runtime {
		t.Helper()
		r, err := Open(context.Background(), cfg)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() {
			if err := r.Close(context.Background()); err != nil {
				t.Error(err)
			}
		})
		return r
	}
	r := open()
	owner, err := r.service.LocalWorkspaceOwner()
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		var count int64
		if err := r.db.Model(&model.Skill{}).Count(&count).Error; err != nil || count != 0 {
			t.Fatalf("fresh library count=%d err=%v", count, err)
		}
		if err := r.Close(context.Background()); err != nil {
			t.Fatal(err)
		}
		r = open()
	}
	create := func(name string) *app.SkillItem {
		t.Helper()
		item, err := r.service.CreateSkill(owner.ID, app.SkillMutationRequest{
			SkillName: name, Description: "Preserved workflow", Instruction: "# " + name + "\n\nOriginal instructions.", Tag: "others",
		})
		if err != nil {
			t.Fatal(err)
		}
		return item
	}
	builtin := create("Existing builtin")
	personal := create("Personal skill")
	removed := create("Removed skill")
	if err := r.service.DeleteSkill(owner.ID, removed.SkillID); err != nil {
		t.Fatal(err)
	}
	if err := r.db.Model(&model.Skill{}).Where("id = ?", builtin.SkillID).
		Updates(map[string]any{"source_type": "builtin", "instruction": "# Existing builtin\n\nDo not refresh this package on startup."}).Error; err != nil {
		t.Fatal(err)
	}
	if err := r.service.SetSkillFavorite(owner.ID, personal.SkillID, true); err != nil {
		t.Fatal(err)
	}
	if err := r.service.SetSkillDisabled(owner.ID, personal.SkillID, true); err != nil {
		t.Fatal(err)
	}
	if err := r.db.Create(&model.Skill{
		ID: "unpackaged-skill", OwnerID: owner.ID, Name: "Unpackaged skill", SourceType: "markdown", Status: 1,
		Instruction: "# Unpackaged skill\n\nDo not create versions on startup.",
	}).Error; err != nil {
		t.Fatal(err)
	}
	history := model.AssistantTurn{
		TurnID: "skill-restart-history", UserID: owner.ID,
		SkillPinsJSON: `[{"skillId":"` + removed.SkillID + `","versionId":"` + removed.VersionID + `","contentHash":"` + removed.ContentHash + `"}]`,
	}
	if err := r.db.Create(&history).Error; err != nil {
		t.Fatal(err)
	}
	type skillState struct {
		Skills      []model.Skill
		Versions    []model.SkillVersion
		Files       []model.SkillFile
		Preferences []model.UserSkillPreference
		History     model.AssistantTurn
	}
	snapshot := func() skillState {
		t.Helper()
		var state skillState
		for _, target := range []struct {
			value any
			order string
		}{
			{&state.Skills, "id"}, {&state.Versions, "id"}, {&state.Files, "id"}, {&state.Preferences, "user_id, skill_id"},
		} {
			if err := r.db.Order(target.order).Find(target.value).Error; err != nil {
				t.Fatal(err)
			}
		}
		if err := r.db.First(&state.History, "turn_id = ?", history.TurnID).Error; err != nil {
			t.Fatal(err)
		}
		return state
	}
	want := snapshot()
	archives := make(map[string][]byte, len(want.Versions))
	for _, version := range want.Versions {
		packagePath := filepath.Join(cfg.DataDir, "skill-packages", filepath.FromSlash(version.PackageKey))
		data, err := os.ReadFile(packagePath)
		if err != nil {
			t.Fatal(err)
		}
		archives[packagePath] = data
	}
	for range 2 {
		if err := r.Close(context.Background()); err != nil {
			t.Fatal(err)
		}
		r = open()
		if got := snapshot(); !reflect.DeepEqual(got, want) {
			t.Fatalf("restart changed skill records: got=%+v want=%+v", got, want)
		}
		for packagePath, wantData := range archives {
			got, err := os.ReadFile(packagePath)
			if err != nil || !bytes.Equal(got, wantData) {
				t.Fatalf("restart changed package %s: %v", packagePath, err)
			}
		}
		available, err := r.service.AvailableSkills(owner.ID)
		if err != nil || len(available) != 3 {
			t.Fatalf("available skills=%+v err=%v", available, err)
		}
		for _, item := range available {
			if item.SkillID == removed.SkillID {
				t.Fatal("restart restored a deleted skill")
			}
		}
		domain := skills.New(repository.New(r.db), cfg.DataDir)
		if _, err := domain.AgentVersion(owner.ID, skills.Pin{
			SkillID: personal.SkillID, VersionID: personal.VersionID, ContentHash: personal.ContentHash,
		}); err != nil {
			t.Fatalf("personal skill became unreadable: %v", err)
		}
	}
}
