package skills

import (
	"reflect"
	"testing"

	"infinite-canvas/backend/internal/model"
)

func TestSkillFavoritesControlCatalogWithoutRestrictingExplicitPins(t *testing.T) {
	s, db := agentSkillFixture(t)
	pin := installAgentSkill(t, s, map[string]string{"SKILL.md": "---\nname: 测试技能\ndescription: 常用测试\n---\n正文"})
	if catalog, err := s.AgentCatalog("owner"); err != nil || len(catalog) != 0 {
		t.Fatalf("new installation advertised: %+v %v", catalog, err)
	}
	if _, err := s.ValidateAgentSkills("owner", []Pin{pin}); err != nil {
		t.Fatal(err)
	}
	if err := s.SetSkillFavorite("foreign", pin.SkillID, true); err == nil {
		t.Fatal("foreign favorite accepted")
	}
	if err := s.SetSkillFavorite("owner", pin.SkillID, true); err != nil {
		t.Fatal(err)
	}
	if catalog, err := s.AgentCatalog("owner"); err != nil || len(catalog) != 1 || catalog[0].Pin.Identity() != pin {
		t.Fatalf("common skill missing: %+v %v", catalog, err)
	}
	if err := s.SetSkillFavorite("owner", pin.SkillID, false); err != nil {
		t.Fatal(err)
	}
	ids, err := s.ImportSkillFavorites("owner", []string{pin.SkillID, pin.SkillID, "missing"})
	if err != nil || len(ids) != 0 {
		t.Fatalf("import overwrote explicit removal: %v %v", ids, err)
	}
	if _, err := s.SkillDetail("owner", pin.SkillID); err != nil {
		t.Fatal("removing common must retain library entry", err)
	}
	if err := s.DeleteSkill("owner", pin.SkillID); err != nil {
		t.Fatal(err)
	}
	var count int64
	if err := db.Model(&model.UserSkillPreference{}).Where("skill_id = ?", pin.SkillID).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("deleted preference remains: %d %v", count, err)
	}
}

func TestSkillFavoritesImportAndBuiltinPreferencesAreUserScoped(t *testing.T) {
	s, db := agentSkillFixture(t)
	pin := installAgentSkill(t, s, map[string]string{"SKILL.md": "---\nname: 共享技能\ndescription: 独立常用\n---\n正文"})
	if err := db.Model(&model.Skill{}).Where("id = ?", pin.SkillID).Update("source_type", "builtin").Error; err != nil {
		t.Fatal(err)
	}
	ids, err := s.ImportSkillFavorites("owner", []string{pin.SkillID, pin.SkillID, "missing"})
	if err != nil || !reflect.DeepEqual(ids, []string{pin.SkillID}) {
		t.Fatalf("import=%v %v", ids, err)
	}
	if other, err := s.SkillFavorites("other"); err != nil || len(other) != 0 {
		t.Fatalf("shared preference leak: %v %v", other, err)
	}
	if err := s.SetSkillFavorite("other", pin.SkillID, true); err != nil {
		t.Fatal(err)
	}
	if err := s.SetSkillFavorite("owner", pin.SkillID, false); err != nil {
		t.Fatal(err)
	}
	if other, err := s.SkillFavorites("other"); err != nil || len(other) != 1 {
		t.Fatalf("other preference changed: %v %v", other, err)
	}
	if _, err := s.SkillFavorites(""); err == nil {
		t.Fatal("anonymous favorites accepted")
	}
}
