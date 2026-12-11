package desktopcontrol

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

const probeRole = "VETRA_TEST_CONTROL_JOB_ROLE"

// This proves the Windows process-lifetime primitive, not the Tauri launcher.
// The guest cannot spawn its worker until the host assigns it to the job.
func TestWindowsJobReapsGatedProcessTree(t *testing.T) {
	if role := os.Getenv(probeRole); role != "" {
		if err := runJobProbe(role); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		os.Exit(0)
	}

	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	host := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestWindowsJobReapsGatedProcessTree$")
	host.Env = append(os.Environ(), probeRole+"=host")
	host.Stderr = os.Stderr
	stdout, err := host.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	// Keep stdin open until the explicit kill so an EOF cannot explain cleanup.
	stdin, err := host.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	defer stdin.Close()
	if err := host.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = host.Process.Kill()
		_ = host.Wait()
	})
	payload, err := ReadFrame(stdout)
	if err != nil {
		t.Fatalf("waiting for nested process: %v", err)
	}
	var pids []uint32
	if err := json.Unmarshal(payload, &pids); err != nil || len(pids) != 2 || pids[0] == 0 || pids[1] == 0 || pids[0] == pids[1] {
		t.Fatalf("invalid process proof: %v", err)
	}
	var processes []windows.Handle
	for _, pid := range pids {
		process, err := windows.OpenProcess(windows.SYNCHRONIZE, false, pid)
		if err != nil {
			t.Fatal(err)
		}
		defer windows.CloseHandle(process)
		if state, err := windows.WaitForSingleObject(process, 0); err != nil || state != uint32(windows.WAIT_TIMEOUT) {
			t.Fatalf("process did not stay alive before host kill: state=%d err=%v", state, err)
		}
		processes = append(processes, process)
	}
	if err := host.Process.Kill(); err != nil {
		t.Fatal(err)
	}
	for _, process := range processes {
		if state, err := windows.WaitForSingleObject(process, 3000); err != nil || state != windows.WAIT_OBJECT_0 {
			t.Fatalf("host kill left a live process: state=%d err=%v", state, err)
		}
	}
}

func runJobProbe(role string) error {
	switch role {
	case "host":
		runtimeJob, err := windows.CreateJobObject(nil, nil)
		if err != nil {
			return err
		}
		defer windows.CloseHandle(runtimeJob)
		var limits windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
		limits.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
		if _, err := windows.SetInformationJobObject(runtimeJob, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&limits)), uint32(unsafe.Sizeof(limits))); err != nil {
			return err
		}

		guest := newJobProbe("guest")
		stdin, err := guest.StdinPipe()
		if err != nil {
			return err
		}
		stdout, err := guest.StdoutPipe()
		if err != nil {
			return err
		}
		if err := guest.Start(); err != nil {
			return err
		}
		defer stopJobProbe(guest)
		process, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(guest.Process.Pid))
		if err != nil {
			return err
		}
		err = windows.AssignProcessToJobObject(runtimeJob, process)
		_ = windows.CloseHandle(process)
		if err != nil {
			return fmt.Errorf("assign guest to job: %w", err)
		}
		if err := WriteFrame(stdin, []byte(`{"gate":"open"}`)); err != nil {
			return err
		}
		ready, err := ReadFrame(stdout)
		if err != nil {
			return err
		}
		if err := WriteFrame(os.Stdout, ready); err != nil {
			return err
		}
		_, err = io.Copy(io.Discard, os.Stdin)
		return err
	case "guest":
		gate, err := ReadFrame(os.Stdin)
		if err != nil || string(gate) != `{"gate":"open"}` {
			return errors.New("guest failed to acquire start gate")
		}
		worker := newJobProbe("worker")
		stdout, err := worker.StdoutPipe()
		if err != nil {
			return err
		}
		if err := worker.Start(); err != nil {
			return err
		}
		defer stopJobProbe(worker)
		if _, err := ReadFrame(stdout); err != nil {
			return err
		}
		ready, err := json.Marshal([]int{os.Getpid(), worker.Process.Pid})
		if err != nil {
			return err
		}
		if err := WriteFrame(os.Stdout, ready); err != nil {
			return err
		}
	case "worker":
		if err := WriteFrame(os.Stdout, []byte(`{}`)); err != nil {
			return err
		}
	default:
		return errors.New("invalid test process role")
	}
	// Deliberately ignore parent pipe EOF here. Otherwise closing the pipe on
	// host death could mask a job that does not actually own the descendants.
	// Bound the lifetime even if the job configuration being tested is broken.
	time.Sleep(30 * time.Second)
	return errors.New("test process outlived its host")
}

func newJobProbe(role string) *exec.Cmd {
	cmd := exec.Command(os.Args[0], "-test.run=^TestWindowsJobReapsGatedProcessTree$")
	cmd.Env = append(os.Environ(), probeRole+"="+role)
	cmd.Stderr = os.Stderr
	return cmd
}

func stopJobProbe(cmd *exec.Cmd) {
	_ = cmd.Process.Kill()
	_ = cmd.Wait()
}
