package app

import (
	"context"
	"mime/multipart"

	"infinite-canvas/backend/internal/skills"
)

const SkillPackageUploadMaxBytes = skills.SkillPackageUploadMaxBytes

type (
	SkillItem                 = skills.SkillItem
	SkillCategory             = skills.SkillCategory
	SkillListRequest          = skills.SkillListRequest
	SkillList                 = skills.SkillList
	SkillMutationRequest      = skills.SkillMutationRequest
	SkillInstallRequest       = skills.SkillInstallRequest
	SkillGitHubInstallRequest = skills.SkillGitHubInstallRequest
	SkillPackageFileItem      = skills.SkillPackageFileItem
	SkillPackageFileContent   = skills.SkillPackageFileContent
	SkillPackageBundleFile    = skills.SkillPackageBundleFile
	SkillPackageBundle        = skills.SkillPackageBundle
	SkillFileSearchResult     = skills.SkillFileSearchResult
)

func (s *Service) skillDomain() *skills.Service {
	if s == nil {
		return skills.New(nil, "")
	}
	if s.skills != nil {
		return s.skills
	}
	return skills.New(s.repo, s.dataDir)
}

func (s *Service) Skills(userID string, req SkillListRequest) (*SkillList, error) {
	return s.skillDomain().Skills(userID, req)
}

func (s *Service) AvailableSkills(userID string) ([]SkillItem, error) {
	return s.skillDomain().AvailableSkills(userID)
}

func (s *Service) SkillFavorites(userID string) ([]string, error) {
	return s.skillDomain().SkillFavorites(userID)
}

func (s *Service) SetSkillFavorite(userID, id string, enabled bool) error {
	return s.skillDomain().SetSkillFavorite(userID, id, enabled)
}

func (s *Service) ImportSkillFavorites(userID string, ids []string) ([]string, error) {
	return s.skillDomain().ImportSkillFavorites(userID, ids)
}

func (s *Service) SkillDetail(userID string, id string) (*SkillItem, error) {
	return s.skillDomain().SkillDetail(userID, id)
}

func (s *Service) CreateSkill(userID string, req SkillMutationRequest) (*SkillItem, error) {
	return s.skillDomain().CreateSkill(userID, req)
}

func (s *Service) UpdateSkill(userID string, id string, req SkillMutationRequest) (*SkillItem, error) {
	return s.skillDomain().UpdateSkill(userID, id, req)
}

func (s *Service) DeleteSkill(userID string, id string) error {
	return s.skillDomain().DeleteSkill(userID, id)
}
func (s *Service) CopySkill(userID, id string) (*SkillItem, error) {
	return s.skillDomain().CopySkill(userID, id)
}
func (s *Service) SetSkillDisabled(userID, id string, disabled bool) error {
	return s.skillDomain().SetDisabled(userID, id, disabled)
}

func (s *Service) InstallSkillUpload(userID string, sourceType string, header *multipart.FileHeader, req SkillInstallRequest) (*SkillItem, error) {
	return s.skillDomain().InstallSkillUpload(userID, sourceType, header, req)
}

func (s *Service) InstallGitHubSkill(ctx context.Context, userID string, req SkillGitHubInstallRequest) (*SkillItem, error) {
	return s.skillDomain().InstallGitHubSkill(ctx, userID, req)
}

func (s *Service) SyncGitHubSkill(ctx context.Context, userID, skillID string) (*SkillItem, error) {
	return s.skillDomain().SyncGitHubSkill(ctx, userID, skillID)
}

func (s *Service) SkillPackageFiles(userID string, skillID string) ([]SkillPackageFileItem, error) {
	return s.skillDomain().SkillPackageFiles(userID, skillID)
}

func (s *Service) SkillPackageFile(userID string, skillID string, filePath string) (*SkillPackageFileContent, error) {
	return s.skillDomain().SkillPackageFile(userID, skillID, filePath)
}

func (s *Service) SkillPackageRawFile(userID string, skillID string, filePath string) ([]byte, string, string, error) {
	return s.skillDomain().SkillPackageRawFile(userID, skillID, filePath)
}

func (s *Service) SkillPackageBundle(userID string, skillID string) (*SkillPackageBundle, error) {
	return s.skillDomain().SkillPackageBundle(userID, skillID)
}

func (s *Service) SearchSkillPackage(userID string, skillID string, query string) ([]SkillFileSearchResult, error) {
	return s.skillDomain().SearchSkillPackage(userID, skillID, query)
}
