package repository

import (
	"strings"
	"time"

	"infinite-canvas/backend/internal/model"

	"gorm.io/gorm/clause"
)

type SkillListFilter struct {
	UserID string
	Search string
	Tag    string
	Limit  int
	Offset int
}

func (r *Repository) Skills(filter SkillListFilter) ([]model.Skill, int64, error) {
	query := r.db.Model(&model.Skill{}).Where("skills.status = ?", 1)
	query = query.Where("skills.owner_id = ? OR skills.source_type = ? OR skills.managed_by = ?", filter.UserID, "builtin", "plugin")
	if filter.Search != "" {
		pattern := "%" + strings.ToLower(filter.Search) + "%"
		query = query.Where("lower(skills.name) LIKE ? OR lower(skills.description) LIKE ?", pattern, pattern)
	}
	if filter.Tag != "" {
		query = query.Where("skills.tag = ?", filter.Tag)
	}
	var total int64
	if err := query.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var skills []model.Skill
	err := query.Select("skills.*").Order("skills.updated_at desc, skills.id asc").Limit(filter.Limit).Offset(filter.Offset).Find(&skills).Error
	return skills, total, err
}

func (r *Repository) Skill(id string) (*model.Skill, error) {
	var skill model.Skill
	if err := r.db.First(&skill, "id = ? AND status = ?", id, 1).Error; err != nil {
		return nil, err
	}
	return &skill, nil
}

func (r *Repository) EnabledSkillIDs(userID string) ([]string, error) {
	ids := []string{}
	err := r.db.Model(&model.UserSkillPreference{}).
		Joins("JOIN skills ON skills.id = user_skill_preferences.skill_id").
		Where("user_skill_preferences.user_id = ? AND user_skill_preferences.enabled = ?", userID, true).
		Where("skills.status = ? AND (skills.owner_id = ? OR skills.source_type = ? OR skills.managed_by = ?)", 1, userID, "builtin", "plugin").
		Order("user_skill_preferences.skill_id").Pluck("user_skill_preferences.skill_id", &ids).Error
	return ids, err
}

func (r *Repository) SetSkillEnabled(userID, skillID string, enabled bool) error {
	return r.db.Clauses(clause.OnConflict{
		Columns:   []clause.Column{{Name: "user_id"}, {Name: "skill_id"}},
		DoUpdates: clause.AssignmentColumns([]string{"enabled", "updated_at"}),
	}).Create(&model.UserSkillPreference{UserID: userID, SkillID: skillID, Enabled: enabled, UpdatedAt: time.Now().UTC()}).Error
}
func (r *Repository) SetSkillDisabled(userID, skillID string, disabled bool) error {
	return r.db.Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "user_id"}, {Name: "skill_id"}}, DoUpdates: clause.AssignmentColumns([]string{"disabled", "updated_at"})}).Create(&model.UserSkillPreference{UserID: userID, SkillID: skillID, Disabled: disabled, UpdatedAt: time.Now().UTC()}).Error
}

func (r *Repository) ImportSkillFavorites(userID string, ids []string) error {
	if len(ids) == 0 {
		return nil
	}
	rows := make([]model.UserSkillPreference, 0, len(ids))
	for _, id := range ids {
		rows = append(rows, model.UserSkillPreference{UserID: userID, SkillID: id, Enabled: true, UpdatedAt: time.Now().UTC()})
	}
	return r.db.Clauses(clause.OnConflict{DoNothing: true}).CreateInBatches(rows, 100).Error
}
