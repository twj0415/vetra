package skills

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/protocol"
	"infinite-canvas/backend/internal/repository"
	"strings"
)

type ManagedPackage struct {
	Manifest protocol.Manifest
	Files    map[string][]byte
}

func skillMaintainer(skill model.Skill) string {
	if skill.ManagedBy != "" {
		return skill.ManagedBy
	}
	if skill.SourceType == "builtin" {
		return "system"
	}
	return "user"
}

// Called by the plugin registry transaction. Immutable archives can survive a rollback,
// but become discoverable only when the registry and indexes commit together.
func (s *Service) SyncManagedPackages(packages []ManagedPackage) error {
	if err := s.repo.DB().Model(&model.Skill{}).Where("managed_by = ?", "plugin").Update("status", 0).Error; err != nil {
		return err
	}
	for _, pkg := range packages {
		for _, decl := range pkg.Manifest.Contributes.Skills {
			sum := sha256.Sum256([]byte(pkg.Manifest.Metadata.ID + "/" + decl.ID))
			id := "plugin_" + hex.EncodeToString(sum[:])[:40]
			files := map[string][]byte{}
			for p, data := range pkg.Files {
				if strings.HasPrefix(p, decl.Path+"/") {
					files[strings.TrimPrefix(p, decl.Path+"/")] = data
				}
			}
			encoded, err := encodeSkillArchive(files)
			if err != nil {
				return err
			}
			archive, err := archiveFromZip(encoded, "")
			if err != nil {
				return fmt.Errorf("plugin skill %s: %w", decl.ID, err)
			}
			var skill model.Skill
			err = s.repo.DB().First(&skill, "id = ?", id).Error
			if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
			if err == nil && skill.ManagedBy != "plugin" {
				return kernel.Forbidden("配套技能 ID 与用户资源冲突")
			}
			skill.ID = id
			skill.ManagedBy = "plugin"
			skill.PluginID = pkg.Manifest.Metadata.ID
			skill.PluginVersion = pkg.Manifest.Metadata.Version
			skill.PluginSkillID = decl.ID
			skill.Name = archive.Metadata.Name
			skill.Description = archive.Metadata.Description
			skill.Instruction = string(archive.Files["SKILL.md"])
			skill.Tag = "others"
			skill.Status = 0
			if pkg.Manifest.Metadata.Enabled {
				skill.Status = 1
			}
			if skill.ContentHash == archive.ContentHash && skill.CurrentVersionID != "" {
				if err := s.repo.SaveSkill(&skill); err != nil {
					return err
				}
				continue
			}
			if err := s.addSkillArchiveVersion(&skill, archive, "plugin"); err != nil {
				return err
			}
		}
	}
	return nil
}
func (s *Service) CopySkill(userID, id string) (*SkillItem, error) {
	skill, err := s.visibleSkill(userID, id)
	if err != nil {
		return nil, err
	}
	version, err := s.repo.SkillVersion(skill.CurrentVersionID)
	if err != nil {
		return nil, err
	}
	entries, err := s.repo.SkillFiles(version.ID)
	if err != nil {
		return nil, err
	}
	files := map[string][]byte{}
	for _, f := range entries {
		data, err := s.readSkillArchiveEntry(version, f.Path)
		if err != nil {
			return nil, err
		}
		files[f.Path] = data
	}
	raw, err := encodeSkillArchive(files)
	if err != nil {
		return nil, err
	}
	archive, err := archiveFromZip(raw, "")
	if err != nil {
		return nil, err
	}
	var result *SkillItem
	err = s.repo.Transaction(func(tx *repository.Repository) error {
		bound := *s
		bound.repo = tx
		item, err := bound.createSkillFromArchive(userID, archive, SkillInstallRequest{Name: skill.Name + "（副本）", Description: skill.Description, Tag: skill.Tag}, "zip")
		if err != nil {
			return err
		}
		if err := tx.DB().Model(&model.Skill{}).Where("id = ? AND owner_id = ?", item.SkillID, userID).Updates(map[string]any{"managed_by": "user", "origin_skill_id": id}).Error; err != nil {
			return err
		}
		result, err = bound.SkillDetail(userID, item.SkillID)
		return err
	})
	return result, err
}
func (s *Service) SetDisabled(userID, id string, disabled bool) error {
	if _, err := s.visibleSkill(userID, id); err != nil {
		return err
	}
	return s.repo.SetSkillDisabled(userID, id, disabled)
}
