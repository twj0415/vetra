package plugins

import (
	"encoding/json"
	"fmt"
	"infinite-canvas/backend/internal/protocol"
	"infinite-canvas/backend/internal/skills"
	"os"
	"path/filepath"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
)

// RegistrySettingKey is the namespaced SystemSetting row that stores the
// committed plugin registry JSON. Production treats this row as the sole
// durable registry authority.
const RegistrySettingKey = "plugin_registry"
const professionalHistoryKey = "plugin_professional_history"

// RegistryCommit is the typed transactional write for registry records plus
// optional platform upsert or plugin state removal.
type RegistryCommit struct {
	Records        []RegistryRecord
	Platform       *model.PluginPlatformState
	DeletePluginID string
}

// Store is the durable plugin authority. Production mutations commit registry
// records and related platform/user-state through CommitPluginRegistry.
type Store interface {
	PluginPlatformState(pluginID string) (*model.PluginPlatformState, error)
	UserPluginState(userID, pluginID string) (*model.UserPluginState, error)
	SaveUserPluginState(state *model.UserPluginState) error
	SavePluginPlatformState(state *model.PluginPlatformState) error
	EnabledPluginUserCounts() (map[string]int64, error)
	DeletePluginStates(pluginID string) error
	LoadPluginRegistry() (records []RegistryRecord, found bool, err error)
	CommitPluginRegistry(commit RegistryCommit) error
}

type repositoryStore struct {
	repo       *repository.Repository
	packageDir string
}

func NewRepositoryStore(repo *repository.Repository) Store {
	if repo == nil {
		return nil
	}
	return &repositoryStore{repo: repo}
}
func (s *repositoryStore) SetPackageDirectory(dir string) { s.packageDir = dir }

func (s repositoryStore) PluginPlatformState(pluginID string) (*model.PluginPlatformState, error) {
	return s.repo.PluginPlatformState(pluginID)
}

func (s repositoryStore) UserPluginState(userID, pluginID string) (*model.UserPluginState, error) {
	return s.repo.UserPluginState(userID, pluginID)
}

func (s repositoryStore) SaveUserPluginState(state *model.UserPluginState) error {
	return s.repo.SaveUserPluginState(state)
}

func (s repositoryStore) SavePluginPlatformState(state *model.PluginPlatformState) error {
	return s.repo.SavePluginPlatformState(state)
}

func (s repositoryStore) EnabledPluginUserCounts() (map[string]int64, error) {
	return s.repo.EnabledPluginUserCounts()
}

func (s repositoryStore) DeletePluginStates(pluginID string) error {
	return s.repo.DeletePluginStates(pluginID)
}

func (s repositoryStore) LoadPluginRegistry() ([]RegistryRecord, bool, error) {
	setting, err := s.repo.LookupSystemSetting(RegistrySettingKey)
	if err != nil {
		return nil, false, err
	}
	if setting == nil {
		return nil, false, nil
	}
	records, err := decodeRegistryJSON([]byte(setting.ValueJSON))
	if err != nil {
		return nil, true, err
	}
	return records, true, nil
}

func (s repositoryStore) CommitPluginRegistry(commit RegistryCommit) error {
	data, err := json.Marshal(commit.Records)
	if err != nil {
		return fmt.Errorf("编码插件 registry：%w", err)
	}
	packages := []skills.ManagedPackage{}
	for _, row := range commit.Records {
		var manifest protocol.Manifest
		if err := json.Unmarshal(row.Raw, &manifest); err != nil {
			return err
		}
		if len(manifest.Contributes.Skills) == 0 {
			continue
		}
		if s.packageDir == "" || filepath.Base(row.PackagePath) != row.PackagePath {
			return fmt.Errorf("professional plugin package path is unavailable")
		}
		raw, err := os.ReadFile(filepath.Join(s.packageDir, row.PackagePath))
		if err != nil {
			return err
		}
		if pluginHash(raw) != row.PackageSHA256 {
			return fmt.Errorf("professional package hash mismatch")
		}
		pkg, err := protocol.ParsePluginPackage(raw)
		if err != nil {
			return err
		}
		packages = append(packages, skills.ManagedPackage{Manifest: manifest, Files: pkg.Files})
	}
	syncManaged := len(packages) > 0 || s.repo.DB().Migrator().HasColumn(&model.Skill{}, "ManagedBy")
	return s.repo.Transaction(func(tx *repository.Repository) error {
		previous, err := tx.LookupSystemSetting(RegistrySettingKey)
		if err != nil {
			return err
		}
		historySetting, err := tx.LookupSystemSetting(professionalHistoryKey)
		if err != nil {
			return err
		}
		history := []RegistryRecord{}
		if historySetting != nil {
			if err := json.Unmarshal([]byte(historySetting.ValueJSON), &history); err != nil {
				return err
			}
		}
		candidates := append([]RegistryRecord{}, commit.Records...)
		if previous != nil {
			var records []RegistryRecord
			if err := json.Unmarshal([]byte(previous.ValueJSON), &records); err != nil {
				return err
			}
			candidates = append(candidates, records...)
		}
		seen := map[string]bool{}
		for _, row := range history {
			seen[row.PackageSHA256] = true
		}
		for _, row := range candidates {
			var m protocol.Manifest
			if err := json.Unmarshal(row.Raw, &m); err != nil {
				return err
			}
			if row.PackageSHA256 != "" && !seen[row.PackageSHA256] && (len(m.Contributes.Professional) > 0 || len(m.Contributes.Skills) > 0) {
				history = append(history, row)
				seen[row.PackageSHA256] = true
			}
		}
		if len(history) > 0 {
			raw, err := json.Marshal(history)
			if err != nil {
				return err
			}
			if err := tx.DB().Save(&model.SystemSetting{Key: professionalHistoryKey, ValueJSON: string(raw)}).Error; err != nil {
				return err
			}
		}
		if syncManaged {
			if err := skills.New(tx, filepath.Dir(s.packageDir)).SyncManagedPackages(packages); err != nil {
				return err
			}
		}
		return tx.CommitPluginRegistry(RegistrySettingKey, string(data), commit.Platform, commit.DeletePluginID)
	})
}

func (s repositoryStore) RetainedProfessionalPackage(name string) (bool, error) {
	setting, err := s.repo.LookupSystemSetting(professionalHistoryKey)
	if err != nil || setting == nil {
		return false, err
	}
	var records []RegistryRecord
	if err := json.Unmarshal([]byte(setting.ValueJSON), &records); err != nil {
		return false, err
	}
	_, retained := referencedBlobNames(records)[name]
	return retained, nil
}
