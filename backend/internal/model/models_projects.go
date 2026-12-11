package model

import (
	"html"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

var projectUnitHTMLTagPattern = regexp.MustCompile(`<[^>]+>`)

func ProjectUnitWordCount(sourceText string) int {
	plainText := projectUnitHTMLTagPattern.ReplaceAllString(sourceText, "")
	return utf8.RuneCountInString(strings.TrimSpace(html.UnescapeString(plainText)))
}

// Project 是短剧领域聚合根；CanvasProject 仍代表可独立创作的画布文档。
type Project struct {
	ID                string        `json:"id" gorm:"primaryKey;size:36"`
	UserID            string        `json:"userId" gorm:"index;size:36;uniqueIndex:idx_projects_user_name,priority:1"`
	Name              string        `json:"name" gorm:"size:240;uniqueIndex:idx_projects_user_name,priority:2"`
	Type              string        `json:"type" gorm:"size:32;index"`
	AspectRatio       string        `json:"aspectRatio" gorm:"size:16"`
	SourceType        string        `json:"sourceType" gorm:"size:32"`
	Description       string        `json:"description" gorm:"type:text"`
	FolderID          string        `json:"folderId,omitempty" gorm:"index;size:36"`
	CoverResourceID   string        `json:"coverResourceId,omitempty" gorm:"index;size:36"`
	StylePresetID     string        `json:"stylePresetId" gorm:"size:64"`
	StyleProfileJSON  string        `json:"styleProfileJson" gorm:"type:text"`
	DefaultImageModel string        `json:"defaultImageModel,omitempty" gorm:"size:500"`
	DefaultVideoModel string        `json:"defaultVideoModel,omitempty" gorm:"size:500"`
	Status            ProjectStatus `json:"status" gorm:"index;size:24"`
	Revision          int64         `json:"revision"`
	CreatedAt         time.Time     `json:"createdAt"`
	UpdatedAt         time.Time     `json:"updatedAt" gorm:"index"`
}

// ProjectFolder 是用户项目列表级目录；与项目内部素材目录分开。
type ProjectFolder struct {
	ID        string    `json:"id" gorm:"primaryKey;size:36"`
	UserID    string    `json:"userId" gorm:"index;size:36;uniqueIndex:idx_project_folders_user_name,priority:1"`
	ParentID  string    `json:"parentId,omitempty" gorm:"index;size:36"`
	Name      string    `json:"name" gorm:"size:160;uniqueIndex:idx_project_folders_user_name,priority:2"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// StyleProfile 是用户可持续编辑的风格源；项目只保存应用当时的 JSON 快照，避免源对象更新污染历史生成。
type StyleProfile struct {
	ID          string     `json:"id" gorm:"primaryKey;size:36"`
	UserID      string     `json:"userId" gorm:"index;size:36;index:idx_style_profiles_user_updated,priority:1"`
	Name        string     `json:"name" gorm:"size:160"`
	Description string     `json:"description" gorm:"size:500"`
	CoverURL    string     `json:"coverUrl" gorm:"type:text"`
	TagsJSON    string     `json:"tagsJson" gorm:"type:text"`
	ProfileJSON string     `json:"profileJson" gorm:"type:text"`
	Favorite    bool       `json:"favorite" gorm:"index"`
	LastUsedAt  *time.Time `json:"lastUsedAt,omitempty" gorm:"index"`
	Revision    int64      `json:"revision"`
	CreatedAt   time.Time  `json:"createdAt"`
	UpdatedAt   time.Time  `json:"updatedAt" gorm:"index:idx_style_profiles_user_updated,priority:2"`
}

type ProjectUnit struct {
	ID         string            `json:"id" gorm:"primaryKey;size:36"`
	ProjectID  string            `json:"projectId" gorm:"index;size:36;index:idx_project_units_project_position,priority:1"`
	ParentID   string            `json:"parentId,omitempty" gorm:"index;size:36"`
	Kind       ProjectUnitKind   `json:"kind" gorm:"index;size:24"`
	Title      string            `json:"title" gorm:"size:240"`
	SourceText string            `json:"sourceText" gorm:"type:text"`
	WordCount  int               `json:"wordCount"`
	Status     ProjectUnitStatus `json:"status" gorm:"index;size:24"`
	Position   int               `json:"position" gorm:"index:idx_project_units_project_position,priority:2"`
	CreatedAt  time.Time         `json:"createdAt"`
	UpdatedAt  time.Time         `json:"updatedAt"`
}

type CanvasUnitLink struct {
	ID        string    `json:"id" gorm:"primaryKey;size:36"`
	ProjectID string    `json:"projectId" gorm:"index;size:36;uniqueIndex:idx_canvas_unit_links_unique,priority:1;index:idx_canvas_unit_links_project_unit,priority:1"`
	CanvasID  string    `json:"canvasId" gorm:"index;size:80;uniqueIndex:idx_canvas_unit_links_unique,priority:2"`
	UnitID    string    `json:"unitId" gorm:"index;size:36;uniqueIndex:idx_canvas_unit_links_unique,priority:3;index:idx_canvas_unit_links_project_unit,priority:2"`
	Role      string    `json:"role" gorm:"size:32"`
	CreatedAt time.Time `json:"createdAt"`
}
