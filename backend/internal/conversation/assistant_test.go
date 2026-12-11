package conversation_test

import (
	"testing"
)

func TestAssistantConversationOwnsMetadataAndRejectsTranscriptOverwrite(t *testing.T) {
	_, _, service := openConversationFixture(t)
	record, err := service.CreateAssistant("owner")
	if err != nil {
		t.Fatal(err)
	}
	if record.RuntimeKind != "durable" || record.ID == "" || record.Revision != 1 {
		t.Fatalf("unexpected conversation: %+v", record)
	}
	if _, err := service.RenameAssistant("foreign", record.ID, record.Revision, "other"); err == nil {
		t.Fatal("foreign rename accepted")
	}
	renamed, err := service.RenameAssistant("owner", record.ID, record.Revision, "海边")
	if err != nil || renamed.Revision != record.Revision+1 {
		t.Fatalf("rename: %+v %v", renamed, err)
	}
	if _, err := service.RenameAssistant("owner", record.ID, record.Revision, "stale"); err == nil {
		t.Fatal("stale rename accepted")
	}
	if _, err := service.Put("owner", record.ID, renamed.Revision, sampleDocument(record.ID, "overwrite", "message", "task")); err == nil {
		t.Fatal("client transcript overwrote durable metadata")
	}
}
