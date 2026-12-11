package repository

import (
	"testing"

	"gorm.io/gorm"
)

// Register before service cleanup so workers stop before the pool is closed.
func closeTestDatabase(t *testing.T, db *gorm.DB) {
	t.Helper()
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := pool.Close(); err != nil {
			t.Errorf("close test database: %v", err)
		}
	})
}
