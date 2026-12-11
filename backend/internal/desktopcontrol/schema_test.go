package desktopcontrol

import (
	"encoding/json"
	"os"
	"testing"
)

func TestSharedControlSchema(t *testing.T) {
	raw, err := os.ReadFile("../../contracts/desktop/fixtures/control.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name    string
		Valid   bool
		Message json.RawMessage
	}
	if err := json.Unmarshal(raw, &cases); err != nil || len(cases) == 0 {
		t.Fatal("invalid schema fixture file")
	}
	for _, item := range cases {
		t.Run(item.Name, func(t *testing.T) {
			if err := validateMessage(item.Message); (err == nil) != item.Valid {
				t.Fatalf("validation = %v, want valid=%v", err, item.Valid)
			}
		})
	}
}

func TestControlRejectsWireDuplicateKeys(t *testing.T) {
	const frame = `{"kind":"hello","kind":"hello","protocolVersion":1,"instanceId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","epoch":1,"appVersion":"dev","buildId":"dev","payload":{"mode":"desktop"}}`
	if err := validateMessage([]byte(frame)); err == nil {
		t.Fatal("accepted duplicate object keys")
	}
}
