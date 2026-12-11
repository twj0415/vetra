package model

import "time"

type UserDailyActivity struct {
	ID                string     `json:"id" gorm:"primaryKey;size:64"`
	Day               time.Time  `json:"day" gorm:"type:date;uniqueIndex:idx_user_daily_activity_day_user,priority:1;index"`
	UserID            string     `json:"userId" gorm:"size:36;uniqueIndex:idx_user_daily_activity_day_user,priority:2;index"`
	FirstActiveAt     *time.Time `json:"firstActiveAt"`
	LastActiveAt      *time.Time `json:"lastActiveAt"`
	TaskCount         int        `json:"taskCount"`
	AgentMessageCount int        `json:"agentMessageCount"`
	CanvasActive      bool       `json:"canvasActive"`
	AssetCount        int        `json:"assetCount"`
	ResourceCount     int        `json:"resourceCount"`
	CreatedAt         time.Time  `json:"createdAt"`
	UpdatedAt         time.Time  `json:"updatedAt"`
}

type SystemSetting struct {
	Key       string    `json:"key" gorm:"primaryKey;size:80"`
	ValueJSON string    `json:"valueJson" gorm:"type:text"`
	UpdatedBy string    `json:"updatedBy" gorm:"index;size:36"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// ArkPrivateAssetBinding caches the approved Ark private-library asset for an
// immutable local Resource. Ark asset IDs are scoped to one Ark Project.
type ArkPrivateAssetBinding struct {
	ID           string    `json:"id" gorm:"primaryKey;size:36"`
	UserID       string    `json:"userId" gorm:"index;size:36"`
	ResourceID   string    `json:"resourceId" gorm:"index;uniqueIndex:idx_ark_private_asset_binding_resource_project,priority:1;size:36"`
	ProjectName  string    `json:"projectName" gorm:"uniqueIndex:idx_ark_private_asset_binding_resource_project,priority:2;size:160"`
	AssetGroupID string    `json:"assetGroupId" gorm:"index;size:120"`
	ArkAssetID   string    `json:"arkAssetId" gorm:"index;size:120"`
	Status       string    `json:"status" gorm:"index;size:24"`
	Error        string    `json:"error" gorm:"type:text"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

type UserDailyUploadUsage struct {
	ID        string    `json:"id" gorm:"primaryKey;size:64"`
	UserID    string    `json:"userId" gorm:"size:36;index;uniqueIndex:idx_user_daily_upload_day,priority:1"`
	Day       string    `json:"day" gorm:"size:10;index;uniqueIndex:idx_user_daily_upload_day,priority:2"`
	Bytes     int64     `json:"bytes"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// UserUploadReservation is a recovery index for an open daily-upload
// reservation. Bytes stay on UserDailyUploadUsage. A positive Size and a real
// Day mean this identity already incremented daily and has not been Released
// or Committed. Day equal to UploadReservationUnattributedDay (Size 0) marks a
// pre-witness leftover that must not reserve, refund, or be guessed from totals.
type UserUploadReservation struct {
	ID        string    `json:"id" gorm:"primaryKey;size:200"`
	UserID    string    `json:"userId" gorm:"size:36;uniqueIndex:idx_user_upload_reservation_identity,priority:1"`
	Identity  string    `json:"identity" gorm:"size:128;uniqueIndex:idx_user_upload_reservation_identity,priority:2"`
	Day       string    `json:"day" gorm:"size:16"`
	Size      int64     `json:"size"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// UploadReservationUnattributedDay marks a leftover that already has a resource
// row but cannot be matched to daily bytes without a second ledger.
const UploadReservationUnattributedDay = "unattributed"

func (r UserUploadReservation) Unattributed() bool {
	return r.Day == UploadReservationUnattributedDay || r.Size <= 0
}

type Skill struct {
	ManagedBy        string    `json:"managedBy" gorm:"size:24;index"`
	PluginID         string    `json:"pluginId,omitempty" gorm:"size:120;index"`
	PluginVersion    string    `json:"pluginVersion,omitempty" gorm:"size:64"`
	PluginSkillID    string    `json:"pluginSkillId,omitempty" gorm:"size:120"`
	OriginSkillID    string    `json:"originSkillId,omitempty" gorm:"size:80"`
	ID               string    `json:"id" gorm:"primaryKey;size:36"`
	OwnerID          string    `json:"ownerId" gorm:"index;size:36"`
	Name             string    `json:"name" gorm:"size:80;index"`
	Description      string    `json:"description" gorm:"size:500"`
	Instruction      string    `json:"instruction" gorm:"type:text"`
	CurrentVersionID string    `json:"currentVersionId" gorm:"size:36;index"`
	VersionLabel     string    `json:"versionLabel" gorm:"size:64"`
	ContentHash      string    `json:"contentHash" gorm:"size:64;index"`
	FileCount        int       `json:"fileCount"`
	TotalBytes       int64     `json:"totalBytes"`
	SourceType       string    `json:"sourceType" gorm:"size:24;index"`
	SourceURL        string    `json:"sourceUrl" gorm:"size:1000"`
	SourceRef        string    `json:"sourceRef" gorm:"size:255"`
	SourceSubdir     string    `json:"sourceSubdir" gorm:"size:1000"`
	SourceCommit     string    `json:"sourceCommit" gorm:"size:64"`
	Status           int       `json:"status" gorm:"index"`
	Tag              string    `json:"tag" gorm:"size:32;index"`
	CreatedAt        time.Time `json:"createdAt" gorm:"index"`
	UpdatedAt        time.Time `json:"updatedAt" gorm:"index"`
}

type UserSkillPreference struct {
	Disabled  bool      `json:"disabled" gorm:"not null;default:false"`
	UserID    string    `json:"userId" gorm:"primaryKey;size:36"`
	SkillID   string    `json:"skillId" gorm:"primaryKey;size:36"`
	Enabled   bool      `json:"enabled" gorm:"not null;default:false"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type SkillVersion struct {
	ID           string    `json:"id" gorm:"primaryKey;size:36"`
	SkillID      string    `json:"skillId" gorm:"size:36;index"`
	VersionLabel string    `json:"versionLabel" gorm:"size:64"`
	ContentHash  string    `json:"contentHash" gorm:"size:64;index"`
	EntryPath    string    `json:"entryPath" gorm:"size:1000"`
	PackageKey   string    `json:"packageKey" gorm:"size:1000"`
	FileCount    int       `json:"fileCount"`
	TotalBytes   int64     `json:"totalBytes"`
	SourceCommit string    `json:"sourceCommit" gorm:"size:64"`
	CreatedAt    time.Time `json:"createdAt" gorm:"index"`
}

type SkillFile struct {
	ID             string    `json:"id" gorm:"primaryKey;size:36"`
	SkillVersionID string    `json:"skillVersionId" gorm:"size:36;index;uniqueIndex:idx_skill_version_file_path,priority:1"`
	Path           string    `json:"path" gorm:"size:1000;uniqueIndex:idx_skill_version_file_path,priority:2"`
	Kind           string    `json:"kind" gorm:"size:24;index"`
	MimeType       string    `json:"mimeType" gorm:"size:255"`
	Size           int64     `json:"size"`
	SHA256         string    `json:"sha256" gorm:"size:64"`
	CreatedAt      time.Time `json:"createdAt"`
}
