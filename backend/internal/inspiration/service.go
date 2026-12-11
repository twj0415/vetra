// Package inspiration 是用户灵感作品库的领域合同。图片只按 Resource ID 引用，
// 字节和落盘由资源存储负责；这里只校验归属、就绪状态和正文字段长度。
package inspiration

import (
	"encoding/json"
	"errors"
	"strings"
	"time"
	"unicode/utf8"

	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"

	"gorm.io/gorm"
)

const (
	maxUserInspirations = 200
	maxTitleRunes       = 80
	maxDescriptionRunes = 240
	maxPromptRunes      = 20000
	maxCategoryRunes    = 64
	maxReferences       = 4
	maxSkills           = 4
	maxCreationBytes    = 64 << 10
)

// Image 是灵感作品的一张画面。MimeType 与 Size 由服务端按 Resource 记录回填，
// 不信任客户端上报，前端依赖 Size 做模型参考图上限校验。
type Image struct {
	Name       string `json:"name"`
	ResourceID string `json:"resourceId"`
	MimeType   string `json:"mimeType"`
	Size       int64  `json:"size"`
}

// Request 是创建和全量更新共用的入参，字段与前端 InspirationDraft 一一对应。
type Request struct {
	Title       string          `json:"title"`
	Description string          `json:"description"`
	Category    string          `json:"category"`
	Cover       Image           `json:"cover"`
	References  []Image         `json:"references"`
	Prompt      string          `json:"prompt"`
	Creation    json.RawMessage `json:"creation"`
	SkillIDs    []string        `json:"skillIds"`
}

// View 是返回给前端的完整作品，字段名保持与前端原有本地结构一致。
type View struct {
	ID          string          `json:"id"`
	Title       string          `json:"title"`
	Description string          `json:"description"`
	Category    string          `json:"category"`
	Cover       Image           `json:"cover"`
	References  []Image         `json:"references"`
	Prompt      string          `json:"prompt"`
	Creation    json.RawMessage `json:"creation"`
	SkillIDs    []string        `json:"skillIds"`
	UpdatedAt   time.Time       `json:"updatedAt"`
}

type Service struct {
	repo *repository.Repository
}

func New(repo *repository.Repository) *Service {
	return &Service{repo: repo}
}

func (s *Service) List(userID string) ([]View, error) {
	if s == nil || s.repo == nil {
		return nil, kernel.NewAppError(500, "灵感库暂不可用")
	}
	items, err := s.repo.Inspirations(userID)
	if err != nil {
		return nil, err
	}
	views := make([]View, 0, len(items))
	for _, item := range items {
		view, err := itemView(item)
		if err != nil {
			return nil, err
		}
		views = append(views, view)
	}
	return views, nil
}

func (s *Service) Create(userID string, req Request) (View, error) {
	if s == nil || s.repo == nil {
		return View{}, kernel.NewAppError(500, "灵感库暂不可用")
	}
	count, err := s.repo.InspirationCount(userID)
	if err != nil {
		return View{}, err
	}
	if count >= maxUserInspirations {
		return View{}, kernel.BadAuthRequest("灵感作品最多保存 200 个")
	}
	now := time.Now()
	item := model.Inspiration{ID: kernel.NewID(), UserID: userID, CreatedAt: now, UpdatedAt: now}
	if err := s.apply(userID, &item, req, now); err != nil {
		return View{}, err
	}
	if err := s.repo.CreateInspiration(&item); err != nil {
		return View{}, err
	}
	return itemView(item)
}

func (s *Service) Update(userID string, id string, req Request) (View, error) {
	if s == nil || s.repo == nil {
		return View{}, kernel.NewAppError(500, "灵感库暂不可用")
	}
	item, err := s.repo.InspirationForUser(userID, id)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return View{}, kernel.NotFound("灵感作品不存在或已被删除")
	}
	if err != nil {
		return View{}, err
	}
	now := time.Now()
	if err := s.apply(userID, item, req, now); err != nil {
		return View{}, err
	}
	if err := s.repo.UpdateInspiration(item); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return View{}, kernel.NotFound("灵感作品不存在或已被删除")
		}
		return View{}, err
	}
	return itemView(*item)
}

func (s *Service) Delete(userID string, id string) error {
	if s == nil || s.repo == nil {
		return kernel.NewAppError(500, "灵感库暂不可用")
	}
	if err := s.repo.DeleteInspiration(userID, id); err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return kernel.NotFound("灵感作品不存在或已被删除")
		}
		return err
	}
	return nil
}

// apply 校验并把请求写回模型列。所有不合法的输入都在写库前返回 400。
func (s *Service) apply(userID string, item *model.Inspiration, req Request, now time.Time) error {
	title := strings.TrimSpace(req.Title)
	if title == "" || utf8.RuneCountInString(title) > maxTitleRunes {
		return kernel.BadAuthRequest("请填写 80 字以内的名称")
	}
	prompt := strings.TrimSpace(req.Prompt)
	if prompt == "" || utf8.RuneCountInString(prompt) > maxPromptRunes {
		return kernel.BadAuthRequest("请填写 20000 字以内的提示词")
	}
	description := strings.TrimSpace(req.Description)
	if utf8.RuneCountInString(description) > maxDescriptionRunes {
		return kernel.BadAuthRequest("概览不能超过 240 字")
	}
	category := strings.TrimSpace(req.Category)
	if category == "" {
		category = "其他"
	}
	if utf8.RuneCountInString(category) > maxCategoryRunes {
		return kernel.BadAuthRequest("分类名称过长")
	}
	if len(req.References) > maxReferences {
		return kernel.BadAuthRequest("最多添加 4 张参考图")
	}
	creation, err := normalizeCreation(req.Creation)
	if err != nil {
		return err
	}
	skills, err := normalizeSkillIDs(req.SkillIDs)
	if err != nil {
		return err
	}
	cover, err := s.resolveImages(userID, []Image{req.Cover})
	if err != nil {
		return err
	}
	references, err := s.resolveImages(userID, req.References)
	if err != nil {
		return err
	}
	coverJSON, err := json.Marshal(cover[0])
	if err != nil {
		return err
	}
	referencesJSON, err := json.Marshal(references)
	if err != nil {
		return err
	}
	skillsJSON, err := json.Marshal(skills)
	if err != nil {
		return err
	}
	item.Title, item.Description, item.Category, item.Prompt = title, description, category, prompt
	item.CoverJSON, item.ReferencesJSON = string(coverJSON), string(referencesJSON)
	item.CreationJSON, item.SkillIDsJSON = creation, string(skillsJSON)
	item.UpdatedAt = now
	return nil
}

// resolveImages 要求每张图都指向当前用户已就绪的 Resource，
// 并按资源记录回填 MimeType / Size，避免客户端伪造文件大小。
func (s *Service) resolveImages(userID string, images []Image) ([]Image, error) {
	resolved := make([]Image, 0, len(images))
	if len(images) == 0 {
		return resolved, nil
	}
	ids := make([]string, 0, len(images))
	for _, image := range images {
		id := strings.TrimSpace(image.ResourceID)
		if id == "" || len(id) > 80 {
			return nil, kernel.BadAuthRequest("参考图片还没有保存到工作区，请重新上传")
		}
		ids = append(ids, id)
	}
	resources, err := s.repo.ResourcesForUserIDs(userID, ids)
	if err != nil {
		return nil, err
	}
	byID := make(map[string]model.Resource, len(resources))
	for _, resource := range resources {
		byID[resource.ID] = resource
	}
	for _, image := range images {
		resource, exists := byID[strings.TrimSpace(image.ResourceID)]
		if !exists || resource.Status != model.ResourceStatusReady {
			return nil, kernel.BadAuthRequest("参考图片还没有保存完成，请稍后重试")
		}
		name := strings.TrimSpace(image.Name)
		if name == "" {
			name = resource.ID
		}
		resolved = append(resolved, Image{Name: name, ResourceID: resource.ID, MimeType: resource.MimeType, Size: resource.Size})
	}
	return resolved, nil
}

func normalizeCreation(raw json.RawMessage) (string, error) {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" {
		return "", kernel.BadAuthRequest("请选择创作模式")
	}
	if len(trimmed) > maxCreationBytes {
		return "", kernel.BadAuthRequest("创作设置过大")
	}
	var value struct {
		Mode string `json:"mode"`
	}
	if err := json.Unmarshal([]byte(trimmed), &value); err != nil {
		return "", kernel.BadAuthRequest("创作设置格式无效")
	}
	switch value.Mode {
	case "text", "image", "video":
		return trimmed, nil
	default:
		return "", kernel.BadAuthRequest("请选择创作模式")
	}
}

func normalizeSkillIDs(ids []string) ([]string, error) {
	if len(ids) > maxSkills {
		return nil, kernel.BadAuthRequest("请选择最多 4 个有效技能")
	}
	seen := make(map[string]struct{}, len(ids))
	skills := make([]string, 0, len(ids))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" {
			return nil, kernel.BadAuthRequest("请选择最多 4 个有效技能")
		}
		if _, exists := seen[id]; exists {
			continue
		}
		seen[id] = struct{}{}
		skills = append(skills, id)
	}
	return skills, nil
}

func itemView(item model.Inspiration) (View, error) {
	var cover Image
	if err := decodeJSON(item.CoverJSON, &cover); err != nil {
		return View{}, err
	}
	references := []Image{}
	if err := decodeJSON(item.ReferencesJSON, &references); err != nil {
		return View{}, err
	}
	skills := []string{}
	if err := decodeJSON(item.SkillIDsJSON, &skills); err != nil {
		return View{}, err
	}
	creation := json.RawMessage(item.CreationJSON)
	if !json.Valid(creation) {
		return View{}, kernel.NewAppError(500, "灵感作品数据损坏，请重新编辑保存")
	}
	return View{
		ID: item.ID, Title: item.Title, Description: item.Description, Category: item.Category,
		Cover: cover, References: references, Prompt: item.Prompt, Creation: creation,
		SkillIDs: skills, UpdatedAt: item.UpdatedAt,
	}, nil
}

func decodeJSON(raw string, target any) error {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	if err := json.Unmarshal([]byte(raw), target); err != nil {
		return kernel.NewAppError(500, "灵感作品数据损坏，请重新编辑保存")
	}
	return nil
}
