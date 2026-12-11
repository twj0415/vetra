package database

import (
	"infinite-canvas/backend/internal/model"
	"path/filepath"
	"testing"
)

func TestUnifiedWorkspaceUpgradeRemovesModeStateAndPreservesData(t *testing.T) {
	db, path := openFileDB(t)
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{
		"DELETE FROM local_schema_migrations WHERE version >= 27",
		"CREATE TABLE creative_mode_settings (user_id TEXT PRIMARY KEY, mode TEXT, revision INTEGER)",
		"INSERT INTO creative_mode_settings VALUES ('owner', 'design', 2)",
		"ALTER TABLE assistant_turns ADD COLUMN creative_mode TEXT",
		"ALTER TABLE assistant_turns ADD COLUMN mode_revision INTEGER",
		"ALTER TABLE assistant_turns ADD COLUMN policy_version TEXT",
		"ALTER TABLE skills ADD COLUMN modes_json TEXT",
		`INSERT INTO assistant_turns(turn_id,user_id,canvas_id,state,document,creative_mode,mode_revision,policy_version) VALUES('existing-turn','owner','canvas','settled','{"nodes":[{"id":"existing"}]}','design',2,'old')`,
		`INSERT INTO skills(id,name,modes_json) VALUES('existing-skill','Existing skill','["design"]')`,
	} {
		if err := db.Exec(query).Error; err != nil {
			t.Fatal(query, err)
		}
	}
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err := RequireLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	backups, err := filepath.Glob(filepath.Join(filepath.Dir(path), "backups", "before-schema-v27-*.db"))
	if err != nil || len(backups) != 1 {
		t.Fatalf("expected one v27 backup: %v %v", backups, err)
	}
	backup, err := Open(Config{Driver: "sqlite", DSN: backups[0]})
	if err != nil {
		t.Fatal(err)
	}
	backupConnection, err := backup.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer backupConnection.Close()
	var oldMode struct {
		Mode string
	}
	if err := backup.Table("creative_mode_settings").Where("user_id = ?", "owner").Take(&oldMode).Error; err != nil || oldMode.Mode != "design" {
		t.Fatalf("backup did not preserve pre-migration mode: %+v %v", oldMode, err)
	}
	if !backup.Migrator().HasColumn("assistant_turns", "creative_mode") || !backup.Migrator().HasColumn("skills", "modes_json") {
		t.Fatal("backup did not preserve pre-migration columns")
	}
	connection, _ := db.DB()
	if err := connection.Close(); err != nil {
		t.Fatal(err)
	}
	reopened, err := Open(Config{Driver: "sqlite", DSN: path})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, _ := reopened.DB()
	defer sqlDB.Close()
	if err := MigrateLocalSchema(reopened); err != nil {
		t.Fatal(err)
	}
	if reopened.Migrator().HasTable("creative_mode_settings") {
		t.Fatal("mode settings survived migration")
	}
	for table, columns := range map[string][]string{
		"assistant_turns": {"creative_mode", "mode_revision", "policy_version"},
		"skills":          {"modes_json"},
	} {
		for _, column := range columns {
			if reopened.Migrator().HasColumn(table, column) {
				t.Fatalf("obsolete column survived: %s.%s", table, column)
			}
		}
	}
	var turn model.AssistantTurn
	if err := reopened.First(&turn, "turn_id = ?", "existing-turn").Error; err != nil {
		t.Fatal(err)
	}
	if turn.State != "settled" || turn.Document != `{"nodes":[{"id":"existing"}]}` {
		t.Fatalf("turn evidence changed: %+v", turn)
	}
	var skill model.Skill
	if err := reopened.First(&skill, "id = ?", "existing-skill").Error; err != nil {
		t.Fatal(err)
	}
	if skill.Name != "Existing skill" {
		t.Fatalf("skill changed: %+v", skill)
	}
	var count int64
	if err := reopened.Model(&localSchemaMigration{}).Where("version = ?", 27).Count(&count).Error; err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("migration replay duplicated ledger: %d", count)
	}
}

func TestUnifiedWorkspaceUpgradeFromV22(t *testing.T) {
	db, _ := openFileDB(t)
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{
		"DELETE FROM local_schema_migrations WHERE version >= 23",
		"ALTER TABLE assistant_turns DROP COLUMN loaded_skill_pins_json",
		"DROP INDEX IF EXISTS idx_skills_managed_by", "DROP INDEX IF EXISTS idx_skills_plugin_id",
		"ALTER TABLE skills DROP COLUMN managed_by", "ALTER TABLE skills DROP COLUMN plugin_id", "ALTER TABLE skills DROP COLUMN plugin_version", "ALTER TABLE skills DROP COLUMN plugin_skill_id", "ALTER TABLE skills DROP COLUMN origin_skill_id",
		"ALTER TABLE user_skill_preferences DROP COLUMN disabled",
	} {
		if err := db.Exec(query).Error; err != nil {
			t.Fatal(query, err)
		}
	}
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err := RequireLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if db.Migrator().HasTable("creative_mode_settings") {
		t.Fatal("fresh upgrade created obsolete mode state")
	}
	var want int64
	for _, migration := range canonicalLocalMigrations() {
		if migration.version >= 23 {
			want++
		}
	}
	var count int64
	if err := db.Model(&localSchemaMigration{}).Where("version >= ?", 23).Count(&count).Error; err != nil {
		t.Fatal(err)
	}
	if count != want {
		t.Fatalf("unexpected migration ledger: %d want %d", count, want)
	}
}
