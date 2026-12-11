package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"infinite-canvas/backend/internal/bootstrap"
	"infinite-canvas/backend/internal/buildinfo"
	"infinite-canvas/backend/internal/desktopcontrol"
	"infinite-canvas/backend/internal/desktopstorage"
	"infinite-canvas/backend/internal/mediatools"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm/logger"
)

// The release pipeline must set this with -X main.sidecarBuildID and give the
// same value to the host manifest. The unbundled development pair uses dev.
var sidecarBuildID = "dev"
var desktopDevOrigin string

func main() {
	stdout := os.Stdout
	os.Stdout = os.Stderr
	gin.SetMode(gin.ReleaseMode)
	// Access/recovery logs can contain query parameters or secret headers. Do
	// not write raw requests or SQL to the new desktop diagnostics pipeline.
	gin.DefaultWriter = io.Discard
	gin.DefaultErrorWriter = io.Discard
	logger.Default = logger.Discard
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Args[1:], os.Stdin, stdout); err != nil {
		fmt.Fprintln(os.Stderr, "desktop sidecar: control session failed")
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string, input io.Reader, output io.Writer) error {
	flags := flag.NewFlagSet("desktop-sidecar", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	configRoot := flags.String("config-root", "", "explicit workspace pointer root")
	fixtureTargets := flags.String("fixture-targets", "", "isolated migration target parent")
	resourceRoot := flags.String("resource-root", "", "desktop host installation resources")
	if err := flags.Parse(args); err != nil || flags.NArg() != 0 {
		return errors.New("invalid sidecar arguments")
	}
	if *configRoot != "" {
		clean := filepath.Clean(*configRoot)
		if !filepath.IsAbs(clean) || filepath.Dir(clean) == clean {
			return errors.New("invalid workspace pointer root")
		}
		*configRoot = clean
	}
	if *fixtureTargets != "" {
		if err := checkFixtureScope(*configRoot, *fixtureTargets); err != nil {
			return err
		}
	}
	if *resourceRoot != "" {
		clean := filepath.Clean(*resourceRoot)
		if !filepath.IsAbs(clean) || filepath.Dir(clean) == clean {
			return errors.New("invalid desktop resource root")
		}
		resolved, err := filepath.EvalSymlinks(clean)
		if err != nil {
			return errors.New("desktop resource root unavailable")
		}
		info, err := os.Stat(resolved)
		if err != nil || !info.IsDir() {
			return errors.New("desktop resource root is not a directory")
		}
		*resourceRoot = resolved
		if err := os.Setenv(mediatools.DesktopResourceRootEnv, resolved); err != nil {
			return err
		}
	}
	build := desktopcontrol.Build{AppVersion: buildinfo.Current().Version, BuildID: sidecarBuildID}
	return desktopcontrol.Serve(ctx, input, output, build, func(ctx context.Context, progress func(string) error) (desktopcontrol.Runtime, string, error) {
		runtime, reason, err := startRuntime(ctx, *configRoot, *fixtureTargets, *resourceRoot, progress)
		if desktopDevOrigin != "" && err != nil {
			fmt.Fprintf(os.Stderr, "desktop dev startup (%s): %v\n", reason, err)
		}
		return runtime, reason, err
	})
}

func startRuntime(ctx context.Context, root, fixtureTargets, resourceRoot string, progress func(string) error) (desktopcontrol.Runtime, string, error) {
	const workspaceUnavailable = "workspace_unavailable"
	if err := progress("workspace"); err != nil {
		return nil, workspaceUnavailable, err
	}
	if root == "" {
		var err error
		root, err = desktopstorage.DefaultRoot()
		if err != nil {
			return nil, workspaceUnavailable, err
		}
	}
	journal, err := desktopstorage.LockMigrationJournal(root)
	if err != nil {
		return nil, workspaceUnavailable, err
	}
	defer journal.Close()
	dir, err := journal.Resolve()
	if err != nil {
		return nil, workspaceUnavailable, err
	}
	owner := &sidecarRuntime{root: root, dir: dir, fixtureTargets: fixtureTargets, resourceRoot: resourceRoot}
	if err := owner.checkFixturePath(dir, true); err != nil {
		return nil, workspaceUnavailable, err
	}
	cfg := owner.backendConfig(dir)
	cfg.ExpectedWorkspaceID = journal.WorkspaceID()
	backend, reason, err := openRuntime(ctx, cfg, progress)
	owner.Runtime = backend
	if backend == nil {
		return nil, reason, err
	}
	if err == nil {
		clearMigrationJournal(journal)
	}
	return owner, reason, err
}

func clearMigrationJournal(journal *desktopstorage.MigrationJournal) {
	if err := journal.Clear(); err != nil {
		log.Print("存储迁移日志未能清除，下次启动会重新核对目录指针")
	}
}

func openRuntime(ctx context.Context, cfg bootstrap.Config, progress func(string) error) (*bootstrap.Runtime, string, error) {
	const startFailed = "runtime_start_failed"
	if err := progress("runtime"); err != nil {
		return nil, startFailed, err
	}
	backend, err := bootstrap.Open(ctx, cfg)
	if err != nil {
		return nil, startFailed, err
	}
	reason, err := activateDesktopBackend(ctx, backend, progress)
	return backend, reason, err
}

func desktopBackendConfig(dir string) bootstrap.Config {
	origin := bootstrap.TauriWindowsOrigin
	if sidecarBuildID == "dev" && desktopDevOrigin == bootstrap.TauriWindowsDevOrigin {
		origin = desktopDevOrigin
	}
	return bootstrap.Config{
		DataDir: dir, DesktopOrigin: origin,
		AutoMigrate: true, ShutdownTimeout: desktopcontrol.ShutdownTimeout,
	}
}

func activateDesktopBackend(ctx context.Context, backend *bootstrap.Runtime, progress func(string) error) (string, error) {
	const startFailed = "runtime_start_failed"
	if err := ctx.Err(); err != nil {
		return startFailed, err
	}
	if err := backend.Start(); err != nil {
		return startFailed, err
	}
	if err := progress("recovery"); err != nil {
		return startFailed, err
	}
	recovery, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	if err := backend.WaitDesktopRecovery(recovery); err != nil {
		return "runtime_not_ready", err
	}
	if !backend.Ready() {
		return "runtime_not_ready", errors.New("runtime did not become ready")
	}
	return "", nil
}

type sidecarRuntime struct {
	*bootstrap.Runtime
	root, dir, fixtureTargets string
	resourceRoot              string
}

func (r *sidecarRuntime) withBackend(backend *bootstrap.Runtime, dir string) *sidecarRuntime {
	return &sidecarRuntime{Runtime: backend, root: r.root, dir: dir, fixtureTargets: r.fixtureTargets, resourceRoot: r.resourceRoot}
}

func (r *sidecarRuntime) backendConfig(dir string) bootstrap.Config {
	cfg := desktopBackendConfig(dir)
	cfg.DesktopResourceRoot = r.resourceRoot
	return cfg
}

func (r sidecarRuntime) ReadyPayload() desktopcontrol.ReadyPayload {
	assistant := "unavailable"
	if r.DesktopAssistantReady() {
		assistant = "ready"
	}
	return desktopcontrol.ReadyPayload{
		BaseURL: r.BaseURL(), PID: os.Getpid(), WorkspaceID: r.DesktopWorkspaceID(), Assistant: assistant,
		LaunchToken: r.LaunchToken(), UIBootstrapToken: r.UIBootstrapToken(),
	}
}

func (r sidecarRuntime) ActiveTasks() int64   { return r.DesktopActiveTasks() }
func (r sidecarRuntime) BeginShutdown() error { return r.BeginDesktopShutdown() }
