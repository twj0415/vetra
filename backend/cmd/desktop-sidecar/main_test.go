package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"image"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"infinite-canvas/backend/internal/bootstrap"
	"infinite-canvas/backend/internal/database"
	"infinite-canvas/backend/internal/desktopcontrol"
	"infinite-canvas/backend/internal/desktopstorage"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/referencestorage"
	"infinite-canvas/backend/internal/workspace"
)

const instanceID = "34567890123456789012345678901234"

func buildTestSidecar(t *testing.T) string {
	t.Helper()
	binary := filepath.Join(t.TempDir(), "vetra-sidecar.exe")
	ctx, cancel := context.WithTimeout(t.Context(), 90*time.Second)
	defer cancel()
	build := exec.CommandContext(ctx, "go", "build", "-o", binary, ".")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("build sidecar: %v\n%s", err, out)
	}
	return binary
}

func TestSidecarExecutable(t *testing.T) {
	binary := buildTestSidecar(t)
	t.Run("inherits existing desktop workspace", func(t *testing.T) {
		verifyDesktopWorkspaceInheritance(t, binary)
	})
	t.Run("recovers a recorded storage migration", func(t *testing.T) {
		verifyStorageRecovery(t, binary)
	})
	t.Run("invalid build does not open workspace", func(t *testing.T) {
		root := filepath.Join(t.TempDir(), "unused")
		child := startChild(t, binary, root)
		child.send(t, strings.Replace(hello, `"buildId":"dev"`, `"buildId":"other"`, 1))
		child.finish(t, false)
		if _, err := os.Stat(root); !os.IsNotExist(err) {
			t.Fatalf("workspace opened before a valid handshake: %v", err)
		}
	})
	t.Run("broken storage pointer fails closed", func(t *testing.T) {
		root := t.TempDir()
		missing := filepath.Join(root, "missing")
		pointer, _ := json.Marshal(map[string]string{"dataDir": missing})
		if err := os.WriteFile(filepath.Join(root, "storage-location.json"), pointer, 0600); err != nil {
			t.Fatal(err)
		}
		child := startChild(t, binary, root)
		child.send(t, hello)
		if child.read(t).Kind != "helloAck" || child.read(t).Event != "startupProgress" {
			t.Fatal("bad startup sequence")
		}
		failure := child.read(t)
		if failure.Event != "startupFailed" || !bytes.Contains(failure.Payload, []byte("workspace_unavailable")) {
			t.Fatal("missing startup failure reason")
		}
		child.finish(t, false)
		for _, path := range []string{missing, filepath.Join(root, "vetra.db")} {
			if _, err := os.Stat(path); !os.IsNotExist(err) {
				t.Fatalf("missing workspace silently recreated: %v", err)
			}
		}
	})
	t.Run("save drain and reopen", func(t *testing.T) {
		root := t.TempDir()
		first := startChild(t, binary, root)
		first.ready(t)
		if description := first.request(t, "1", "runtime.describe", `{}`); !description.OK || !bytes.Contains(description.Payload, []byte(`"state":"ready"`)) || bytes.Contains(description.Payload, []byte(first.launch)) || bytes.Contains(description.Payload, []byte(first.ui)) {
			t.Fatal("describe did not return a redacted ready state")
		}
		conflict := startChild(t, binary, root)
		conflict.send(t, hello)
		for _, want := range []string{"", "startupProgress", "startupProgress", "startupFailed"} {
			if got := conflict.read(t).Event; got != want {
				t.Fatalf("workspace lock contender event = %q, want %q", got, want)
			}
		}
		conflict.finish(t, false)
		first.http(t, "POST", "/projects", `{"name":"P1 fixture"}`, "", "http://tauri.localhost", "", 403)
		first.http(t, "POST", "/projects", `{"name":"P1 fixture"}`, first.launch, "http://other.localhost", "", 403)
		first.http(t, "POST", "/projects", `{"name":"P1 fixture"}`, first.launch, "http://tauri.localhost", "localhost", 403)
		first.http(t, "GET", "/ops", "", first.launch, "http://tauri.localhost", "", 403)
		first.http(t, "POST", "/assistant/ui-session", `{}`, first.launch, "http://tauri.localhost", "", 403)
		first.http(t, "POST", "/assistant/ui-session", `{}`, first.launch, "http://tauri.localhost", "", 200, first.ui)
		verifyReferenceStorage(t, first, root)
		var created struct {
			Data struct{ Project struct{ ID string } }
		}
		body := first.http(t, "POST", "/projects", `{"name":"P1 fixture"}`, first.launch, "http://tauri.localhost", "", 200)
		if err := json.Unmarshal(body, &created); err != nil || created.Data.Project.ID == "" {
			t.Fatal("project write did not return an ID")
		}
		if bad := first.request(t, "2", "runtime.shutdown", `{"preparationId":"`+instanceID+`"}`); bad.OK || !strings.Contains(string(bad.Error), "shutdown_not_prepared") {
			t.Fatal("unprepared shutdown was not rejected")
		}
		prepared := first.request(t, "3", "runtime.prepareShutdown", `{}`)
		retry := first.request(t, "4", "runtime.prepareShutdown", `{}`)
		if !prepared.OK || !retry.OK || !bytes.Equal(prepared.Payload, retry.Payload) {
			t.Fatal("repeated preparation did not reuse receipt")
		}
		first.http(t, "POST", "/projects", `{"name":"must not save"}`, first.launch, "http://tauri.localhost", "", 503)
		var receipt struct{ PreparationID string }
		if err := json.Unmarshal(prepared.Payload, &receipt); err != nil || receipt.PreparationID == "" {
			t.Fatal("missing preparation receipt")
		}
		if result := first.request(t, "5", "runtime.shutdown", `{"preparationId":"`+receipt.PreparationID+`"}`); !result.OK {
			t.Fatal("shutdown did not complete")
		}
		first.finish(t, true)
		second := startChild(t, binary, root)
		second.ready(t)
		if second.launch == first.launch || second.workspace != first.workspace {
			t.Fatal("reopen must preserve workspace and rotate credentials")
		}
		second.http(t, "GET", "/projects/"+created.Data.Project.ID, "", first.launch, "http://tauri.localhost", "", 403)
		if body := second.http(t, "GET", "/projects/"+created.Data.Project.ID, "", second.launch, "http://tauri.localhost", "", 200); !bytes.Contains(body, []byte("P1 fixture")) {
			t.Fatal("project was not persisted")
		}
		_ = second.in.Close()
		second.finish(t, true)
		third := startChild(t, binary, root)
		third.ready(t)
		third.send(t, `{"kind":"request","protocolVersion":1,"instanceId":"`+instanceID+`","epoch":2,"requestId":"1","method":"runtime.describe","timeoutMs":10000,"payload":{}}`)
		third.finish(t, false)
	})
}

func verifyDesktopWorkspaceInheritance(t *testing.T, binary string) {
	t.Helper()
	t.Setenv("VETRA_AGENT_MAX_REQUESTS", "0")
	root, dataDir := t.TempDir(), t.TempDir()
	if err := desktopstorage.Save(root, dataDir, ""); err != nil {
		t.Fatal(err)
	}
	legacy, err := bootstrap.Open(t.Context(), bootstrap.Config{
		DataDir: dataDir, AutoMigrate: true,
		ShutdownTimeout: desktopcontrol.ShutdownTimeout,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = closeStorageRuntime(legacy) })
	if err := legacy.Start(); err != nil {
		t.Fatal(err)
	}
	legacyClient := childProcess{base: legacy.BaseURL(), launch: legacy.LaunchToken()}
	var created struct {
		Data struct{ Project struct{ ID string } }
	}
	project := legacyClient.http(t, "POST", "/projects", `{"name":"P5 inherited project"}`, legacyClient.launch, "", "", 200)
	if err := json.Unmarshal(project, &created); err != nil || created.Data.Project.ID == "" {
		t.Fatal("could not create the project fixture")
	}
	var picture, form bytes.Buffer
	if err := png.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 16, 16))); err != nil {
		t.Fatal(err)
	}
	writer := multipart.NewWriter(&form)
	part, err := writer.CreateFormFile("file", "inherited.png")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(picture.Bytes()); err != nil {
		t.Fatal(err)
	}
	if err := writer.WriteField("kind", "image"); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/resources", &form)
	request.Header.Set("Content-Type", writer.FormDataContentType())
	request.Header.Set("X-Desktop-Token", legacy.LaunchToken())
	upload := httptest.NewRecorder()
	legacy.Handler().ServeHTTP(upload, request)
	var uploaded struct {
		Data struct{ Resource struct{ ID string } }
	}
	if err := json.Unmarshal(upload.Body.Bytes(), &uploaded); upload.Code != 200 || err != nil || uploaded.Data.Resource.ID == "" {
		t.Fatalf("could not create the resource fixture: HTTP %d", upload.Code)
	}
	providers, err := workspace.NewProviderConfig(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	const secret = "p5-synthetic-model-credential"
	if err := providers.SaveLocalModelConfig([]byte(`{"channels":[{"id":"fixture","apiKey":"` + secret + `"}]}`)); err != nil {
		t.Fatal(err)
	}
	const draftPayload = `[["test-draft","synthetic draft"]]`
	snapshot, err := json.Marshal(desktopstorage.BrowserSnapshot{
		SnapshotVersion: 1, SourceAppVersion: "fixture", SourceScope: legacy.DesktopWorkspaceID(),
		Collections: []desktopstorage.BrowserCollection{{
			Name: "canvas-drafts", Count: 1, Payload: draftPayload, Checksum: fmt.Sprintf("%x", sha256.Sum256([]byte(draftPayload))),
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dataDir, ".desktop-browser-snapshot.json"), snapshot, 0600); err != nil {
		t.Fatal(err)
	}
	snapshotID := fmt.Sprintf("%x", sha256.Sum256(snapshot))
	files := []string{workspace.LocalProviderConfigFile, ".settings-key"}
	before := make(map[string][]byte, len(files))
	for _, name := range files {
		value, err := os.ReadFile(filepath.Join(dataDir, name))
		if err != nil || len(value) == 0 || bytes.Contains(value, []byte(secret)) {
			t.Fatalf("invalid encrypted fixture file %s: %v", name, err)
		}
		before[name] = value
	}
	if err := closeStorageRuntime(legacy); err != nil {
		t.Fatal(err)
	}
	tasks := seedInheritedTaskHistory(t, dataDir, legacy.DesktopWorkspaceID(), created.Data.Project.ID)

	next := startChild(t, binary, root)
	next.ready(t)
	if next.workspace != legacy.DesktopWorkspaceID() {
		t.Fatal("workspace owner changed")
	}
	const origin = bootstrap.TauriWindowsOrigin
	if got := next.http(t, "GET", "/projects/"+created.Data.Project.ID, "", next.launch, origin, "", 200); !bytes.Contains(got, []byte("P5 inherited project")) {
		t.Fatal("existing project is unavailable")
	}
	if got := next.http(t, "GET", "/resources/"+uploaded.Data.Resource.ID+"/file", "", next.launch, origin, "", 200); !bytes.Equal(got, picture.Bytes()) {
		t.Fatal("existing resource bytes changed")
	}
	verifyInheritedTaskHistory(t, next, origin, tasks)
	_ = next.in.Close()
	next.finish(t, true)
	if loaded, err := providers.ReadLocalModelConfig(); err != nil || !bytes.Contains(loaded, []byte(secret)) {
		t.Fatalf("existing credential could not be decrypted: %v", err)
	}
	for _, name := range files {
		if got, err := os.ReadFile(filepath.Join(dataDir, name)); err != nil || !bytes.Equal(got, before[name]) {
			t.Fatalf("sidecar changed existing file %s: %v", name, err)
		}
	}
	if got, err := desktopstorage.Resolve(root); err != nil || got != dataDir {
		t.Fatalf("existing location pointer changed: %v", err)
	}

	backupDir := filepath.Join(t.TempDir(), "recovery copy")
	if err := desktopstorage.CopyClosedWorkspace(t.Context(), dataDir, backupDir); err != nil {
		t.Fatal(err)
	}
	backup, err := bootstrap.Open(t.Context(), bootstrap.Config{
		DataDir: backupDir, ExpectedWorkspaceID: next.workspace,
		ShutdownTimeout: desktopcontrol.ShutdownTimeout,
	})
	if err != nil {
		t.Fatalf("previous desktop profile could not reopen the copied workspace: %v", err)
	}
	t.Cleanup(func() { _ = closeStorageRuntime(backup) })
	if err := backup.Start(); err != nil {
		t.Fatal(err)
	}
	backupClient := childProcess{base: backup.BaseURL(), launch: backup.LaunchToken()}
	if got := backupClient.http(t, "GET", "/projects/"+created.Data.Project.ID, "", backupClient.launch, "", "", 200); !bytes.Contains(got, []byte("P5 inherited project")) {
		t.Fatal("recovered workspace did not contain its project")
	}
	if got := backupClient.http(t, "GET", "/resources/"+uploaded.Data.Resource.ID+"/file", "", backupClient.launch, "", "", 200); !bytes.Equal(got, picture.Bytes()) {
		t.Fatal("recovered workspace did not contain the original resource bytes")
	}
	verifyInheritedTaskHistory(t, &backupClient, "", tasks)
	backupProviders, err := workspace.NewProviderConfig(backupDir)
	if err != nil {
		t.Fatal(err)
	}
	if loaded, err := backupProviders.ReadLocalModelConfig(); err != nil || !bytes.Contains(loaded, []byte(secret)) {
		t.Fatalf("recovered credentials could not be decrypted: %v", err)
	}
	pending, err := desktopstorage.NewBrowserSnapshots(backupDir, backup.DesktopWorkspaceID()).Pending()
	if err != nil || pending == nil || pending.Receipt.SnapshotID != snapshotID || pending.Snapshot.Collections[0].Payload != draftPayload {
		t.Fatalf("recovered workspace did not contain the staged browser draft: %v", err)
	}
}

func seedInheritedTaskHistory(t *testing.T, dir, scope, project string) []model.Task {
	t.Helper()
	db, err := database.Open(database.Config{DataDir: dir, RequireExisting: true})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	defer sqlDB.Close()
	var tasks []model.Task
	now := time.Now().UTC()
	for _, status := range []model.TaskStatus{model.TaskStatusSucceeded, model.TaskStatusFailed, model.TaskStatusCancelled} {
		tasks = append(tasks, model.Task{
			ID: "fixture-" + string(status), UserID: scope, ProjectID: project, Type: "image_generation",
			Status: status, Prompt: "fixture task history", InputJSON: "{}", ResultJSON: "{}", CompletedAt: &now,
		})
	}
	if err := db.Create(&tasks).Error; err != nil {
		t.Fatal(err)
	}
	return tasks
}

func verifyInheritedTaskHistory(t *testing.T, process *childProcess, origin string, tasks []model.Task) {
	t.Helper()
	for _, want := range tasks {
		body := process.http(t, "GET", "/tasks/"+want.ID, "", process.launch, origin, "", 200)
		var result struct{ Data model.Task }
		if err := json.Unmarshal(body, &result); err != nil {
			t.Fatal(err)
		}
		got := result.Data
		if got.ID != want.ID || got.Status != want.Status || got.ProjectID != want.ProjectID || got.Prompt != want.Prompt ||
			got.CompletedAt == nil || !got.CompletedAt.Equal(*want.CompletedAt) {
			t.Fatalf("task %s did not retain its identity, status and history", want.ID)
		}
	}
}

func verifyReferenceStorage(t *testing.T, child *childProcess, dir string) {
	t.Helper()
	const path = "/desktop/reference-storage"
	const origin = "http://tauri.localhost"
	const secret = "synthetic-fixture-secret"
	child.http(t, "GET", path, "", "", origin, "", 403)
	child.http(t, "GET", path, "", child.launch, "", "", 403)
	child.http(t, "PUT", path, "null", child.launch, origin, "", 400)
	child.http(t, "PUT", path, `{}`+strings.Repeat(" ", 32<<10), child.launch, origin, "", 400)
	child.http(t, "POST", path+"/uploads", `{"resourceIds":[]}`, child.launch, origin, "", 422)
	child.http(t, "POST", path+"/uploads", `{"resourceIds":["../vetra.db"]}`, child.launch, origin, "", 422)
	child.http(t, "POST", path+"/test", `{}`, child.launch, origin, "", 422)
	assertPublic := func(body []byte) {
		t.Helper()
		if !bytes.Contains(body, []byte(`"hasSecret":true`)) || bytes.Contains(body, []byte(secret)) || bytes.Contains(body, []byte(`"secretAccessKey"`)) {
			t.Fatal("reference storage response did not preserve the public credential contract")
		}
	}
	assertPublic(child.http(t, "PUT", path, `{"accessKeyId":"fixture-user","secretAccessKey":"`+secret+`"}`, child.launch, origin, "", 200))
	assertPublic(child.http(t, "PUT", path, `{"accessKeyId":"fixture-user"}`, child.launch, origin, "", 200))
	assertPublic(child.http(t, "GET", path, "", child.launch, origin, "", 200))
	file, err := os.ReadFile(filepath.Join(dir, "reference-storage.json"))
	if err != nil || bytes.Contains(file, []byte(secret)) {
		t.Fatalf("reference storage config is missing or contains a plaintext secret: %v", err)
	}
	config, err := referencestorage.Load(dir)
	if err != nil || config.SecretAccessKey != secret {
		t.Fatalf("omitted secret was not retained as encrypted workspace data: %v", err)
	}
}

const hello = `{"kind":"hello","protocolVersion":1,"instanceId":"` + instanceID + `","epoch":1,"appVersion":"dev","buildId":"dev","payload":{"mode":"desktop"}}`

type reply struct {
	Kind, Event, RequestID string
	OK                     bool
	Payload, Error         json.RawMessage
}

type childProcess struct {
	cmd                         *exec.Cmd
	in                          io.WriteCloser
	out                         io.ReadCloser
	err                         bytes.Buffer
	base, launch, workspace, ui string
}

func startChild(t *testing.T, binary, root string) *childProcess {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	c := &childProcess{cmd: exec.CommandContext(ctx, binary, "--config-root", root)}
	c.cmd.Env = append(os.Environ(), "VETRA_AGENT_MAX_REQUESTS=0", "CANVAS_DESKTOP_LAUNCH_TOKEN=ignored_fixture_env_token")
	c.cmd.Stderr, c.cmd.WaitDelay = &c.err, time.Second
	var err error
	if c.in, err = c.cmd.StdinPipe(); err != nil {
		cancel()
		t.Fatal(err)
	}
	if c.out, err = c.cmd.StdoutPipe(); err != nil {
		cancel()
		t.Fatal(err)
	}
	if err := c.cmd.Start(); err != nil {
		cancel()
		t.Fatal(err)
	}
	t.Cleanup(func() { cancel(); _ = c.cmd.Wait() })
	return c
}

func (c *childProcess) finish(t *testing.T, success bool) {
	t.Helper()
	if err := c.cmd.Wait(); (err == nil) != success {
		t.Fatalf("unexpected sidecar exit: %v", err)
	}
	if c.launch != "" && (strings.Contains(c.err.String(), c.launch) || strings.Contains(c.err.String(), c.ui)) {
		t.Fatal("session credentials appeared on stderr")
	}
}

func (c *childProcess) send(t *testing.T, body string) {
	t.Helper()
	if err := desktopcontrol.WriteFrame(c.in, []byte(body)); err != nil {
		t.Fatal(err)
	}
}

func (c *childProcess) read(t *testing.T) reply {
	t.Helper()
	frame, err := desktopcontrol.ReadFrame(c.out)
	if err != nil {
		t.Fatalf("sidecar frame: %v", err)
	}
	var result reply
	if json.Unmarshal(frame, &result) != nil {
		t.Fatal("invalid response")
	}
	return result
}

func (c *childProcess) request(t *testing.T, id, method, payload string) reply {
	t.Helper()
	c.send(t, `{"kind":"request","protocolVersion":1,"instanceId":"`+instanceID+`","epoch":1,"requestId":"`+id+`","method":"`+method+`","timeoutMs":10000,"payload":`+payload+`}`)
	res := c.read(t)
	if res.Kind != "response" || res.RequestID != id {
		t.Fatal("uncorrelated response")
	}
	return res
}

func (c *childProcess) ready(t *testing.T) {
	t.Helper()
	c.send(t, hello)
	if c.read(t).Kind != "helloAck" {
		t.Fatal("expected hello acknowledgment")
	}
	for i := 0; i < 3; i++ {
		if c.read(t).Event != "startupProgress" {
			t.Fatal("expected startup progress")
		}
	}
	res := c.read(t)
	var ready desktopcontrol.ReadyPayload
	if res.Event != "runtimeReady" || json.Unmarshal(res.Payload, &ready) != nil || ready.PID != c.cmd.Process.Pid || ready.LaunchToken == ready.UIBootstrapToken || len(ready.LaunchToken) != 64 || len(ready.UIBootstrapToken) != 64 {
		t.Fatal("invalid runtime ready identity")
	}
	c.base, c.launch, c.workspace, c.ui = ready.BaseURL, ready.LaunchToken, ready.WorkspaceID, ready.UIBootstrapToken
}

func (c *childProcess) http(t *testing.T, method, path, body, token, origin, host string, status int, bootstrap ...string) []byte {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Host = host
	if origin != "" {
		req.Header.Set("Origin", origin)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Desktop-Token", token)
	if len(bootstrap) > 0 {
		req.Header.Set("X-vetra-UI-Bootstrap", bootstrap[0])
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != status {
		t.Fatalf("%s %s got status %d, want %d", method, path, res.StatusCode, status)
	}
	result, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return result
}
