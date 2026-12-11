package plugins

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"errors"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/plugincontext"
	"infinite-canvas/backend/internal/skills"
	"testing"
)

func professionalPackage(t *testing.T, id, version, dependency string) []byte {
	t.Helper()
	contributions := map[string]any{"professional": []any{map[string]any{"id": id + "-design", "name": "Design", "features": []string{"visual"}, "instructions": "Use the confirmed brief."}}, "skills": []any{map[string]any{"id": "layout", "path": "skills/layout"}}}
	if dependency != "" {
		contributions["dependencies"] = []any{map[string]any{"id": dependency, "version": "1.0.0"}}
	}
	manifest, err := json.Marshal(map[string]any{"apiVersion": "vetra.plugin/v3", "id": id, "version": version, "name": id, "author": "Test", "documentation": "# Design", "contributes": contributions})
	if err != nil {
		t.Fatal(err)
	}
	var buffer bytes.Buffer
	writer := zip.NewWriter(&buffer)
	for path, data := range map[string][]byte{"manifest.json": manifest, "skills/layout/SKILL.md": []byte("---\nname: Layout\ndescription: Layout review\nversion: " + version + "\n---\n# Layout \nConfirm the brief. \nVersion " + version)} {
		entry, err := writer.Create(path)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := entry.Write(data); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	return buffer.Bytes()
}

func TestProfessionalPluginLifecycleKeepsFixedSkillVersions(t *testing.T) {
	dataDir, store, repo := newSQLitePluginEnv(t)
	if err := repo.DB().AutoMigrate(&model.Skill{}, &model.SkillVersion{}, &model.SkillFile{}, &model.UserSkillPreference{}, &model.AssistantTurn{}); err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := repo.DB().DB()
	sqlDB.SetMaxOpenConns(1)
	runtime, err := NewRuntimeWithStore(dataDir, store)
	if err != nil {
		t.Fatal(err)
	}
	service := New(runtime, store)
	v1 := professionalPackage(t, "test-design", "1.0.0", "")
	if _, err := service.InstallUploaded("owner", v1, "design.vetra-plugin"); err != nil {
		t.Fatal(err)
	}
	var original model.Skill
	if err := repo.DB().First(&original, "plugin_id = ?", "test-design").Error; err != nil {
		t.Fatal(err)
	}
	pin := skills.Pin{SkillID: original.ID, VersionID: original.CurrentVersionID, ContentHash: original.ContentHash}
	library := skills.New(repo, dataDir)
	if _, err := library.AgentVersion("owner", pin); err != nil {
		t.Fatal(err)
	}
	copy, err := library.CopySkill("owner", original.ID)
	if err != nil {
		t.Fatal(err)
	}
	if copy.ManagedBy != "user" || !copy.IsOwner {
		t.Fatalf("copy is not user owned: %+v", copy)
	}
	if err := library.SetSkillFavorite("owner", original.ID, true); err != nil {
		t.Fatal(err)
	}
	if err := library.SetDisabled("owner", original.ID, true); err != nil {
		t.Fatal(err)
	}
	favorites, err := library.SkillFavorites("owner")
	if err != nil || len(favorites) != 1 {
		t.Fatalf("disable altered favorites: %v %v", favorites, err)
	}
	if _, err := library.ValidateAgentSkills("owner", []skills.Pin{pin}); err == nil {
		t.Fatal("disabled skill admitted")
	}
	if err := library.SetDisabled("owner", original.ID, false); err != nil {
		t.Fatal(err)
	}
	v2 := professionalPackage(t, "test-design", "2.0.0", "")
	runtime.failNextCommit(errors.New("injected professional upgrade failure"))
	if _, err := service.InstallUploaded("owner", v2, "design.vetra-plugin"); err == nil {
		t.Fatal("failed commit reported success")
	}
	var current model.Skill
	if err := repo.DB().First(&current, "id = ?", original.ID).Error; err != nil || current.CurrentVersionID != pin.VersionID {
		t.Fatalf("failed upgrade changed skill: %+v %v", current, err)
	}
	if _, err := service.InstallUploaded("owner", v2, "design.vetra-plugin"); err != nil {
		t.Fatal(err)
	}
	if err := repo.DB().First(&current, "id = ?", original.ID).Error; err != nil || current.CurrentVersionID == pin.VersionID {
		t.Fatalf("upgrade lost version: %+v %v", current, err)
	}
	pins, _ := json.Marshal([]skills.Pin{pin})
	if err := repo.DB().Create(&model.AssistantTurn{TurnID: "archived-professional", UserID: "owner", State: "settled", LoadedSkillPinsJSON: string(pins)}).Error; err != nil {
		t.Fatal(err)
	}
	if _, err := service.SetEnabled("test-design", false); err != nil {
		t.Fatal(err)
	}
	state, err := plugincontext.Current(repo, "owner")
	if err != nil || len(state.Professionals) != 0 {
		t.Fatalf("disabled professional projected: %+v %v", state, err)
	}
	if _, err := library.AgentVersion("owner", pin); err != nil {
		t.Fatalf("historical version disappeared: %v", err)
	}
	if _, err := service.SetEnabled("test-design", true); err != nil {
		t.Fatal(err)
	}
	if err := service.UninstallUploaded("test-design"); err != nil {
		t.Fatal(err)
	}
	runtime, err = NewRuntimeWithStore(dataDir, store)
	if err != nil {
		t.Fatal(err)
	}
	if _, found := ByID(runtime.List(), "test-design"); found {
		t.Fatal("uninstalled plugin returned after restart")
	}
	if _, err := library.AgentVersion("owner", pin); err != nil {
		t.Fatal(err)
	}
	if _, err := library.SkillDetail("owner", copy.SkillID); err != nil {
		t.Fatalf("user copy removed: %v", err)
	}
	assertBlobExists(t, runtime, v1, true)
	assertBlobExists(t, runtime, v2, true)
}

func TestProfessionalPluginDependencyProtectsUpgrade(t *testing.T) {
	dataDir, store, repo := newSQLitePluginEnv(t)
	if err := repo.DB().AutoMigrate(&model.Skill{}, &model.SkillVersion{}, &model.SkillFile{}, &model.UserSkillPreference{}); err != nil {
		t.Fatal(err)
	}
	runtime, err := NewRuntimeWithStore(dataDir, store)
	if err != nil {
		t.Fatal(err)
	}
	service := New(runtime, store)
	child := professionalPackage(t, "design-child", "1.0.0", "design-base")
	if _, err := service.InstallUploaded("owner", child, "child.vetra-plugin"); err == nil {
		t.Fatal("missing dependency admitted")
	}
	if _, err := service.InstallUploaded("owner", professionalPackage(t, "design-base", "1.0.0", ""), "base.vetra-plugin"); err != nil {
		t.Fatal(err)
	}
	if _, err := service.InstallUploaded("owner", child, "child.vetra-plugin"); err != nil {
		t.Fatal(err)
	}
	if _, err := service.InstallUploaded("owner", professionalPackage(t, "design-base", "2.0.0", ""), "base.vetra-plugin"); err == nil {
		t.Fatal("dependency version protection bypassed")
	}
	if err := service.UninstallUploaded("design-base"); err == nil {
		t.Fatal("required plugin removed")
	}
}
