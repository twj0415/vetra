package database

import (
	"fmt"
	"gorm.io/gorm"
)

var requestLogFailureColumns = []string{"provider_error_code", "provider_error_message", "error_reason", "error_action"}

func migrateRequestLogFailureDetails(tx *gorm.DB) error {
	for _, column := range requestLogFailureColumns {
		if err := ensureSQLiteColumn(tx, "api_call_logs", column, "TEXT"); err != nil {
			return err
		}
	}
	return nil
}

func requireRequestLogFailureDetails(db *gorm.DB) error {
	for _, column := range requestLogFailureColumns {
		if !db.Migrator().HasColumn("api_call_logs", column) {
			return fmt.Errorf("request log schema missing api_call_logs.%s", column)
		}
	}
	return nil
}
