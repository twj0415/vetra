package skills

import (
	"strings"

	"infinite-canvas/backend/internal/kernel"
)

func (s *Service) SkillFavorites(userID string) ([]string, error) {
	if strings.TrimSpace(userID) == "" {
		return nil, kernel.Forbidden("无法读取当前用户常用技能")
	}
	return s.repo.EnabledSkillIDs(userID)
}

func (s *Service) SetSkillFavorite(userID, id string, enabled bool) error {
	skill, err := s.visibleSkill(userID, id)
	if err != nil {
		return err
	}
	return s.repo.SetSkillEnabled(userID, skill.ID, enabled)
}

func (s *Service) ImportSkillFavorites(userID string, ids []string) ([]string, error) {
	if len(ids) > 2000 {
		return nil, kernel.BadAuthRequest("迁入常用技能数量过多")
	}
	available, err := s.AvailableSkills(userID)
	if err != nil {
		return nil, err
	}
	visible := make(map[string]bool, len(available))
	for _, item := range available {
		visible[item.SkillID] = true
	}
	selected := []string{}
	for _, id := range ids {
		if visible[id] {
			selected = append(selected, id)
			delete(visible, id)
		}
	}
	if err := s.repo.ImportSkillFavorites(userID, selected); err != nil {
		return nil, err
	}
	return s.SkillFavorites(userID)
}
