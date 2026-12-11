package desktopcontrol

import (
	"context"
	"unicode/utf8"

	"infinite-canvas/backend/internal/desktopstorage"
)

type StorageSwitch struct {
	Runtime     Runtime
	Err         error
	Unavailable bool
}

type storageRuntime interface {
	StorageUsage() (desktopstorage.Usage, error)
	MigrateStorage(context.Context, string) StorageSwitch
	CleanupStorage() error
}

type storageReceipt struct {
	State       string                `json:"state"`
	Usage       *desktopstorage.Usage `json:"usage,omitempty"`
	Message     string                `json:"message,omitempty"`
	Ready       *ReadyPayload         `json:"ready,omitempty"`
	Unavailable bool                  `json:"unavailable,omitempty"`
}

type storageResult struct {
	storageReceipt
	Runtime Runtime
}

type storageSlot struct {
	id     string
	done   chan storageResult
	result storageResult
}

func (s *storageSlot) start(ctx context.Context, r storageRuntime, id, action, target string) storageReceipt {
	if s.done != nil {
		return storageReceipt{State: "busy"}
	}
	*s = storageSlot{id: id, done: make(chan storageResult, 1)}
	done := s.done
	go func() {
		result := storageResult{storageReceipt: storageReceipt{State: "finished"}}
		var err error
		switch action {
		case "migrate":
			switchResult := r.MigrateStorage(ctx, target)
			result.Runtime, result.Unavailable, err = switchResult.Runtime, switchResult.Unavailable, switchResult.Err
		case "cleanup":
			err = r.CleanupStorage()
		}
		if action != "migrate" && err == nil {
			usage, usageErr := r.StorageUsage()
			err = usageErr
			if err == nil {
				result.Usage = &usage
			}
		}
		if err != nil {
			message := err.Error()
			if len(message) > 16384 {
				message = message[:16384]
				for !utf8.ValidString(message) {
					message = message[:len(message)-1]
				}
			}
			result.Message = message
		}
		done <- result
	}()
	return storageReceipt{State: "running"}
}

func (s *storageSlot) finish(result storageResult, runtime *Runtime) {
	s.done = nil
	if result.Runtime != nil {
		*runtime = result.Runtime
		ready := result.Runtime.ReadyPayload()
		result.Ready = &ready
		result.Runtime = nil
	}
	s.result = result
}

func (s *storageSlot) status(id string) storageReceipt {
	if s.id != id {
		return storageReceipt{State: "not_found"}
	}
	if s.done != nil {
		return storageReceipt{State: "running"}
	}
	return s.result.storageReceipt
}
