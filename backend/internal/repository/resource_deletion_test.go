package repository

import (
	"testing"
	"time"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
)

func newResourceDeletionRepository(t *testing.T) (*gorm.DB, *Repository) {
	t.Helper()

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&model.ResourceDeletionJob{}); err != nil {
		t.Fatal(err)
	}
	return db, New(db)
}

func TestClaimNextResourceDeletionJobRespectsScheduleAndLease(t *testing.T) {
	db, repo := newResourceDeletionRepository(t)
	now := time.Now()
	expiredLease := now.Add(-time.Minute)
	activeLease := now.Add(time.Hour)
	jobs := []model.ResourceDeletionJob{
		{ID: "due-pending", Status: model.ResourceDeletionStatusPending, NextAttemptAt: now.Add(-time.Hour), CreatedAt: now.Add(-time.Hour)},
		{ID: "due-expired", Status: model.ResourceDeletionStatusProcessing, NextAttemptAt: now.Add(-30 * time.Minute), LeaseExpiresAt: &expiredLease, CreatedAt: now.Add(-30 * time.Minute)},
		{ID: "leased", Status: model.ResourceDeletionStatusProcessing, NextAttemptAt: now.Add(-time.Hour), LeaseExpiresAt: &activeLease},
		{ID: "deferred", Status: model.ResourceDeletionStatusPending, NextAttemptAt: now.Add(time.Hour)},
	}
	if err := db.Create(&jobs).Error; err != nil {
		t.Fatal(err)
	}

	first, err := repo.ClaimNextResourceDeletionJob("worker-a", time.Minute)
	if err != nil || first == nil {
		t.Fatalf("claim first job: job=%v err=%v", first, err)
	}
	if first.ID != "due-pending" || first.Status != model.ResourceDeletionStatusProcessing || first.Attempts != 1 || first.LeaseOwner != "worker-a" {
		t.Fatalf("unexpected first claim: %+v", first)
	}
	if first.LeaseExpiresAt == nil || first.LeaseExpiresAt.Before(time.Now()) {
		t.Fatalf("claim lease was not set: %+v", first.LeaseExpiresAt)
	}

	second, err := repo.ClaimNextResourceDeletionJob("worker-b", time.Minute)
	if err != nil || second == nil {
		t.Fatalf("reclaim expired job: job=%v err=%v", second, err)
	}
	if second.ID != "due-expired" || second.Attempts != 1 || second.LeaseOwner != "worker-b" {
		t.Fatalf("unexpected expired-lease claim: %+v", second)
	}

	next, err := repo.ClaimNextResourceDeletionJob("worker-c", time.Minute)
	if err != nil || next != nil {
		t.Fatalf("claimed a leased or deferred job: job=%v err=%v", next, err)
	}
}

func TestResourceDeletionJobRetryAndCompletionRequireLeaseOwner(t *testing.T) {
	db, repo := newResourceDeletionRepository(t)
	job := model.ResourceDeletionJob{
		ID: "job", Status: model.ResourceDeletionStatusProcessing, LeaseOwner: "worker-a",
		NextAttemptAt: time.Now().Add(-time.Hour),
	}
	if err := db.Create(&job).Error; err != nil {
		t.Fatal(err)
	}

	if err := repo.RetryResourceDeletionJob(job.ID, "worker-b", "stale retry", time.Now()); err != nil {
		t.Fatal(err)
	}
	var stored model.ResourceDeletionJob
	if err := db.First(&stored, "id = ?", job.ID).Error; err != nil {
		t.Fatal(err)
	}
	if stored.Status != model.ResourceDeletionStatusProcessing || stored.LastError != "" || stored.LeaseOwner != "worker-a" {
		t.Fatalf("stale owner changed retry state: %+v", stored)
	}

	retryAt := time.Now().Add(time.Hour)
	if err := repo.RetryResourceDeletionJob(job.ID, "worker-a", "storage unavailable", retryAt); err != nil {
		t.Fatal(err)
	}
	if err := db.First(&stored, "id = ?", job.ID).Error; err != nil {
		t.Fatal(err)
	}
	if stored.Status != model.ResourceDeletionStatusPending || stored.LastError != "storage unavailable" || stored.LeaseOwner != "" || stored.LeaseExpiresAt != nil || !stored.NextAttemptAt.Equal(retryAt) {
		t.Fatalf("retry did not release the lease and defer the job: %+v", stored)
	}

	completedJob := model.ResourceDeletionJob{ID: "complete", Status: model.ResourceDeletionStatusProcessing, LeaseOwner: "worker-a"}
	if err := db.Create(&completedJob).Error; err != nil {
		t.Fatal(err)
	}
	if err := repo.CompleteResourceDeletionJob(completedJob.ID, "worker-b"); err != nil {
		t.Fatal(err)
	}
	var completedStored model.ResourceDeletionJob
	if err := db.First(&completedStored, "id = ?", completedJob.ID).Error; err != nil {
		t.Fatalf("wrong owner completed job: %v", err)
	}
	if err := repo.CompleteResourceDeletionJob(completedJob.ID, "worker-a"); err != nil {
		t.Fatal(err)
	}
	if err := db.First(&completedStored, "id = ?", completedJob.ID).Error; err == nil {
		t.Fatal("correct owner did not complete job")
	}
}
