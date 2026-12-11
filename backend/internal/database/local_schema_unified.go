package database

import "gorm.io/gorm"

// Version 23 remains reserved for databases created before workspace unification.
func migrateCreativeModePolicy(*gorm.DB) error { return nil }

// Version 25 remains reserved after creative artifacts were removed. Existing
// creative_artifact* tables are left untouched; fresh databases skip them.
func migrateCreativeArtifacts(*gorm.DB) error { return nil }

func removeCreativeModes(tx *gorm.DB) error {
	if tx.Migrator().HasTable("creative_mode_settings") {
		if err := tx.Migrator().DropTable("creative_mode_settings"); err != nil {
			return err
		}
	}
	for table, columns := range map[string][]string{
		"assistant_turns": {"creative_mode", "mode_revision", "policy_version"},
		"skills":          {"modes_json"},
	} {
		for _, column := range columns {
			if tx.Migrator().HasColumn(table, column) {
				if err := tx.Exec("ALTER TABLE " + table + " DROP COLUMN " + column).Error; err != nil {
					return err
				}
			}
		}
	}
	return nil
}
