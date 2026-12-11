package operations

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestDocumentReadIsOwnedBoundedAndUTF8(t *testing.T) {
	domain := &mediaDomain{owner: "owner", objectKey: "uploads/reference.txt", mimeType: "text/plain", data: []byte(strings.Repeat("中", 12000))}
	registry := NewRegistry(nil, nil)
	registerDocumentOp(registry)
	read := registry.ops["document.read"].Handler
	ctx := &Context{Context: context.Background(), UserID: "owner", Domain: domain}
	args := json.RawMessage(`{"assetId":"asset","resourceId":"resource"}`)
	result, err := read(ctx, args)
	if err != nil {
		t.Fatal(err)
	}
	value := result.(map[string]any)
	if value["truncated"] != true || len(value["text"].(string)) > 32768 || !strings.HasSuffix(value["text"].(string), "中") {
		t.Fatalf("unbounded UTF-8: %v", value["truncated"])
	}
	for _, params := range []string{`{"assetId":"foreign","resourceId":"resource"}`, `{"assetId":"asset","resourceId":"foreign"}`} {
		if _, err := read(ctx, json.RawMessage(params)); err == nil {
			t.Fatal("foreign document accepted")
		}
	}
	ctx.UserID = "foreign"
	if _, err := read(ctx, args); err == nil {
		t.Fatal("foreign owner accepted")
	}
	ctx.UserID = "owner"
	domain.objectKey = "reference.pdf"
	opens := domain.opens
	result, err = read(ctx, args)
	if err != nil || result.(map[string]any)["readable"] != false || domain.opens != opens {
		t.Fatal("unsupported format parsed")
	}
	domain.objectKey = "reference.txt"
	domain.data = []byte{0xff, 0xfe}
	if _, err := read(ctx, args); err == nil {
		t.Fatal("invalid encoding accepted")
	}
}
