package asset

import (
	"testing"

	"gorm.io/gorm"
)

func closeAssetTestDB(t *testing.T, db *gorm.DB) {
	t.Helper()
	pool, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = pool.Close() })
}
