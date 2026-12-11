// Package desktop embeds the canonical control schema for the Go receiver.
package desktop

import (
	_ "embed"
	"encoding/json"
	"errors"
	"sync"

	"github.com/google/jsonschema-go/jsonschema"
)

//go:embed control.schema.json
var schemaBytes []byte

var resolve = sync.OnceValues(func() (*jsonschema.Resolved, error) {
	var schema jsonschema.Schema
	if err := json.Unmarshal(schemaBytes, &schema); err != nil {
		return nil, err
	}
	return schema.Resolve(nil)
})

func ValidateControl(value any) error {
	schema, err := resolve()
	if err != nil {
		return errors.New("desktop control schema is invalid")
	}
	if err := schema.Validate(value); err != nil {
		return errors.New("desktop control message violates the schema")
	}
	return nil
}
