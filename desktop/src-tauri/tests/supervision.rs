#![cfg(all(windows, feature = "test-support"))]

use std::{
    fs,
    io::{Read, Write},
    net::TcpStream,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    path::{Path, PathBuf},
    process::Stdio,
    sync::Arc,
    time::Duration,
};

use serde_json::Value;
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::Command,
    time::timeout,
};
use vetra_desktop::{
    Build, ExportItem, ExportItemState, Failure, Launch, Ready, Status, Supervisor, Timing,
};
use windows_sys::Win32::{
    Foundation::WAIT_OBJECT_0,
    System::Threading::{
        OpenProcess, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE, TerminateProcess, WaitForSingleObject,
    },
};

const LIMIT: Duration = Duration::from_secs(15);

#[tokio::test]
async fn go_save_reopen_lock_and_both_crash_paths() {
    let files = Scratch::new();
    let go = files.0.join("vetra-sidecar.exe");
    let backend = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../backend");
    let output = timeout(
        Duration::from_secs(120),
        Command::new("go")
            .current_dir(backend)
            .env("GOTMPDIR", &files.0)
            .env("TMP", &files.0)
            .env("TEMP", &files.0)
            .args(["build", "-o"])
            .arg(&go)
            .arg("./cmd/desktop-sidecar")
            .kill_on_drop(true)
            .output(),
    )
    .await
    .unwrap()
    .unwrap();
    assert!(
        output.status.success(),
        "Go sidecar build failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    let root = files.0.join("workspace with spaces");
    fs::create_dir(&root).unwrap();
    let first = start(&go, &root, 1, Timing::default());
    let ready = wait_ready(&first).await;
    let duplicate = start(&go, &root, 2, Timing::default());
    expect_failed(&duplicate, Failure::RuntimeStartFailed).await;
    let created = request(
        &ready,
        "POST",
        "/projects",
        r#"{"name":"P2 fixture"}"#,
        ready.launch_token(),
        200,
    );
    let id = created["data"]["project"]["id"]
        .as_str()
        .expect("project ID");
    let project = format!("/projects/{id}");
    verify_export_batch(&first, &ready, &files.0).await;
    let (stop, again) = tokio::join!(first.shutdown(), first.shutdown());
    assert!(matches!((stop, again), (Status::Stopped, Status::Stopped)));

    let second = start(&go, &root, 3, Timing::default());
    let reopened = wait_ready(&second).await;
    assert_eq!(ready.workspace_id, reopened.workspace_id);
    request(&reopened, "GET", &project, "", ready.launch_token(), 403);
    let item = request(&reopened, "GET", &project, "", reopened.launch_token(), 200);
    assert!(item.to_string().contains("P2 fixture"));
    let go_process = Process::open(reopened.pid);
    go_process.kill();
    expect_failed(&second, Failure::ChildExited).await;
    go_process.expect_exited();

    let (mut host, go_process) = start_external_host(&go, &root).await;
    host.kill().await.unwrap();
    go_process.expect_exited();
    let final_run = start(&go, &root, 4, Timing::default());
    let final_ready = wait_ready(&final_run).await;
    let item = request(
        &final_ready,
        "GET",
        &project,
        "",
        final_ready.launch_token(),
        200,
    );
    assert!(item.to_string().contains("P2 fixture"));
    assert!(matches!(final_run.shutdown().await, Status::Stopped));
}

async fn verify_export_batch(owner: &Supervisor, ready: &Ready, root: &Path) {
    let boundary = "vetra-fixture-boundary";
    let payload =
        include_bytes!("../../../backend/internal/playback/testdata/qa-grok-imagine-720square.mp4");
    let mut body = format!("--{boundary}\r\nContent-Disposition: form-data; name=\"kind\"\r\n\r\nvideo\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"source.mp4\"\r\nContent-Type: video/mp4\r\n\r\n").into_bytes();
    body.extend_from_slice(payload);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    let uploaded = request_bytes(
        ready,
        "POST",
        "/resources",
        &body,
        &format!("multipart/form-data; boundary={boundary}"),
        ready.launch_token(),
        200,
    );
    let id = uploaded["data"]["resource"]["id"]
        .as_str()
        .expect("resource id");
    let path = owner
        .resolve_owned_resource_for_reveal(ready.epoch, id)
        .await
        .unwrap();
    assert_eq!(fs::read(path).unwrap(), payload);
    for invalid in ["nonexistent-resource", "../source.mp4"] {
        assert_eq!(
            owner
                .resolve_owned_resource_for_reveal(ready.epoch, invalid)
                .await,
            Err("resource_unavailable")
        );
    }
    assert_eq!(
        owner
            .resolve_owned_resource_for_reveal(ready.epoch - 1, id)
            .await,
        Err("reveal_not_started")
    );
    let directory = root.join("exports");
    fs::create_dir(&directory).unwrap();
    let directory = dunce::canonicalize(directory).unwrap();
    fs::write(directory.join("first.mp4"), b"keep me").unwrap();
    let items = [
        ExportItem {
            resource_id: id.into(),
            file_name: "first.mp4".into(),
        },
        ExportItem {
            resource_id: id.into(),
            file_name: "first.mp4".into(),
        },
        ExportItem {
            resource_id: "nonexistent-resource".into(),
            file_name: "missing.mp4".into(),
        },
        ExportItem {
            resource_id: id.into(),
            file_name: "saved.mp4".into(),
        },
        ExportItem {
            resource_id: id.into(),
            file_name: "../escape.mp4".into(),
        },
    ];
    assert_eq!(
        owner
            .export_owned_batch(ready.epoch - 1, directory.to_str().unwrap(), &items)
            .await,
        Err("export_not_started")
    );
    let result = owner
        .export_owned_batch(ready.epoch, directory.to_str().unwrap(), &items)
        .await
        .unwrap();
    assert_eq!(
        result,
        [
            ExportItemState::Saved,
            ExportItemState::Saved,
            ExportItemState::ResourceUnavailable,
            ExportItemState::Saved,
            ExportItemState::DestinationInvalid
        ]
    );
    assert_eq!(fs::read(directory.join("first.mp4")).unwrap(), b"keep me");
    assert_eq!(fs::read(directory.join("first (2).mp4")).unwrap(), payload);
    assert_eq!(fs::read(directory.join("first (3).mp4")).unwrap(), payload);
    assert_eq!(fs::read(directory.join("saved.mp4")).unwrap(), payload);
    assert!(!root.join("escape.mp4").exists());
    assert_eq!(fs::read_dir(directory).unwrap().count(), 4);
}

#[tokio::test]
async fn recovery_reaps_each_job_and_stops_after_three_restarts() {
    let files = Scratch::new();
    let root = files.mode("descendant");
    let owner = start_recovering(&root);
    for epoch in 1..=4 {
        let ready = ready_at(&owner, epoch).await;
        let guest = Process::open(ready.pid);
        let descendant = worker(&root);
        tokio::time::sleep(Duration::from_millis(100)).await;
        guest.kill();
        wait_for(&owner, |status| {
            matches!(status, Status::Recovering | Status::Failed { .. })
        })
        .await;
        guest.expect_exited();
        descendant.expect_exited();
    }
    expect_failed(&owner, Failure::RestartLimit).await;
}

#[tokio::test]
async fn shutdown_interrupts_the_restart_backoff() {
    let files = Scratch::new();
    let root = files.mode("descendant");
    let owner = start_recovering(&root);
    let ready = ready_at(&owner, 1).await;
    let guest = Process::open(ready.pid);
    let descendant = worker(&root);
    guest.kill();
    wait_for(&owner, |status| matches!(status, Status::Recovering)).await;
    assert!(matches!(owner.shutdown().await, Status::Stopped));
    guest.expect_exited();
    descendant.expect_exited();
}

#[tokio::test]
async fn shutdown_during_startup_allows_cleanup_and_reaps_unresponsive_peer() {
    let files = Scratch::new();
    let root = files.mode("startup-cleanup");
    let owner = start_recovering(&root);
    wait_for(&owner, |status| matches!(status, Status::Starting(Some(_)))).await;
    assert!(root.join("runtime-marker").is_file());
    assert!(matches!(owner.shutdown().await, Status::Stopped));
    assert!(!root.join("runtime-marker").exists());

    let blocked = files.mode("no-ready");
    let owner = Supervisor::start_recovering(Launch {
        fixture_targets: None,
        binary: fixture().into(),
        config_root: blocked.clone(),
        resource_root: None,
        build: Build {
            app_version: "dev".into(),
            build_id: "dev".into(),
        },
        epoch: 1,
        timing: Timing {
            drain: Duration::from_millis(300),
            ..Timing::default()
        },
    });
    let child = timeout(LIMIT, async {
        loop {
            if let Ok(pid) = fs::read_to_string(blocked.join("guest-pid"))
                && let Ok(pid) = pid.parse()
            {
                break Process::open(pid);
            }
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
    })
    .await
    .unwrap();
    assert_failed(owner.shutdown().await, Failure::ShutdownTimeout);
    child.expect_exited();
}

fn start_recovering(root: &Path) -> Supervisor {
    Supervisor::start_recovering(Launch {
        fixture_targets: None,
        binary: fixture().into(),
        config_root: root.into(),
        resource_root: None,
        build: Build {
            app_version: "dev".into(),
            build_id: "dev".into(),
        },
        epoch: 1,
        timing: Timing {
            reap: Duration::from_millis(75),
            ..Timing::default()
        },
    })
}

async fn ready_at(owner: &Supervisor, epoch: u32) -> Arc<Ready> {
    match wait_for(owner, |status| {
        matches!(status, Status::Ready(ready) if ready.epoch == epoch)
            || matches!(status, Status::Failed { .. })
    })
    .await
    {
        Status::Ready(ready) => ready,
        Status::Failed { reason, .. } => panic!("restart failed: {reason:?}"),
        _ => unreachable!(),
    }
}

#[tokio::test]
async fn deadlines_and_protocol_faults_are_terminal() {
    let files = Scratch::new();
    let timing = Timing {
        handshake: Duration::from_secs(2),
        startup: Duration::from_millis(500),
        drain: Duration::from_millis(500),
        reap: Duration::from_secs(3),
    };
    let peer = fixture();
    for (mode, reason) in [
        ("no-ack", Failure::HandshakeTimeout),
        ("no-ready", Failure::StartupTimeout),
        ("wrong-epoch", Failure::Protocol),
        ("half-frame", Failure::Protocol),
    ] {
        let root = files.mode(mode);
        let host = start(peer, &root, 1, timing);
        expect_failed(&host, reason).await;
        if mode == "no-ack" {
            assert!(
                root.join("guest-pid").is_file(),
                "peer never reached the handshake gate"
            );
        }
    }
    for (mode, reason) in [
        ("stalled-drain", Failure::ShutdownTimeout),
        ("ack-no-exit", Failure::ShutdownTimeout),
        ("wrong-reply-id", Failure::ShutdownUnknown),
    ] {
        let root = files.mode(mode);
        let host = start(peer, &root, 1, timing);
        let go_process = Process::open(wait_ready(&host).await.pid);
        let descendant = worker(&root);
        let status = timeout(LIMIT, host.shutdown()).await.unwrap();
        assert_failed(status, reason);
        go_process.expect_exited();
        descendant.expect_exited();
    }
}

#[tokio::test]
async fn killed_rust_host_reaps_a_descendant_that_ignores_eof() {
    let files = Scratch::new();
    let root = files.mode("descendant");
    let (mut host, guest) = start_external_host(fixture(), &root).await;
    let child = worker(&root);
    host.kill().await.unwrap();
    guest.expect_exited();
    child.expect_exited();
}

fn fixture() -> &'static Path {
    Path::new(env!("CARGO_BIN_EXE_vetra-supervisor-fixture"))
}

fn start(binary: &Path, root: &Path, epoch: u32, timing: Timing) -> Supervisor {
    Supervisor::start_isolated(Launch {
        fixture_targets: None,
        binary: binary.into(),
        config_root: root.into(),
        resource_root: None,
        build: Build {
            app_version: "dev".into(),
            build_id: "dev".into(),
        },
        epoch,
        timing,
    })
}

async fn wait_ready(owner: &Supervisor) -> Arc<Ready> {
    match wait_for(owner, |state| !matches!(state, Status::Starting(_))).await {
        Status::Ready(ready) => ready,
        Status::Failed { reason, .. } => panic!("startup failed: {reason:?}"),
        other => panic!("expected ready, got {}", other.label()),
    }
}

async fn wait_for(owner: &Supervisor, pred: impl Fn(&Status) -> bool) -> Status {
    let mut state = owner.subscribe();
    timeout(LIMIT, async {
        loop {
            let current = state.borrow_and_update().clone();
            if pred(&current) {
                return current;
            }
            state
                .changed()
                .await
                .expect("supervisor stopped without a terminal state");
        }
    })
    .await
    .expect("supervisor state timeout")
}

async fn expect_failed(owner: &Supervisor, reason: Failure) {
    assert_failed(
        wait_for(owner, |s| {
            matches!(s, Status::Failed { .. } | Status::Stopped)
        })
        .await,
        reason,
    );
}

fn assert_failed(status: Status, expected: Failure) {
    match status {
        Status::Failed {
            reason,
            exit_confirmed,
        } => {
            assert_eq!(reason, expected);
            assert!(exit_confirmed, "process tree cleanup unconfirmed");
        }
        other => panic!("expected failure, got {}", other.label()),
    }
}

async fn start_external_host(binary: &Path, root: &Path) -> (tokio::process::Child, Process) {
    let mut host = Command::new(fixture())
        .arg("--supervise")
        .arg(binary)
        .arg(root)
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut pid = String::new();
    timeout(
        LIMIT,
        BufReader::new(host.stdout.take().unwrap()).read_line(&mut pid),
    )
    .await
    .unwrap()
    .unwrap();
    (host, Process::open(pid.trim().parse().expect("guest PID")))
}

fn worker(root: &Path) -> Process {
    Process::open(
        fs::read_to_string(root.join("worker-pid"))
            .unwrap()
            .parse()
            .unwrap(),
    )
}

struct Process(OwnedHandle);

impl Process {
    fn open(pid: u32) -> Self {
        // SAFETY: a successful call transfers the opened handle to this test.
        let handle = unsafe { OpenProcess(PROCESS_SYNCHRONIZE | PROCESS_TERMINATE, 0, pid) };
        assert!(!handle.is_null(), "cannot observe live process {pid}");
        let process = Self(unsafe { OwnedHandle::from_raw_handle(handle) });
        assert_ne!(
            unsafe { WaitForSingleObject(process.0.as_raw_handle(), 0) },
            WAIT_OBJECT_0
        );
        process
    }

    fn kill(&self) {
        assert_ne!(unsafe { TerminateProcess(self.0.as_raw_handle(), 9) }, 0);
    }

    fn expect_exited(&self) {
        assert_eq!(
            unsafe { WaitForSingleObject(self.0.as_raw_handle(), 3000) },
            WAIT_OBJECT_0
        );
    }
}

fn request(ready: &Ready, method: &str, path: &str, body: &str, token: &str, want: u16) -> Value {
    request_bytes(
        ready,
        method,
        path,
        body.as_bytes(),
        "application/json",
        token,
        want,
    )
}

fn request_bytes(
    ready: &Ready,
    method: &str,
    path: &str,
    body: &[u8],
    content_type: &str,
    token: &str,
    want: u16,
) -> Value {
    let address = ready
        .base_url()
        .strip_prefix("http://")
        .unwrap()
        .strip_suffix("/api")
        .unwrap();
    let mut socket = TcpStream::connect(address).unwrap();
    socket
        .set_read_timeout(Some(Duration::from_secs(4)))
        .unwrap();
    write!(socket, "{method} /api{path} HTTP/1.0\r\nHost: {address}\r\nOrigin: http://tauri.localhost\r\nX-Desktop-Token: {token}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\n\r\n", body.len()).unwrap();
    socket.write_all(body).unwrap();
    let mut raw = String::new();
    socket.read_to_string(&mut raw).unwrap();
    let (head, body) = raw.split_once("\r\n\r\n").unwrap();
    assert_eq!(
        head.split_whitespace()
            .nth(1)
            .unwrap()
            .parse::<u16>()
            .unwrap(),
        want
    );
    serde_json::from_str(body).unwrap_or(Value::Null)
}

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        let mut nonce = [0; 8];
        getrandom::fill(&mut nonce).unwrap();
        let base = Path::new(env!("CARGO_TARGET_TMPDIR"));
        let root = base.join(format!("vetra-p2-{:016x}", u64::from_ne_bytes(nonce)));
        fs::create_dir_all(&root)
            .unwrap_or_else(|err| panic!("cannot create test workspace {}: {err}", root.display()));
        Self(root)
    }

    fn mode(&self, mode: &str) -> PathBuf {
        let root = self.0.join(mode);
        fs::create_dir(&root).unwrap();
        fs::write(root.join("fixture-mode"), mode).unwrap();
        root
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
