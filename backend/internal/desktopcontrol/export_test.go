package desktopcontrol

import (
	"context"
	"testing"
	"time"
)

type exportTestRuntime struct{ Runtime }

func (exportTestRuntime) ExportOwnedResource(ctx context.Context, _, _, _ string) ExportState {
	<-ctx.Done()
	return ExportCancelled
}

func TestExportSlotRejectsConcurrentAdmissionAndCancelsOnShutdown(t *testing.T) {
	var slot exportSlot
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if got := slot.start(ctx, exportTestRuntime{}, "2", exportTarget{}); got != exportRunning {
		t.Fatalf("first start: %s", got)
	}
	if got := slot.start(ctx, exportTestRuntime{}, "3", exportTarget{}); got != "busy" {
		t.Fatalf("concurrent start: %s", got)
	}
	if got := slot.status("3"); got != "not_found" {
		t.Fatalf("unknown request: %s", got)
	}
	if err := slot.stop(ctx); err != nil {
		t.Fatal(err)
	}
	if got := slot.status("2"); got != ExportCancelled {
		t.Fatalf("shutdown receipt: %s", got)
	}
}
