package bootstrap

import (
	"errors"
	"reflect"
	"testing"
)

func TestResourceStackReleasesAllInReverseOrder(t *testing.T) {
	var resources resourceStack
	var released []string
	firstErr, lastErr := errors.New("first close failed"), errors.New("last close failed")
	resources.add("first", func() error { released = append(released, "first"); return firstErr })
	resources.add("middle", func() error { released = append(released, "middle"); return nil })
	resources.add("last", func() error { released = append(released, "last"); return lastErr })
	err := resources.close()
	if !errors.Is(err, firstErr) || !errors.Is(err, lastErr) {
		t.Fatalf("lost cleanup errors: %v", err)
	}
	if !reflect.DeepEqual(released, []string{"last", "middle", "first"}) {
		t.Fatal(released)
	}
	if err := resources.close(); err != nil || len(released) != 3 {
		t.Fatal("released resources twice", err, released)
	}
}
