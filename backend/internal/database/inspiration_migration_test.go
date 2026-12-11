package database_test

import (
	"path/filepath"
	"testing"

	"infinite-canvas/backend/internal/database"
	"infinite-canvas/backend/internal/model"

	"gorm.io/gorm"
)

// 29 版工作区只差灵感作品表；升级后必须建表、通过启动检查，并保留已有项目数据。
func TestVersionTwentyNineWorkspaceAddsInspirationLibrary(t *testing.T) {
	config := database.Config{Driver: "sqlite", DSN: filepath.Join(t.TempDir(), "existing-v29.db")}
	db, err := database.Open(config)
	if err != nil {
		t.Fatal(err)
	}
	if err := database.MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&model.Project{ID: "existing", UserID: "owner", Name: "preserve"}).Error; err != nil {
		t.Fatal(err)
	}
	// 回退掉 v30 及之后的版本，得到与已安装 29 版一致的工作区。
	if err := db.Migrator().DropTable(&model.Inspiration{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`DELETE FROM local_schema_migrations WHERE version >= 30`).Error; err != nil {
		t.Fatal(err)
	}
	closeDatabase(t, db)

	db, err = database.Open(config)
	if err != nil {
		t.Fatal(err)
	}
	if db.Migrator().HasTable(&model.Inspiration{}) {
		t.Fatal("v29 fixture already has the inspiration table")
	}
	if err := database.MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	if !db.Migrator().HasTable(&model.Inspiration{}) {
		t.Fatal("upgraded v29 workspace lacks the inspirations table")
	}
	if err := database.RequireLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	var project model.Project
	if err := db.First(&project, "id = ?", "existing").Error; err != nil || project.Name != "preserve" {
		t.Fatalf("existing project lost during upgrade: %+v %v", project, err)
	}
	if err := db.Create(&model.Inspiration{ID: "kept", UserID: "owner", Title: "旧作品", Category: "海报设计", Prompt: "提示词", CoverJSON: "{}", ReferencesJSON: "[]", CreationJSON: `{"mode":"text"}`, SkillIDsJSON: "[]"}).Error; err != nil {
		t.Fatalf("inspiration row rejected after upgrade: %v", err)
	}
	closeDatabase(t, db)

	// 二次启动不应重跑迁移或丢数据。
	db, err = database.Open(config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { closeDatabase(t, db) })
	if err := database.MigrateLocalSchema(db); err != nil {
		t.Fatal(err)
	}
	var count int64
	if err := db.Model(&model.Inspiration{}).Count(&count).Error; err != nil || count != 1 {
		t.Fatalf("inspiration rows after restart: %d %v", count, err)
	}
}

func closeDatabase(t *testing.T, db *gorm.DB) {
	t.Helper()
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
}
