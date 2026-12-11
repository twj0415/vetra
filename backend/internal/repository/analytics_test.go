package repository

import (
	"context"
	"testing"
	"time"

	"infinite-canvas/backend/internal/model"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

type sqlCaptureLogger struct {
	statements []string
}

func TestQueryAPICallLogsUsesInstantsAcrossTimezones(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.SetMaxOpenConns(1)
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := db.AutoMigrate(&model.ApiCallLog{}); err != nil {
		t.Fatal(err)
	}
	parse := func(value string) time.Time {
		t.Helper()
		result, err := time.Parse(time.RFC3339Nano, value)
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	from, to := parse("2026-10-20T00:00:00Z"), parse("2026-10-21T04:35:00Z")
	for _, item := range []struct{ id, userID, createdAt string }{
		{"local-latest", "owner", "2026-10-21T12:22:18.527+08:00"},
		{"utc-middle", "owner", "2026-10-21T04:10:00Z"},
		{"local-failure", "owner", "2026-10-21T11:41:23+08:00"},
		{"utc-midnight", "owner", "2026-10-20T16:30:00Z"},
		{"local-midnight", "owner", "2026-10-21T00:00:00+08:00"},
		{"local-too-old", "owner", "2026-10-20T07:30:00+08:00"},
		{"local-end", "owner", "2026-10-21T12:35:00+08:00"},
		{"foreign", "other", "2026-10-21T12:30:00+08:00"},
	} {
		log := model.ApiCallLog{ID: item.id, UserID: item.userID, Capability: "image", RequestKind: "create", CreatedAt: parse(item.createdAt), RequestBody: "private prompt"}
		if item.id == "local-failure" {
			log.Status, log.StatusCode = model.ApiCallStatusFailed, 502
		}
		if err := db.Create(&log).Error; err != nil {
			t.Fatal(err)
		}
	}
	repo := New(db)
	filter := APICallLogFilter{AnalyticsFilter: AnalyticsFilter{UserID: "owner", From: from, To: to}, Page: 1, Limit: 2}
	for page, want := range [][]string{{"local-latest", "utc-middle"}, {"local-failure", "utc-midnight"}, {"local-midnight"}} {
		filter.Page = page + 1
		items, total, err := repo.QueryAPICallLogs(filter)
		if err != nil || total != 5 || len(items) != len(want) {
			t.Fatalf("page %d: count=%d total=%d err=%v", filter.Page, len(items), total, err)
		}
		for index, item := range items {
			if item.ID != want[index] || item.RequestBody != "" {
				t.Fatalf("page %d item %d: id=%s payload=%q", filter.Page, index, item.ID, item.RequestBody)
			}
		}
	}
	items, err := repo.ExportAPICallLogs(filter, 100)
	if err != nil || len(items) != 5 || items[0].ID != "local-latest" || items[1].ID != "utc-middle" || items[4].ID != "local-midnight" {
		t.Fatalf("export lost or reordered mixed-timezone logs: count=%d err=%v", len(items), err)
	}
}

func TestAPICallLogRecordTypeFiltersListAndExport(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:api-log-record-types?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.ApiCallLog{}); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	for _, item := range []model.ApiCallLog{
		{ID: "request", Capability: "video", RequestKind: "create", CreatedAt: now},
		{ID: "poll", Capability: "video", RequestKind: "poll", CreatedAt: now},
		{ID: "video-download", Capability: "video", RequestKind: "download", CreatedAt: now},
		{ID: "image-download", Capability: "image", RequestKind: "download", CreatedAt: now},
	} {
		if err := db.Create(&item).Error; err != nil {
			t.Fatal(err)
		}
	}
	repo := New(db)
	for _, tc := range []struct {
		kind  string
		count int
	}{{"", 1}, {"request", 1}, {"download", 2}, {"all", 4}} {
		filter := APICallLogFilter{AnalyticsFilter: AnalyticsFilter{From: now.Add(-time.Hour), To: now.Add(time.Hour)}, RecordType: tc.kind}
		logs, total, err := repo.QueryAPICallLogs(filter)
		if err != nil {
			t.Fatal(err)
		}
		if len(logs) != tc.count || total != int64(tc.count) {
			t.Fatalf("kind=%s: count=%d total=%d", tc.kind, len(logs), total)
		}
		exported, err := repo.ExportAPICallLogs(filter, 100)
		if err != nil || len(exported) != tc.count {
			t.Fatalf("kind=%s: export count=%d err=%v", tc.kind, len(exported), err)
		}
	}
}

func (l *sqlCaptureLogger) LogMode(logger.LogLevel) logger.Interface { return l }
func (*sqlCaptureLogger) Info(context.Context, string, ...any)       {}
func (*sqlCaptureLogger) Warn(context.Context, string, ...any)       {}
func (*sqlCaptureLogger) Error(context.Context, string, ...any)      {}

func (l *sqlCaptureLogger) Trace(_ context.Context, _ time.Time, query func() (string, int64), _ error) {
	statement, _ := query()
	l.statements = append(l.statements, statement)
}

func TestQueryAPICallLogsSearchesFailureFields(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:api-log-error-search?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.User{}, &model.ModelChannel{}, &model.ApiCallLog{}); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	item := model.ApiCallLog{
		ID:                   "api-log-1",
		TaskID:               "task-lookup-42",
		TurnID:               "turn-lookup-42",
		RequestID:            "request-lookup-42",
		UserID:               "user-1",
		RequestKind:          "create",
		Status:               model.ApiCallStatusFailed,
		ErrorCode:            "request_not_sent",
		ProviderErrorCode:    "upstream_error_example",
		ProviderErrorMessage: "upstream_original_example",
		Error:                "模型服务拒绝了请求，请检查模型和参数；上游：invalid parameter: size",
		CreatedAt:            now,
	}
	if err := db.Create(&item).Error; err != nil {
		t.Fatal(err)
	}
	repo := New(db)
	for _, keyword := range []string{"模型服务拒绝", "invalid parameter", "request_not_sent", "upstream_error_example", "upstream_original_example", "api-log-1", "task-lookup-42", "TURN-LOOKUP-42", "request-lookup-42"} {
		logs, total, err := repo.QueryAPICallLogs(APICallLogFilter{
			AnalyticsFilter: AnalyticsFilter{From: now.Add(-time.Hour), To: now.Add(time.Hour)},
			Keyword:         keyword,
			Page:            1,
			Limit:           20,
		})
		if err != nil {
			t.Fatalf("QueryAPICallLogs(%q) error = %v", keyword, err)
		}
		if total != 1 || len(logs) != 1 || logs[0].ID != item.ID {
			t.Fatalf("QueryAPICallLogs(%q) = total:%d logs:%#v", keyword, total, logs)
		}
	}
}

func TestQueryAPICallLogsHidesInternalPollStages(t *testing.T) {
	db, err := gorm.Open(sqlite.Open("file:api-log-visible-stages?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.ApiCallLog{}); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	logs := []model.ApiCallLog{
		{ID: "image-create", UserID: "user-1", Capability: "image", RequestKind: "create", CreatedAt: now},
		{ID: "image-poll", UserID: "user-1", Capability: "image", RequestKind: "poll", CreatedAt: now.Add(time.Second)},
		{ID: "image-download", UserID: "user-1", Capability: "image", RequestKind: "download", CreatedAt: now.Add(2 * time.Second)},
		{ID: "video-create", UserID: "user-1", Capability: "video", RequestKind: "create", CreatedAt: now.Add(3 * time.Second)},
		{ID: "video-poll", UserID: "user-1", Capability: "video", RequestKind: "poll", CreatedAt: now.Add(4 * time.Second)},
	}
	if err := db.Create(&logs).Error; err != nil {
		t.Fatal(err)
	}

	items, total, err := New(db).QueryAPICallLogs(APICallLogFilter{
		AnalyticsFilter: AnalyticsFilter{From: now.Add(-time.Hour), To: now.Add(time.Hour)},
		Page:            1,
		Limit:           20,
	})
	if err != nil {
		t.Fatal(err)
	}
	if total != 2 || len(items) != 2 {
		t.Fatalf("visible logs = total:%d items:%#v, want only create logs without polls or downloads", total, items)
	}
	if items[0].ID != "video-create" || items[1].ID != "image-create" {
		t.Fatalf("visible logs = %#v, want video-create and image-create", items)
	}
}
