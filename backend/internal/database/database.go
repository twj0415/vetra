package database

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

const fileName = "vetra.db"

var sqliteHeader = []byte("SQLite format 3\x00")

type Config struct {
	Driver          string
	DSN             string
	DataDir         string
	RequireExisting bool
}

func Open(config Config) (*gorm.DB, error) {
	driver := strings.ToLower(strings.TrimSpace(config.Driver))
	if driver == "" {
		driver = "sqlite"
	}
	switch driver {
	case "sqlite":
		dsn := strings.TrimSpace(config.DSN)
		if config.RequireExisting {
			if dsn != "" {
				return nil, errors.New("恢复迁移必须使用已记录的本地数据库")
			}
			path := filepath.Join(config.DataDir, fileName)
			info, err := os.Lstat(path)
			if err != nil || !info.Mode().IsRegular() {
				return nil, errors.New("迁移记录中的工作区数据库不可访问")
			}
			valid, err := hasSQLiteHeader(path)
			if err != nil || !valid {
				return nil, errors.New("迁移记录中的工作区数据库不是有效的 SQLite 文件")
			}
		}
		if dsn == "" {
			if err := os.MkdirAll(config.DataDir, 0o755); err != nil {
				return nil, err
			}
			if err := adoptPreviousDatabase(config.DataDir); err != nil {
				return nil, fmt.Errorf("接管早期版本数据库失败：%w", err)
			}
			dsn = config.DataDir + "/" + fileName + "?_busy_timeout=5000&_journal_mode=WAL&_foreign_keys=on&_synchronous=NORMAL"
		}
		return gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	default:
		return nil, fmt.Errorf("不支持的数据库驱动：%s", driver)
	}
}

// adoptPreviousDatabase 让早期版本（主库用的是另一个文件名）升级后继续使用原数据：
// 当前主库不存在、数据目录根下恰好有一个 SQLite 文件时，把它和附属文件改成当前文件名。
// 只读文件头识别，不打开数据库，以免生成新的附属文件；附属文件先改、主库最后改，
// 中途中断后下次启动会接着改。有多个候选时不动任何文件，附属文件冲突时拒绝启动。
func adoptPreviousDatabase(dataDir string) error {
	current := filepath.Join(dataDir, fileName)
	if _, err := os.Lstat(current); !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	entries, err := os.ReadDir(dataDir)
	if err != nil {
		return err
	}
	var candidates []string
	for _, entry := range entries {
		if !entry.Type().IsRegular() || !strings.HasSuffix(entry.Name(), ".db") {
			continue
		}
		path := filepath.Join(dataDir, entry.Name())
		ok, err := hasSQLiteHeader(path)
		if err != nil {
			return err
		}
		if ok {
			candidates = append(candidates, path)
		}
	}
	if len(candidates) != 1 {
		return nil
	}
	previous := candidates[0]
	for _, suffix := range []string{"-wal", "-shm", "-journal"} {
		if _, err := os.Lstat(previous + suffix); errors.Is(err, fs.ErrNotExist) {
			continue
		} else if err != nil {
			return err
		}
		if _, err := os.Lstat(current + suffix); err == nil {
			return fmt.Errorf("%s 与 %s 同时存在，请先确认保留哪一份", filepath.Base(previous+suffix), filepath.Base(current+suffix))
		} else if !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		if err := os.Rename(previous+suffix, current+suffix); err != nil {
			return err
		}
	}
	return os.Rename(previous, current)
}

func hasSQLiteHeader(path string) (bool, error) {
	file, err := os.Open(path)
	if err != nil {
		return false, err
	}
	defer file.Close()
	header := make([]byte, len(sqliteHeader))
	if _, err := io.ReadFull(file, header); err != nil {
		if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) {
			return false, nil
		}
		return false, err
	}
	return bytes.Equal(header, sqliteHeader), nil
}

func ConfigurePool(db *gorm.DB) error {
	sqlDB, err := db.DB()
	if err != nil {
		return err
	}
	// SQLite serializes writers. A single shared connection avoids intermittent
	// SQLITE_BUSY failures under concurrent autosave/task updates while WAL
	// still keeps reads cheap for this single-process desktop application.
	sqlDB.SetMaxOpenConns(1)
	sqlDB.SetMaxIdleConns(1)
	return nil
}
