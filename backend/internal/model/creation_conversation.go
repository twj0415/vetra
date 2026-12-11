package model

import "time"

// CreationConversation is the durable /create page conversation aggregate.
// It is not a CreationRun, assistant business turn, or pi session transcript.
type CreationConversation struct {
	RuntimeKind       string `json:"runtimeKind,omitempty" gorm:"size:16"`
	RuntimeSessionID  string `json:"runtimeSessionId,omitempty" gorm:"size:80"`
	UserID            string `json:"userId" gorm:"primaryKey;size:64;not null"`
	ConversationID    string `json:"conversationId" gorm:"primaryKey;size:80;not null"`
	Revision          int64  `json:"revision" gorm:"not null"`
	Document          string `json:"-" gorm:"type:text;not null"`
	Deleted           bool   `json:"deleted" gorm:"not null;default:0"`
	ImportOperationID string `json:"-" gorm:"size:160"`
	ImportHash        string `json:"-" gorm:"size:64"`
	// LastViewedAt 只由列表交互显式推进，用来判断是否有已完成但未查看的生成。
	// 它不参与 document revision，也不推进 updated_at。
	LastViewedAt *time.Time `json:"-" gorm:"index"`
	// ArchivedAt 只把会话从默认列表隐藏，随时可以撤销；运行中的会话不允许归档。
	ArchivedAt *time.Time `json:"-" gorm:"index"`
	PurgedAt   *time.Time `json:"purgedAt,omitempty" gorm:"index"`
	CreatedAt  time.Time  `json:"createdAt"`
	UpdatedAt  time.Time  `json:"updatedAt"`
}

func (CreationConversation) TableName() string { return "creation_conversations" }
