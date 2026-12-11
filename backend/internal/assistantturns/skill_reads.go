package assistantturns

import (
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/skills"

	"gorm.io/gorm"
)

func mergeSkillPins(selected, loaded []skills.Pin) ([]skills.Pin, error) {
	result := append([]skills.Pin{}, selected...)
	for _, pin := range loaded {
		if err := skills.ValidatePin(pin); err != nil {
			return nil, err
		}
		found := false
		for _, previous := range result {
			if previous.SkillID == pin.SkillID {
				if previous.Identity() != pin.Identity() {
					return nil, &Error{Reason: "skill_version_conflict", Message: "本轮已使用此技能的另一版本"}
				}
				found = true
			}
		}
		if !found {
			result = append(result, pin)
		}
	}
	if len(result) > 4 {
		return nil, &Error{Reason: "skill_selection_limit", Message: "一轮最多使用 4 个技能"}
	}
	return SortedSkillPins(result), nil
}

// Keep reads separate from the request's original pins so replay identity is stable.
func (s *Service) RecordSkillRead(userID, turnID string, pin skills.Pin) error {
	return s.store.DB().Transaction(func(tx *gorm.DB) error {
		var row model.AssistantTurn
		if err := tx.First(&row, "turn_id = ? AND user_id = ?", turnID, userID).Error; err != nil {
			return errNotFound()
		}
		rec, err := s.lockOpenTurn(tx, userID, turnID, row.CanvasID)
		if err != nil {
			return err
		}
		loaded, err := mergeSkillPins(rec.LoadedSkillPins, []skills.Pin{pin})
		if err != nil {
			return err
		}
		if _, err := mergeSkillPins(rec.SkillPins, loaded); err != nil {
			return err
		}
		rec.LoadedSkillPins = loaded
		return s.persist(tx, rec)
	})
}
