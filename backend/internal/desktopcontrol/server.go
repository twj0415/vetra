package desktopcontrol

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"strconv"
	"time"

	contract "infinite-canvas/backend/contracts/desktop"
)

const (
	HandshakeTimeout = 10 * time.Second
	ShutdownTimeout  = 30 * time.Second
)

// Runtime is the lifecycle and owned-media port; business APIs stay on loopback.
type Runtime interface {
	ReadyPayload() ReadyPayload
	ActiveTasks() int64
	BeginShutdown() error
	Close(context.Context) error
	Errors() <-chan error
	ExportOwnedResource(context.Context, string, string, string) ExportState
	ExportStagedArtifact(context.Context, string, string, string) ExportState
	ExportOwnedResourceBatch(context.Context, string, []ExportItem) []ExportState
	ResolveOwnedResourceForReveal(string) (string, error)
}

type revealTarget struct {
	ResourceID string `json:"resourceId"`
}

type revealReceipt struct {
	State string `json:"state"`
	Path  string `json:"path,omitempty"`
}

type ReadyPayload struct {
	BaseURL          string `json:"baseURL"`
	PID              int    `json:"pid"`
	WorkspaceID      string `json:"workspaceId"`
	Assistant        string `json:"assistant"`
	LaunchToken      string `json:"launchToken"`
	UIBootstrapToken string `json:"uiBootstrapToken"`
}

type preparation struct {
	ID string `json:"preparationId"`
}

type stateResponse struct {
	State       string `json:"state"`
	ActiveTasks int64  `json:"activeTasks"`
}

type preparedResponse struct {
	preparation
	ActiveTasks int64 `json:"activeTasks"`
}

type controlError struct {
	Reason    string `json:"reason"`
	Message   string `json:"message"`
	Retryable bool   `json:"retryable"`
	Outcome   string `json:"outcome"`
}

type response struct {
	Session
	Kind      string        `json:"kind"`
	RequestID string        `json:"requestId"`
	Method    string        `json:"method"`
	OK        bool          `json:"ok"`
	Payload   any           `json:"payload,omitempty"`
	Error     *controlError `json:"error,omitempty"`
}

var errSession = errors.New("desktop control: unexpected message or session")

type incoming struct {
	msg message
	err error
}

// Serve owns one child session. There is one frame writer and one prefetched
// request. The caller owns the pipe handles and closes them when Serve returns.
func Serve(parent context.Context, in io.Reader, out io.Writer, build Build, start func(context.Context, func(string) error) (Runtime, string, error)) (result error) {
	ctx, cancel := context.WithCancel(parent)
	defer cancel()
	requests := make(chan incoming, 1)
	go readRequests(ctx, in, requests, cancel)

	helloTimer := time.NewTimer(HandshakeTimeout)
	defer helloTimer.Stop()
	var hello message
	select {
	case first := <-requests:
		if first.err != nil {
			return eofIsGraceful(first.err)
		}
		hello = first.msg
	case <-helloTimer.C:
		return errors.New("desktop control: hello timed out")
	case <-ctx.Done():
		return terminalError(ctx, requests)
	}
	if hello.Kind != contract.KindHello || hello.Build != build {
		return errSession
	}
	if err := writeMessage(out, struct {
		Session
		Build
		Kind string `json:"kind"`
	}{hello.Session, build, contract.KindHelloAck}); err != nil {
		return err
	}
	var sequence int64
	event := func(name string, payload any, identity *Build) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		sequence++
		return writeMessage(out, struct {
			Session
			*Build
			Kind     string `json:"kind"`
			Event    string `json:"event"`
			Sequence string `json:"sequence"`
			Payload  any    `json:"payload"`
		}{hello.Session, identity, contract.KindEvent, name, strconv.FormatInt(sequence, 10), payload})
	}
	runtime, reason, err := start(ctx, func(stage string) error {
		return event(contract.EventStartupProgress, map[string]string{"stage": stage}, nil)
	})
	var exports exportSlot
	var storage storageSlot
	closeRuntime := func(timeout time.Duration) error {
		ctx, cancel := context.WithTimeout(context.Background(), timeout)
		defer cancel()
		if storage.done != nil {
			select {
			case switched := <-storage.done:
				storage.finish(switched, &runtime)
			case <-ctx.Done():
				return ctx.Err()
			}
		}
		return errors.Join(exports.stop(ctx), runtime.Close(ctx))
	}
	closed := false
	if runtime != nil {
		defer func() {
			cancel()
			if !closed {
				result = errors.Join(result, closeRuntime(ShutdownTimeout))
			}
		}()
	}
	if ctx.Err() != nil {
		return terminalError(ctx, requests)
	}
	if err != nil {
		return errors.Join(err, event(contract.EventStartupFailed, map[string]string{"reason": reason}, nil))
	}
	if err := event(contract.EventRuntimeReady, runtime.ReadyPayload(), &build); err != nil {
		return err
	}
	var prepared preparation
	var lastID int64
	for {
		var runtimeErrors <-chan error
		if storage.done == nil && !storage.result.Unavailable {
			runtimeErrors = runtime.Errors()
		}
		select {
		case <-ctx.Done():
			return terminalError(ctx, requests)
		case switched := <-storage.done:
			storage.finish(switched, &runtime)
		case err, ok := <-runtimeErrors:
			if ok && err != nil {
				return err
			}
			return errors.New("desktop control: HTTP listener stopped")
		case next := <-requests:
			if next.err != nil {
				return eofIsGraceful(next.err)
			}
			if ctx.Err() != nil {
				return terminalError(ctx, requests)
			}
			req := next.msg
			id, _ := strconv.ParseInt(req.RequestID, 10, 64)
			if req.Kind != contract.KindRequest || req.Session != hello.Session || id <= lastID {
				return errSession
			}
			lastID = id
			res := response{Session: hello.Session, Kind: contract.KindResponse, RequestID: req.RequestID, Method: req.Method, OK: true}
			switch req.Method {
			case contract.MethodStorageStart:
				var input struct{ Action, Target string }
				if err := json.Unmarshal(req.Payload, &input); err != nil {
					return errSession
				}
				receipt := storageReceipt{State: "busy"}
				exports.poll()
				if port, ok := runtime.(storageRuntime); ok && prepared.ID == "" && exports.done == nil && !storage.result.Unavailable {
					receipt = storage.start(ctx, port, req.RequestID, input.Action, input.Target)
				}
				res.Payload = receipt
			case contract.MethodStorageStatus:
				var input exportLookup
				if err := json.Unmarshal(req.Payload, &input); err != nil {
					return errSession
				}
				res.Payload = storage.status(input.OperationID)
			case contract.MethodDescribe:
				state := "ready"
				if prepared.ID != "" {
					state = "draining"
				}
				res.Payload = stateResponse{state, runtime.ActiveTasks()}
			case contract.MethodExportStart, contract.MethodExportArtifactStart:
				var target exportTarget
				if err := json.Unmarshal(req.Payload, &target); err != nil {
					return errSession
				}
				state := ExportState("not_started")
				if prepared.ID == "" && storage.done == nil && !storage.result.Unavailable {
					state = exports.start(ctx, runtime, req.RequestID, target)
				}
				res.Payload = exportReceipt{State: state}
			case contract.MethodExportBatchStart:
				var target exportBatchTarget
				if err := json.Unmarshal(req.Payload, &target); err != nil {
					return errSession
				}
				state := ExportState("not_started")
				if prepared.ID == "" && storage.done == nil && !storage.result.Unavailable {
					state = exports.startBatch(ctx, runtime, req.RequestID, target)
				}
				res.Payload = exportReceipt{State: state}
			case contract.MethodExportStatus, contract.MethodExportBatchStatus:
				var lookup exportLookup
				if err := json.Unmarshal(req.Payload, &lookup); err != nil {
					return errSession
				}
				if req.Method == contract.MethodExportStatus {
					res.Payload = exportReceipt{State: exports.status(lookup.OperationID)}
				} else {
					res.Payload = exports.batchStatus(lookup.OperationID)
				}
			case contract.MethodResolveReveal:
				var target revealTarget
				if err := json.Unmarshal(req.Payload, &target); err != nil {
					return errSession
				}
				receipt := revealReceipt{State: "not_started"}
				if prepared.ID == "" && storage.done == nil && !storage.result.Unavailable {
					receipt.State = "resource_unavailable"
					if path, err := runtime.ResolveOwnedResourceForReveal(target.ResourceID); err == nil && path != "" {
						receipt = revealReceipt{State: "ready", Path: path}
					}
				}
				res.Payload = receipt
			case contract.MethodPrepareShutdown:
				if storage.done != nil {
					res.OK = false
					res.Error = &controlError{"shutdown_not_prepared", "Storage operation is still running", true, "not_started"}
					break
				}
				if prepared.ID == "" {
					var nonce [16]byte
					if _, err := rand.Read(nonce[:]); err != nil {
						return err
					}
					if err := runtime.BeginShutdown(); err != nil {
						return err
					}
					if exports.cancel != nil {
						exports.cancel()
					}
					prepared.ID = hex.EncodeToString(nonce[:])
				}
				res.Payload = preparedResponse{prepared, runtime.ActiveTasks()}
			case contract.MethodShutdown:
				var requested preparation
				if json.Unmarshal(req.Payload, &requested) != nil || prepared.ID != requested.ID {
					res.OK = false
					res.Error = &controlError{"shutdown_not_prepared", "Shutdown preparation was not accepted", false, "not_started"}
					break
				}
				err := closeRuntime(time.Duration(req.TimeoutMS) * time.Millisecond)
				closed = true
				if err == nil {
					res.Payload = struct{}{}
				} else {
					res.OK = false
					res.Error = &controlError{"shutdown_failed", "Runtime cleanup could not be confirmed", false, "unknown"}
				}
				return errors.Join(err, writeMessage(out, res))
			default:
				return errSession
			}
			if err := writeMessage(out, res); err != nil {
				return err
			}
		}
	}
}

func readRequests(ctx context.Context, input io.Reader, requests chan<- incoming, cancel context.CancelFunc) {
	for ctx.Err() == nil {
		raw, err := ReadFrame(input)
		var next incoming
		if err == nil {
			next.msg, err = parseMessage(raw)
		}
		next.err = err
		select {
		case requests <- next:
		case <-ctx.Done():
			return
		}
		if err != nil {
			cancel()
			return
		}
	}
}

func terminalError(ctx context.Context, requests <-chan incoming) error {
	select {
	case next := <-requests:
		if next.err != nil {
			return eofIsGraceful(next.err)
		}
	default:
	}
	return ctx.Err()
}

func eofIsGraceful(err error) error {
	if err == io.EOF {
		return nil
	}
	return err
}

func writeMessage(w io.Writer, outgoing any) error {
	raw, err := json.Marshal(outgoing)
	if err != nil || validateMessage(raw) != nil {
		return errMessage
	}
	return WriteFrame(w, raw)
}
