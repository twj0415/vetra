package skills

import (
	"infinite-canvas/backend/internal/model"
	"testing"
)

func TestLocalLibraryStartsEmptyAndImmediatelyExposesOwnedSkills(t *testing.T) {
	s, db := agentSkillFixture(t)
	empty, err := s.Skills("owner", SkillListRequest{})
	if err != nil || empty.TotalCount != 0 || len(empty.Skills) != 0 {
		t.Fatalf("fresh library=%+v err=%v", empty, err)
	}
	created, err := s.CreateSkill("owner", SkillMutationRequest{SkillName: "Local director", Description: "Local workflow", Instruction: "# Local director\n\nKeep continuity.", Tag: "drama"})
	if err != nil {
		t.Fatal(err)
	}
	own, err := s.AvailableSkills("owner")
	if err != nil {
		t.Fatal(err)
	}
	foreign, err := s.AvailableSkills("foreign")
	if err != nil {
		t.Fatal(err)
	}
	if len(own) != 1 || len(foreign) != 0 {
		t.Fatalf("owner=%d foreign=%d", len(own), len(foreign))
	}
	catalog, err := s.AgentCatalog("owner")
	if err != nil || len(catalog) != 0 {
		t.Fatalf("catalog=%d local=%d err=%v", len(catalog), len(own), err)
	}
	if !own[0].IsOwner {
		t.Fatal("created skill is not owned by its workspace")
	}
	pin := Pin{SkillID: created.SkillID, VersionID: created.VersionID, ContentHash: created.ContentHash}
	if _, err := s.AgentVersion("owner", pin); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SkillDetail("foreign", created.SkillID); err == nil {
		t.Fatal("foreign detail accepted")
	}
	if _, err := s.SkillPackageFiles("foreign", created.SkillID); err == nil {
		t.Fatal("foreign files accepted")
	}
	result, err := s.Skills("owner", SkillListRequest{Search: "Local director", Tag: "drama", PageSize: 1})
	if err != nil || result.TotalCount != 1 || len(result.Skills) != 1 || result.Skills[0].SkillID != created.SkillID {
		t.Fatalf("search=%+v err=%v", result, err)
	}
	for _, user := range []string{"", " "} {
		if _, err := s.AvailableSkills(user); err == nil {
			t.Fatal("empty workspace accepted")
		}
		if _, err := s.Skills(user, SkillListRequest{}); err == nil {
			t.Fatal("empty workspace list accepted")
		}
	}
	if db.Migrator().HasTable("user_skill_states") {
		t.Fatal("local library recreated relationship table")
	}
	var count int64
	if err := db.Model(&model.Skill{}).Count(&count).Error; err != nil || count != int64(len(own)) {
		t.Fatalf("rows=%d err=%v", count, err)
	}
}
