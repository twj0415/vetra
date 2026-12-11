package repository

import (
	"infinite-canvas/backend/internal/model"

	"gorm.io/gorm"
)

func (r *Repository) Inspirations(userID string) ([]model.Inspiration, error) {
	var items []model.Inspiration
	err := r.db.Where("user_id = ?", userID).Order("updated_at desc").Find(&items).Error
	return items, err
}

func (r *Repository) InspirationCount(userID string) (int64, error) {
	var count int64
	err := r.db.Model(&model.Inspiration{}).Where("user_id = ?", userID).Count(&count).Error
	return count, err
}

func (r *Repository) InspirationForUser(userID string, id string) (*model.Inspiration, error) {
	var item model.Inspiration
	if err := r.db.First(&item, "id = ? AND user_id = ?", id, userID).Error; err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *Repository) CreateInspiration(item *model.Inspiration) error {
	return r.db.Create(item).Error
}

func (r *Repository) UpdateInspiration(item *model.Inspiration) error {
	result := r.db.Model(&model.Inspiration{}).Where("id = ? AND user_id = ?", item.ID, item.UserID).Updates(map[string]any{
		"title": item.Title, "description": item.Description, "category": item.Category, "prompt": item.Prompt,
		"cover_json": item.CoverJSON, "references_json": item.ReferencesJSON, "creation_json": item.CreationJSON,
		"skill_ids_json": item.SkillIDsJSON, "updated_at": item.UpdatedAt,
	})
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}

func (r *Repository) DeleteInspiration(userID string, id string) error {
	result := r.db.Delete(&model.Inspiration{}, "id = ? AND user_id = ?", id, userID)
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected == 0 {
		return gorm.ErrRecordNotFound
	}
	return nil
}
