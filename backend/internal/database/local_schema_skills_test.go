package database

import (
	"infinite-canvas/backend/internal/model"
	"path/filepath"
	"testing"
)

func TestUserSkillPreferencesV22MigratesWithoutEnablingExistingSkills(t *testing.T) {
	db, err := Open(Config{Driver: "sqlite", DSN: filepath.Join(t.TempDir(), "workspace.db")})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := db.DB()
	defer raw.Close()
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err := db.Migrator().DropTable(&model.UserSkillPreference{}); err != nil {
		t.Fatal(err)
	}
	if err := RequireLocalSchema(db); err == nil {
		t.Fatal("missing preferences table reported ready")
	}
	if err := db.Exec("DELETE FROM local_schema_migrations WHERE version >= 22").Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.Skill{ID: "existing", OwnerID: "owner", Status: 1}).Error; err != nil {
		t.Fatal(err)
	}
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	var count int64
	if err := db.Model(&model.UserSkillPreference{}).Count(&count).Error; err != nil || count != 0 {
		t.Fatalf("migration enabled existing skills: %d %v", count, err)
	}
	if err := db.Create(&model.UserSkillPreference{UserID: "owner", SkillID: "existing", Enabled: true}).Error; err != nil {
		t.Fatal(err)
	}
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	var preference model.UserSkillPreference
	if err := db.First(&preference, "user_id = ? AND skill_id = ?", "owner", "existing").Error; err != nil || !preference.Enabled {
		t.Fatalf("preference lost: %+v %v", preference, err)
	}
}

func TestLocalSkillsV18PreservesPackagesPinsAndBacksUpRetiredFields(t *testing.T) {
	dir := t.TempDir()
	db, err := Open(Config{Driver: "sqlite", DSN: filepath.Join(dir, "workspace.db")})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := db.DB()
	defer raw.Close()
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec("DELETE FROM local_schema_migrations WHERE version >= 18").Error; err != nil {
		t.Fatal(err)
	}
	statements := []string{
		"ALTER TABLE skills ADD COLUMN is_private numeric",
		"ALTER TABLE skills ADD COLUMN author_name text",
		"ALTER TABLE skills ADD COLUMN initial_like_count integer",
		"ALTER TABLE skills ADD COLUMN source integer",
		"ALTER TABLE skills ADD COLUMN sync_status text",
		"ALTER TABLE skills ADD COLUMN future_skill_marker text",
		"CREATE INDEX idx_skills_private ON skills(is_private)",
		"CREATE INDEX idx_skills_community ON skills(author_name, initial_like_count)",
		"CREATE TABLE user_skill_states (id text PRIMARY KEY, user_id text, skill_id text, added numeric, liked numeric, installed_version_id text)",
		"INSERT INTO skills (id, owner_id, name, description, instruction, current_version_id, content_hash, source_type, status, tag, is_private, initial_like_count, future_skill_marker) VALUES ('local', 'owner', 'Local', 'Local skill', '# Keep body', 'version', 'hash', 'github', 1, 'drama', 1, 21, 'keep')",
		"UPDATE skills SET source_url = 'https://github.com/example/skills', source_ref = 'main', source_subdir = 'storyboard', source_commit = 'commit' WHERE id = 'local'",
		"INSERT INTO skill_versions (id, skill_id, content_hash, entry_path, package_key, source_commit) VALUES ('version', 'local', 'hash', 'SKILL.md', 'local/version.zip', 'commit')",
		"INSERT INTO skill_files (id, skill_version_id, path, sha256) VALUES ('file', 'version', 'references/shot.md', 'filehash')",
		"INSERT INTO user_skill_states (id, user_id, skill_id, added, liked, installed_version_id) VALUES ('state', 'owner', 'local', 1, 1, 'version')",
		`INSERT INTO assistant_turns (turn_id, user_id, canvas_id, state, skill_pins_json) VALUES ('turn', 'owner', 'canvas', 'complete', '[{"skillId":"local","versionId":"version","contentHash":"hash"}]')`,
	}
	for _, statement := range statements {
		if err := db.Exec(statement).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	for _, column := range []string{"is_private", "author_name", "initial_like_count", "source", "sync_status", "auto_update", "last_checked_at", "last_synced_at"} {
		has, err := sqliteHasColumn(db, "skills", column)
		if err != nil || has {
			t.Fatalf("retired column %s remains: %v", column, err)
		}
	}
	if db.Migrator().HasTable("user_skill_states") {
		t.Fatal("retired relationship table remains")
	}
	has, err := sqliteHasColumn(db, "skill_versions", "source_commit")
	if err != nil || !has {
		t.Fatal("version source commit is missing")
	}
	var skill model.Skill
	if err := db.First(&skill, "id = ?", "local").Error; err != nil {
		t.Fatal(err)
	}
	if skill.Instruction != "# Keep body" || skill.CurrentVersionID != "version" || skill.OwnerID != "owner" || skill.SourceType != "github" || skill.SourceURL != "https://github.com/example/skills" || skill.SourceRef != "main" || skill.SourceSubdir != "storyboard" || skill.SourceCommit != "commit" {
		t.Fatalf("content changed: %+v", skill)
	}
	mustColumn(t, db, "skills", "future_skill_marker", "keep")
	var version model.SkillVersion
	if err := db.First(&version, "id = ?", "version").Error; err != nil || version.PackageKey != "local/version.zip" || version.SourceCommit != "commit" {
		t.Fatalf("version lost: %+v %v", version, err)
	}
	var file model.SkillFile
	if err := db.First(&file, "id = ?", "file").Error; err != nil || file.SHA256 != "filehash" {
		t.Fatalf("file lost: %+v %v", file, err)
	}
	var turn model.AssistantTurn
	if err := db.First(&turn, "turn_id = ?", "turn").Error; err != nil || turn.SkillPinsJSON == "" {
		t.Fatalf("pin lost: %+v %v", turn, err)
	}
	backups, err := filepath.Glob(filepath.Join(dir, "backups", "before-schema-v18-*.db"))
	if err != nil || len(backups) != 1 {
		t.Fatalf("backup missing: %v %v", backups, err)
	}
	backup, err := Open(Config{Driver: "sqlite", DSN: backups[0]})
	if err != nil {
		t.Fatal(err)
	}
	backupRaw, _ := backup.DB()
	defer backupRaw.Close()
	if !backup.Migrator().HasTable("user_skill_states") || !backup.Migrator().HasColumn("skills", "is_private") {
		t.Fatal("backup lost retired data")
	}
}

func TestLocalSkillsV19RestoresSourceColumnsAfterEarlierV18(t *testing.T) {
	db, err := Open(Config{Driver: "sqlite", DSN: filepath.Join(t.TempDir(), "workspace.db")})
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := db.DB()
	defer raw.Close()
	if err := MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	for _, statement := range []string{
		"DELETE FROM local_schema_migrations WHERE version >= 19",
		"ALTER TABLE skills DROP COLUMN source_url",
		"ALTER TABLE skills DROP COLUMN source_ref",
		"ALTER TABLE skills DROP COLUMN source_subdir",
		"ALTER TABLE skills DROP COLUMN source_commit",
		"ALTER TABLE skill_versions DROP COLUMN source_commit",
		"INSERT INTO skills (id, owner_id, name, instruction, source_type) VALUES ('kept', 'owner', 'Local package', '# Keep', 'zip')",
	} {
		if err := db.Exec(statement).Error; err != nil {
			t.Fatal(err)
		}
	}
	for range 2 {
		if err := MigrateLocalSchema(db); err != nil {
			t.Fatal(err)
		}
	}
	for _, column := range []string{"source_url", "source_ref", "source_subdir", "source_commit"} {
		if has, err := sqliteHasColumn(db, "skills", column); err != nil || !has {
			t.Fatalf("source column %s missing: %v", column, err)
		}
	}
	if has, err := sqliteHasColumn(db, "skill_versions", "source_commit"); err != nil || !has {
		t.Fatalf("version commit missing: %v", err)
	}
	var skill model.Skill
	if err := db.First(&skill, "id = ?", "kept").Error; err != nil || skill.Instruction != "# Keep" || skill.SourceType != "zip" || skill.SourceURL != "" {
		t.Fatalf("existing package changed: %+v %v", skill, err)
	}
}
