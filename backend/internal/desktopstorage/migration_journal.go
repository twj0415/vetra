package desktopstorage

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

const migrationJournalFile = ".storage-migration.json"
const migrationJournalLock = ".storage-migration.lock"

type MigrationPhase string

const (
	MigrationPrepared         MigrationPhase = "prepared"
	MigrationSourceClosed     MigrationPhase = "sourceClosed"
	MigrationCopied           MigrationPhase = "copied"
	MigrationTargetValidated  MigrationPhase = "targetValidated"
	MigrationPointerCommitted MigrationPhase = "pointerCommitted"
	MigrationCompleted        MigrationPhase = "completed"
)

type migrationRecord struct {
	Version     int            `json:"version"`
	Source      string         `json:"source"`
	Target      string         `json:"target"`
	WorkspaceID string         `json:"workspaceId"`
	Phase       MigrationPhase `json:"phase"`
}

// MigrationJournal serializes startup, directory migration and source cleanup
// for the same profile, including the time when neither runtime is serving.
type MigrationJournal struct {
	root   string
	lock   *os.File
	record migrationRecord
}

func LockMigrationJournal(root string) (*MigrationJournal, error) {
	lock, err := LockFile(filepath.Join(root, migrationJournalLock))
	if err != nil {
		return nil, err
	}
	j := &MigrationJournal{root: root, lock: lock}
	body, err := os.ReadFile(filepath.Join(root, migrationJournalFile))
	if errors.Is(err, os.ErrNotExist) {
		return j, nil
	}
	if err == nil {
		err = json.Unmarshal(body, &j.record)
		if err == nil {
			overlap, pathErr := Overlaps(j.record.Source, j.record.Target)
			if pathErr != nil || overlap || j.record.Version != 1 || j.record.WorkspaceID == "" || phaseOrder(j.record.Phase) == 0 {
				err = errors.New("迁移日志包含无效的目录或阶段")
			}
		}
	}
	if err != nil {
		_ = j.Close()
		return nil, fmt.Errorf("无法读取存储迁移日志，工作区数据已保留: %w", err)
	}
	return j, nil
}

func (j *MigrationJournal) Close() error { return j.lock.Close() }

func (j *MigrationJournal) Pending() bool { return j.record.Phase != "" }

func (j *MigrationJournal) WorkspaceID() string { return j.record.WorkspaceID }

func (j *MigrationJournal) Begin(source, target, workspaceID string) error {
	if j.Pending() {
		return errors.New("上一次数据目录迁移等待恢复，请重启 Vetra")
	}
	return j.save(migrationRecord{Version: 1, Source: source, Target: target, WorkspaceID: workspaceID, Phase: MigrationPrepared})
}

func (j *MigrationJournal) Advance(phase MigrationPhase) error {
	if !j.Pending() || phaseOrder(phase) != phaseOrder(j.record.Phase)+1 {
		return errors.New("无效的存储迁移阶段变更")
	}
	record := j.record
	record.Phase = phase
	return j.save(record)
}

// Resolve uses the profile pointer as the commit record, including a crash
// between replacing the pointer and advancing the journal.
func (j *MigrationJournal) Resolve() (string, error) {
	dir, err := Resolve(j.root)
	if err != nil || !j.Pending() {
		return dir, err
	}
	phase := phaseOrder(j.record.Phase)
	if (sameStorageDirectory(dir, j.record.Source) && phase < phaseOrder(MigrationPointerCommitted)) ||
		(sameStorageDirectory(dir, j.record.Target) && phase >= phaseOrder(MigrationTargetValidated)) {
		return dir, nil
	}
	return "", errors.New("存储目录指针与上次迁移记录不一致，已保留数据，请检查原目录和目标目录")
}

func sameStorageDirectory(left, right string) bool {
	left, leftErr := canonical(left)
	right, rightErr := canonical(right)
	if leftErr != nil || rightErr != nil {
		return false
	}
	rel, err := filepath.Rel(left, right)
	return err == nil && rel == "."
}

func (j *MigrationJournal) Clear() error {
	if !j.Pending() {
		return nil
	}
	err := os.Remove(filepath.Join(j.root, migrationJournalFile))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	j.record = migrationRecord{}
	return nil
}

func (j *MigrationJournal) save(record migrationRecord) error {
	if err := saveStorageMetadata(j.root, migrationJournalFile, record); err != nil {
		return fmt.Errorf("无法保存存储迁移日志: %w", err)
	}
	j.record = record
	return nil
}

func phaseOrder(phase MigrationPhase) int {
	switch phase {
	case MigrationPrepared:
		return 1
	case MigrationSourceClosed:
		return 2
	case MigrationCopied:
		return 3
	case MigrationTargetValidated:
		return 4
	case MigrationPointerCommitted:
		return 5
	case MigrationCompleted:
		return 6
	default:
		return 0
	}
}
