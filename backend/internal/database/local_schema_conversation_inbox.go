package database

import (
	"fmt"

	"gorm.io/gorm"
)

// migrateCreationConversationInbox 为创作会话补上收件箱需要的两个时间列。
// 它们只服务于列表展示，不参与 document revision。
func migrateCreationConversationInbox(tx *gorm.DB) error {
	for _, column := range []struct{ name, definition string }{
		{"last_viewed_at", "DATETIME"},
		{"archived_at", "DATETIME"},
	} {
		if err := ensureSQLiteColumn(tx, "creation_conversations", column.name, column.definition); err != nil {
			return err
		}
	}
	if err := ensureSQLiteIndex(tx, "creation_conversations", "idx_creation_conversations_user_archived",
		"CREATE INDEX idx_creation_conversations_user_archived ON creation_conversations(user_id, archived_at)"); err != nil {
		return err
	}
	return requireCreationConversationInbox(tx)
}

func requireCreationConversationInbox(db *gorm.DB) error {
	for _, column := range []string{"last_viewed_at", "archived_at"} {
		has, err := sqliteHasColumn(db, "creation_conversations", column)
		if err != nil {
			return err
		}
		if !has {
			return fmt.Errorf("本地创作对话表缺失列 %s，请启用自动迁移", column)
		}
	}
	return nil
}
