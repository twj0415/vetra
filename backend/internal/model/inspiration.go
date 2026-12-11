package model

import "time"

// Inspiration 保存用户可复用的灵感作品：提示词、创作参数和画面参考。
// 图片字节不进入这张表，只保存 Resource ID；引用关系交给资源引用扫描保护。
type Inspiration struct {
	ID string `json:"id" gorm:"primaryKey;size:36"`
	// UserID 是本行归属；查询、更新、删除都必须带上它。
	UserID      string `json:"-" gorm:"index;size:36;index:idx_inspirations_user_updated,priority:1"`
	Title       string `json:"title" gorm:"size:240;not null"`
	Description string `json:"description" gorm:"size:500"`
	Category    string `json:"category" gorm:"size:64;index"`
	Prompt      string `json:"prompt" gorm:"type:text;not null"`
	// CoverJSON / ReferencesJSON 保存 [{name,resourceId,mimeType,size}] 序列化结果。
	// 字段名 resourceId 会被 assets.DocumentReferencedIDs 识别，封面和参考图不会被
	// 资源 detached GC 当成无人引用的孤立对象回收。
	CoverJSON      string `json:"-" gorm:"type:text"`
	ReferencesJSON string `json:"-" gorm:"type:text"`
	// CreationJSON 是前端 CreationInputSettings 的原始快照。
	CreationJSON string    `json:"-" gorm:"type:text;not null"`
	SkillIDsJSON string    `json:"-" gorm:"type:text"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt" gorm:"index:idx_inspirations_user_updated,priority:2"`
}
