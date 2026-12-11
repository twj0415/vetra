package skills

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"path"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"

	"errors"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/plugincontext"
)

// Pin is the exact installed package selected by the user for a business round.
// Instructions are loaded on demand, never persisted as an alternate package.
type Pin struct {
	SkillID     string `json:"skillId"`
	VersionID   string `json:"versionId"`
	ContentHash string `json:"contentHash"`
	// SkillName and Version are display labels captured by ValidateAgentSkills,
	// so a round still names its skill after the package is uninstalled.
	// They never take part in identity or authorization.
	SkillName string `json:"skillName,omitempty"`
	Version   string `json:"version,omitempty"`
}

// Identity drops display labels; compare pins only through it.
func (p Pin) Identity() Pin {
	return Pin{SkillID: p.SkillID, VersionID: p.VersionID, ContentHash: p.ContentHash}
}

type AgentResource struct {
	Pin                     Pin                    `json:"pin"`
	Name                    string                 `json:"name"`
	Description             string                 `json:"description"`
	Version                 string                 `json:"version"`
	Instruction             string                 `json:"instruction"`
	Files                   []SkillPackageFileItem `json:"files"`
	UnsupportedCapabilities []string               `json:"unsupportedCapabilities"`
	Routing                 *RoutingMetadata       `json:"routing,omitempty"`
}

type AgentFile struct {
	Pin                Pin                  `json:"pin"`
	File               SkillPackageFileItem `json:"file"`
	Content            string               `json:"content"`
	ExecutionSupported bool                 `json:"executionSupported"`
}

var agentSkillIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,80}$`)

func ValidatePin(pin Pin) error {
	if !agentSkillIDPattern.MatchString(pin.SkillID) || !agentSkillIDPattern.MatchString(pin.VersionID) || len(pin.ContentHash) != 64 {
		return kernel.BadAuthRequest("技能选择必须包含技能、版本和内容摘要")
	}
	if _, err := hex.DecodeString(pin.ContentHash); err != nil || strings.ToLower(pin.ContentHash) != pin.ContentHash {
		return kernel.BadAuthRequest("技能内容摘要无效")
	}
	return nil
}

func (s *Service) agentPackage(userID string, pin Pin) (*model.Skill, *model.SkillVersion, []model.SkillFile, error) {
	if err := ValidatePin(pin); err != nil {
		return nil, nil, nil, err
	}
	if s == nil || s.repo == nil || strings.TrimSpace(userID) == "" {
		return nil, nil, nil, kernel.Forbidden("无法读取当前用户技能")
	}
	skill, err := s.visibleSkill(userID, pin.SkillID)
	if err != nil {
		// Historical packages are readable only through an existing owner-bound round pin.
		original := err
		var historical model.Skill
		if err := s.repo.DB().First(&historical, "id = ?", pin.SkillID).Error; err != nil {
			return nil, nil, nil, original
		}
		if historical.ManagedBy != "plugin" && historical.OwnerID != userID {
			return nil, nil, nil, original
		}
		if !s.hasHistoricalPin(userID, pin) {
			return nil, nil, nil, original
		}
		skill = &historical
	}
	version, err := s.repo.SkillVersion(pin.VersionID)
	if err != nil || version.SkillID != pin.SkillID {
		return nil, nil, nil, kernel.BadAuthRequest("所选技能版本不存在")
	}
	if version.ContentHash != pin.ContentHash {
		return nil, nil, nil, kernel.NewAppError(409, "技能版本内容已变化，请重新选择")
	}
	if version.PackageKey != path.Join(pin.SkillID, pin.VersionID+".zip") {
		return nil, nil, nil, kernel.Forbidden("技能包位置无效")
	}
	files, err := s.repo.SkillFiles(version.ID)
	return skill, version, files, err
}

func (s *Service) AgentVersion(userID string, pin Pin) (*AgentResource, error) {
	pin = pin.Identity()
	skill, version, files, err := s.agentPackage(userID, pin)
	if err != nil {
		return nil, err
	}
	result := &AgentResource{Pin: pin, Name: skill.Name, Description: skill.Description, Version: version.VersionLabel, Files: []SkillPackageFileItem{}, UnsupportedCapabilities: []string{}}
	for _, file := range files {
		result.Files = append(result.Files, skillFileItem(file))
		if strings.HasPrefix(file.Path, "scripts/") {
			result.UnsupportedCapabilities = []string{"script_execution"}
		}
	}
	entry, err := s.AgentFile(userID, pin, version.EntryPath)
	if err != nil {
		return nil, err
	}
	result.Instruction = entry.Content
	result.Routing, err = s.routingMetadata(userID, pin, files)
	if err != nil { return nil, err }
	return result, nil
}

func (s *Service) AgentFile(userID string, pin Pin, filePath string) (*AgentFile, error) {
	pin = pin.Identity()
	_, version, files, err := s.agentPackage(userID, pin)
	if err != nil {
		return nil, err
	}
	normalized, err := normalizeSkillPath(filePath)
	if err != nil {
		return nil, err
	}
	if normalized != filePath {
		return nil, kernel.BadAuthRequest("技能文件路径必须是包内相对路径")
	}
	for _, file := range files {
		if file.Path != normalized {
			continue
		}
		if file.Size > 256<<10 && file.Path == version.EntryPath {
			return nil, &kernel.AppError{Status: 400, Code: 400, Reason: "skill_instruction_too_large", Message: "技能正文超过 256 KiB，请将部分内容移到参考文件"}
		}
		if file.Size > 256<<10 || !isPreviewText(file.MimeType, file.Path) {
			return nil, kernel.BadAuthRequest("辅助文件只支持 256 KiB 以内的文本")
		}
		data, err := s.readSkillArchiveEntry(version, normalized)
		if err != nil {
			return nil, kernel.BadAuthRequest("所选技能版本文件不可读取，请重新安装或选择可用版本")
		}
		sum := sha256.Sum256(data)
		if len(data) > 256<<10 || !utf8.Valid(data) || int64(len(data)) != file.Size || hex.EncodeToString(sum[:]) != file.SHA256 {
			return nil, kernel.NewAppError(409, "技能文件内容校验失败，请重新选择")
		}
		return &AgentFile{Pin: pin, File: skillFileItem(file), Content: string(data), ExecutionSupported: false}, nil
	}
	return nil, kernel.BadAuthRequest("这个文件不在所选技能版本中")
}

func (s *Service) ValidateAgentSkills(userID string, pins []Pin) ([]Pin, error) {
	if len(pins) > 4 {
		return nil, kernel.BadAuthRequest("每轮最多选择 4 个技能")
	}
	seen := map[string]bool{}
	result := make([]Pin, 0, len(pins))
	total := 0
	for _, pin := range pins {
		selected, err := s.SkillDetail(userID, pin.SkillID)
		if err != nil {
			return nil, err
		}
		if selected.Disabled || selected.VersionID != pin.VersionID || selected.ContentHash != pin.ContentHash {
			return nil, kernel.NewAppError(409, "技能已停用或版本已变化，请重新选择")
		}
		if err := s.requireSkillAvailable(userID, pin.SkillID); err != nil {
			return nil, err
		}
		if seen[pin.SkillID] {
			return nil, kernel.BadAuthRequest("同一轮不能选择同一技能的多个版本")
		}
		seen[pin.SkillID] = true
		resource, err := s.AgentVersion(userID, pin)
		if err != nil {
			return nil, err
		}
		total += len(resource.Instruction)
		if total > 512<<10 {
			return nil, &kernel.AppError{Status: 400, Code: 400, Reason: "skill_instruction_too_large", Message: fmt.Sprintf("所选技能正文总量超过 %d KiB，请减少所选技能", 512)}
		}
		labeled := pin.Identity()
		labeled.SkillName = resource.Name
		labeled.Version = resource.Version
		result = append(result, labeled)
	}
	return result, nil
}

// AgentCatalogItem advertises one available skill to the assistant by its
// current version. The model loads the full instructions on demand.
type AgentCatalogItem struct {
	Pin         Pin    `json:"pin"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Routing *RoutingMetadata `json:"routing,omitempty"`
	RoutingError string `json:"routingError,omitempty"`
}

func (s *Service) AgentCatalog(userID string) ([]AgentCatalogItem, error) {
	return s.agentCatalog(userID, false)
}

func (s *Service) agentCatalog(userID string, available bool) ([]AgentCatalogItem, error) {
	if s == nil || s.repo == nil || strings.TrimSpace(userID) == "" {
		return nil, kernel.Forbidden("无法读取当前用户技能")
	}
	items, err := s.AvailableSkills(userID)
	if err != nil {
		return nil, err
	}
	common := map[string]bool{}
	if !available {
		ids, err := s.SkillFavorites(userID)
		if err != nil { return nil, err }
		for _, id := range ids { common[id] = true }
	}
	result := []AgentCatalogItem{}
	for _, item := range items {
		pin := Pin{SkillID: item.SkillID, VersionID: item.VersionID, ContentHash: item.ContentHash}
		if (!available && !common[item.SkillID] && item.ManagedBy != "plugin") || item.Disabled || item.Status != skillStatusEnabled || ValidatePin(pin) != nil {
			continue
		}
		if item.ManagedBy == "plugin" {
			if err := s.requireSkillAvailable(userID, item.SkillID); err != nil {
				continue
			}
		}
		pin.SkillName = item.SkillName
		pin.Version = item.Version
		candidate := AgentCatalogItem{Pin: pin, Name: item.SkillName, Description: item.Description}
		files, readErr := s.repo.SkillFiles(pin.VersionID)
		if readErr == nil { candidate.Routing, readErr = s.routingMetadata(userID, pin, files) }
		if readErr != nil { candidate.RoutingError = "技能路由元数据不可读取，请修正或重新安装" }
		result = append(result, candidate)
	}
	sort.SliceStable(result, func(i, j int) bool { return result[i].Pin.SkillID < result[j].Pin.SkillID })
	return result, nil
}
func (s *Service) hasHistoricalPin(userID string, pin Pin) bool {
	var rows []model.AssistantTurn
	if err := s.repo.DB().Select("skill_pins_json", "loaded_skill_pins_json").Where("user_id = ?", userID).Find(&rows).Error; err != nil {
		return false
	}
	for _, row := range rows {
		var pins []Pin
		if row.SkillPinsJSON != "" && json.Unmarshal([]byte(row.SkillPinsJSON), &pins) != nil {
			continue
		}
		var loaded []Pin
		if row.LoadedSkillPinsJSON != "" && json.Unmarshal([]byte(row.LoadedSkillPinsJSON), &loaded) != nil {
			continue
		}
		pins = append(pins, loaded...)
		for _, prior := range pins {
			if prior.Identity() == pin.Identity() {
				return true
			}
		}
	}
	return false
}
func (s *Service) requireSkillAvailable(userID, id string) error {
	skill, err := s.visibleSkill(userID, id)
	if err != nil {
		return err
	}
	if skill.ManagedBy != "plugin" {
		return nil
	}
	state, err := plugincontext.Current(s.repo, userID)
	if err != nil {
		return err
	}
	active := false
	for _, id := range state.PluginIDs {
		if id == skill.PluginID {
			active = true
			break
		}
	}
	if !active {
		return kernel.Forbidden("配套技能所属专业插件当前不可用")
	}
	return nil
}
func (s *Service) disabled(userID, id string) (bool, error) {
	var row model.UserSkillPreference
	err := s.repo.DB().First(&row, "user_id = ? AND skill_id = ?", userID, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	}
	return row.Disabled, err
}
