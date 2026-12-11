package bootstrap

import (
	"errors"
	"strings"
	"time"
)

const TauriWindowsOrigin = "http://tauri.localhost"
const TauriWindowsDevOrigin = "http://127.0.0.1:1420"

type Config struct {
	DataDir             string
	ListenAddr          string
	LaunchToken         string
	AutoMigrate         bool
	ShutdownTimeout     time.Duration
	ExpectedWorkspaceID string
	// DesktopOrigin enables the origin-bound sidecar listener.
	DesktopOrigin       string
	DesktopResourceRoot string
}

func (c Config) resolve() (Config, error) {
	if c.ListenAddr == "" {
		c.ListenAddr = "127.0.0.1:0"
	}
	if c.ShutdownTimeout <= 0 {
		c.ShutdownTimeout = 10 * time.Minute
	}
	if strings.TrimSpace(c.DataDir) == "" {
		return Config{}, errors.New("后端数据目录不能为空")
	}
	if !strings.HasPrefix(c.ListenAddr, "127.0.0.1:") {
		return Config{}, errors.New("桌面运行时只能监听 127.0.0.1")
	}
	if c.DesktopOrigin != "" && c.DesktopOrigin != TauriWindowsOrigin && c.DesktopOrigin != TauriWindowsDevOrigin {
		return Config{}, errors.New("unsupported native desktop origin")
	}
	return c, nil
}
