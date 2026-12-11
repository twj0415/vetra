package database

import "testing"

// v27 工作区升级到 v28 时补齐收件箱列与索引，且重复迁移不重复建。
func TestCreationConversationInboxMigrationBackfillsV27Workspace(t *testing.T) {
	db, _ := openFileDB(t)
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{
		"DELETE FROM local_schema_migrations WHERE version >= 28",
		"DROP INDEX IF EXISTS idx_creation_conversations_user_archived",
		"DROP INDEX IF EXISTS idx_creation_conversations_last_viewed_at",
		"DROP INDEX IF EXISTS idx_creation_conversations_archived_at",
		"ALTER TABLE creation_conversations DROP COLUMN last_viewed_at",
		"ALTER TABLE creation_conversations DROP COLUMN archived_at",
	} {
		if err := db.Exec(query).Error; err != nil {
			t.Fatal(query, err)
		}
	}
	for _, column := range []string{"last_viewed_at", "archived_at"} {
		has, err := sqliteHasColumn(db, "creation_conversations", column)
		if err != nil {
			t.Fatal(err)
		}
		if has {
			t.Fatalf("precondition failed: %s still present", column)
		}
	}
	for attempt := 0; attempt < 2; attempt++ {
		if err := MigrateLocalSchema(db); err != nil {
			t.Fatal(err)
		}
	}
	if err := RequireLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	for _, column := range []string{"last_viewed_at", "archived_at"} {
		has, err := sqliteHasColumn(db, "creation_conversations", column)
		if err != nil || !has {
			t.Fatalf("column %s missing after migration: %v", column, err)
		}
	}
	has, err := sqliteHasNamedIndex(db, "creation_conversations", "idx_creation_conversations_user_archived")
	if err != nil || !has {
		t.Fatalf("archive index missing after migration: %v", err)
	}
}
