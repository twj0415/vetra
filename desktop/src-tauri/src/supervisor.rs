use std::{collections::VecDeque, path::PathBuf, process::Stdio, sync::Arc, time::Duration};

use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use tokio::{
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::{mpsc, oneshot, watch},
    task::JoinHandle,
    time::{Instant, sleep, timeout_at},
};
use vetra_desktop_control_contract::generated::{
    METHOD_EXPORT_ARTIFACT_START, METHOD_EXPORT_BATCH_START, METHOD_EXPORT_BATCH_STATUS,
    METHOD_EXPORT_START, METHOD_EXPORT_STATUS, METHOD_PREPARE_SHUTDOWN, METHOD_RESOLVE_REVEAL,
    METHOD_SHUTDOWN, METHOD_STORAGE_START, METHOD_STORAGE_STATUS,
};
use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;

use crate::{
    Build, Ready, StartupStage,
    control::{self, Outcome, Protocol, Start, StartupFailure},
    job::Job,
};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Failure {
    InvalidLaunch,
    Spawn,
    JobAssignment,
    Pipe,
    Protocol,
    HandshakeTimeout,
    StartupTimeout,
    WorkspaceUnavailable,
    RuntimeStartFailed,
    RuntimeNotReady,
    InterruptedStartup,
    ChildExited,
    RestartLimit,
    ShutdownNotStarted,
    ShutdownUnknown,
    ShutdownTimeout,
}

impl Failure {
    pub fn code(self) -> &'static str {
        match self {
            Self::InvalidLaunch => "invalid_launch",
            Self::Spawn => "spawn_failed",
            Self::JobAssignment => "job_assignment_failed",
            Self::Pipe => "control_pipe_failed",
            Self::Protocol => "control_protocol_invalid",
            Self::HandshakeTimeout => "handshake_timeout",
            Self::StartupTimeout => "startup_timeout",
            Self::WorkspaceUnavailable => "workspace_unavailable",
            Self::RuntimeStartFailed => "runtime_start_failed",
            Self::RuntimeNotReady => "runtime_not_ready",
            Self::InterruptedStartup => "startup_interrupted",
            Self::ChildExited => "child_exited",
            Self::RestartLimit => "restart_limit",
            Self::ShutdownNotStarted => "shutdown_not_started",
            Self::ShutdownUnknown => "shutdown_unknown",
            Self::ShutdownTimeout => "shutdown_timeout",
        }
    }
}

impl From<control::Error> for Failure {
    fn from(error: control::Error) -> Self {
        match error {
            control::Error::Closed => Self::ChildExited,
            control::Error::Io => Self::Pipe,
            control::Error::Invalid => Self::Protocol,
        }
    }
}

#[derive(Clone)]
pub enum Status {
    Starting(Option<StartupStage>),
    Ready(Arc<Ready>),
    Recovering,
    Migrating,
    Draining,
    Stopped,
    Failed {
        reason: Failure,
        exit_confirmed: bool,
    },
}

impl Status {
    pub fn label(&self) -> &'static str {
        match self {
            Self::Starting(_) => "starting",
            Self::Ready(_) => "ready",
            Self::Recovering => "recovering",
            Self::Migrating => "migrating",
            Self::Draining => "draining",
            Self::Stopped => "stopped",
            Self::Failed { .. } => "failed",
        }
    }
}

#[derive(Clone, Copy)]
pub struct Timing {
    pub handshake: Duration,
    pub startup: Duration,
    pub drain: Duration,
    pub reap: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            handshake: Duration::from_secs(5),
            startup: Duration::from_secs(45),
            drain: Duration::from_secs(25),
            reap: Duration::from_secs(5),
        }
    }
}

#[derive(Clone)]
pub struct Launch {
    pub binary: PathBuf,
    pub config_root: PathBuf,
    pub resource_root: Option<PathBuf>,
    pub fixture_targets: Option<PathBuf>,
    pub build: Build,
    pub epoch: u32,
    pub timing: Timing,
}

#[derive(Clone)]
pub struct Supervisor {
    state: watch::Receiver<Status>,
    stop: watch::Sender<bool>,
    exports: mpsc::Sender<ExportCall>,
}

type ExportReply = Result<(String, Value), &'static str>;

struct ExportCall {
    epoch: u32,
    method: &'static str,
    payload: Value,
    reply: oneshot::Sender<ExportReply>,
}

#[derive(Deserialize)]
struct ExportReceipt {
    state: ExportState,
}

pub const MAX_EXPORT_ITEMS: usize = 200;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExportItem {
    pub resource_id: String,
    pub file_name: String,
}

#[derive(Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ExportItemState {
    Saved,
    ResourceUnavailable,
    DestinationInvalid,
    DestinationExists,
    WriteFailed,
    DiskFull,
    PermissionDenied,
    Cancelled,
}

#[derive(Deserialize)]
struct ExportBatchReceipt {
    state: String,
    items: Vec<ExportItemState>,
}

#[derive(Deserialize)]
#[serde(tag = "state", rename_all = "snake_case", deny_unknown_fields)]
enum RevealReceipt {
    Ready { path: String },
    ResourceUnavailable,
    NotStarted,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum ExportState {
    Running,
    Saved,
    Busy,
    NotStarted,
    NotFound,
    ResourceUnavailable,
    DestinationInvalid,
    DestinationExists,
    WriteFailed,
    DiskFull,
    PermissionDenied,
    Cancelled,
}

impl Supervisor {
    pub async fn storage(
        &self,
        epoch: u32,
        action: &str,
        target: Option<&str>,
    ) -> Result<Option<Value>, String> {
        let payload = match target {
            Some(target) => json!({"action": action, "target": target}),
            None => json!({"action": action}),
        };
        let unknown = "无法确认存储操作结果，请重新打开设置检查当前目录";
        let (id, receipt) = self
            .export_call::<Value>(epoch, METHOD_STORAGE_START, payload)
            .await
            .map_err(|_| unknown)?;
        if receipt["state"] != "running" {
            return Err("存储操作正在进行或工作区尚未就绪，请稍后重试".into());
        }
        let deadline = Instant::now() + Duration::from_secs(30 * 60 + 150);
        loop {
            sleep(Duration::from_millis(200)).await;
            let receipt = match self
                .export_call::<Value>(epoch, METHOD_STORAGE_STATUS, json!({"operationId": id}))
                .await
            {
                Ok((_, value)) => value,
                Err("export_busy") if Instant::now() < deadline => continue,
                Err(_) => return Err(unknown.into()),
            };
            match receipt["state"].as_str() {
                Some("running") if Instant::now() < deadline => continue,
                Some("finished") => {
                    if let Some(message) = receipt["message"].as_str() {
                        return Err(message.to_owned());
                    }
                    return Ok(receipt.get("usage").cloned());
                }
                _ => return Err(unknown.into()),
            }
        }
    }

    /// Start the P2 runtime against an explicit, isolated Windows profile.
    pub fn start_isolated(launch: Launch) -> Self {
        Self::start(launch, false)
    }

    /// Enable bounded recovery for the isolated workspace window.
    pub fn start_recovering(launch: Launch) -> Self {
        Self::start(launch, true)
    }

    fn start(launch: Launch, recover: bool) -> Self {
        let (stop, requested) = watch::channel(false);
        let (state, updates) = watch::channel(Status::Starting(None));
        let (exports, calls) = mpsc::channel(1);
        tokio::spawn(run(launch, state, requested, calls, recover));
        Self {
            state: updates,
            stop,
            exports,
        }
    }

    pub fn status(&self) -> Status {
        self.state.borrow().clone()
    }
    pub fn subscribe(&self) -> watch::Receiver<Status> {
        self.state.clone()
    }

    pub async fn export_owned_resource(
        &self,
        epoch: u32,
        resource_id: &str,
        destination: &str,
        overwrite_identity: Option<&str>,
    ) -> Result<(), &'static str> {
        let payload = json!({"resourceId": resource_id, "destination": destination});
        self.export_one(epoch, METHOD_EXPORT_START, payload, overwrite_identity)
            .await
    }

    pub async fn export_staged_artifact(
        &self,
        epoch: u32,
        artifact_id: &str,
        destination: &str,
        overwrite_identity: Option<&str>,
    ) -> Result<(), &'static str> {
        let payload = json!({"artifactId": artifact_id, "destination": destination});
        self.export_one(
            epoch,
            METHOD_EXPORT_ARTIFACT_START,
            payload,
            overwrite_identity,
        )
        .await
    }

    async fn export_one(
        &self,
        epoch: u32,
        method: &'static str,
        mut payload: Value,
        overwrite_identity: Option<&str>,
    ) -> Result<(), &'static str> {
        if let Some(identity) = overwrite_identity {
            payload["overwriteIdentity"] = json!(identity);
        }
        let (id, reply) = self
            .export_call::<ExportReceipt>(epoch, method, payload)
            .await?;
        let mut state = reply.state;
        let deadline = Instant::now() + Duration::from_secs(605);
        loop {
            match state {
                ExportState::Running if Instant::now() < deadline => {
                    sleep(Duration::from_millis(175)).await;
                    state = self
                        .export_call::<ExportReceipt>(
                            epoch,
                            METHOD_EXPORT_STATUS,
                            json!({"operationId": id}),
                        )
                        .await
                        .map_err(|_| "export_unknown")?
                        .1
                        .state;
                }
                ExportState::Saved => return Ok(()),
                ExportState::Running | ExportState::NotFound => return Err("export_unknown"),
                ExportState::Busy => return Err("export_busy"),
                ExportState::NotStarted => return Err("export_not_started"),
                ExportState::ResourceUnavailable => return Err("resource_unavailable"),
                ExportState::DestinationInvalid => return Err("destination_invalid"),
                ExportState::DestinationExists => return Err("destination_exists"),
                ExportState::WriteFailed => return Err("export_write_failed"),
                ExportState::DiskFull => return Err("disk_full"),
                ExportState::PermissionDenied => return Err("permission_denied"),
                ExportState::Cancelled => return Err("export_interrupted"),
            }
        }
    }

    pub async fn export_owned_batch(
        &self,
        epoch: u32,
        directory: &str,
        items: &[ExportItem],
    ) -> Result<Vec<ExportItemState>, &'static str> {
        if !(1..=MAX_EXPORT_ITEMS).contains(&items.len()) {
            return Err("invalid_export_batch");
        }
        let (id, reply) = self
            .export_call::<ExportReceipt>(
                epoch,
                METHOD_EXPORT_BATCH_START,
                json!({"directory": directory, "items": items}),
            )
            .await?;
        match reply.state {
            ExportState::Running => {}
            ExportState::Busy => return Err("export_busy"),
            ExportState::NotStarted => return Err("export_not_started"),
            _ => return Err("export_unknown"),
        }
        let deadline = Instant::now() + Duration::from_secs(605);
        while Instant::now() < deadline {
            sleep(Duration::from_millis(175)).await;
            let (_, reply) = self
                .export_call::<ExportBatchReceipt>(
                    epoch,
                    METHOD_EXPORT_BATCH_STATUS,
                    json!({"operationId": id}),
                )
                .await
                .map_err(|_| "export_unknown")?;
            match reply.state.as_str() {
                "running" if reply.items.is_empty() => {}
                "finished" if reply.items.len() == items.len() => return Ok(reply.items),
                _ => break,
            }
        }
        Err("export_unknown")
    }

    pub async fn resolve_owned_resource_for_reveal(
        &self,
        epoch: u32,
        resource_id: &str,
    ) -> Result<String, &'static str> {
        let (_, receipt) = self
            .export_call::<RevealReceipt>(
                epoch,
                METHOD_RESOLVE_REVEAL,
                json!({ "resourceId": resource_id }),
            )
            .await
            .map_err(|error| match error {
                "export_not_started" => "reveal_not_started",
                "export_busy" => "reveal_busy",
                _ => "reveal_failed",
            })?;
        match receipt {
            RevealReceipt::Ready { path } => Ok(path),
            RevealReceipt::ResourceUnavailable => Err("resource_unavailable"),
            RevealReceipt::NotStarted => Err("reveal_not_started"),
        }
    }

    async fn export_call<T: DeserializeOwned>(
        &self,
        epoch: u32,
        method: &'static str,
        payload: Value,
    ) -> Result<(String, T), &'static str> {
        if *self.stop.borrow()
            || (method != METHOD_STORAGE_STATUS
                && !matches!(self.status(), Status::Ready(ready) if ready.epoch == epoch))
        {
            return Err("export_not_started");
        }
        let (reply, receive) = oneshot::channel();
        self.exports
            .try_send(ExportCall {
                epoch,
                method,
                payload,
                reply,
            })
            .map_err(|error| match error {
                mpsc::error::TrySendError::Full(_) => "export_busy",
                mpsc::error::TrySendError::Closed(_) => "export_not_started",
            })?;
        let (id, value) = tokio::time::timeout(Duration::from_secs(4), receive)
            .await
            .map_err(|_| "export_unknown")?
            .map_err(|_| "export_unknown")??;
        Ok((id, control::decode(value).map_err(|_| "export_unknown")?))
    }

    pub async fn shutdown(&self) -> Status {
        self.stop.send_replace(true);
        let mut state = self.subscribe();
        loop {
            let current = state.borrow_and_update().clone();
            if matches!(current, Status::Stopped | Status::Failed { .. }) {
                return current;
            }
            if state.changed().await.is_err() {
                return Status::Failed {
                    reason: Failure::ShutdownUnknown,
                    exit_confirmed: false,
                };
            }
        }
    }
}

struct Peer {
    child: Child,
    job: Job,
    input: Option<ChildStdin>,
    frames: mpsc::Receiver<Result<Value, control::Error>>,
    reader: JoinHandle<()>,
    protocol: Protocol,
}

impl Drop for Peer {
    fn drop(&mut self) {
        self.reader.abort();
    }
}

async fn run(
    mut launch: Launch,
    state: watch::Sender<Status>,
    mut stop: watch::Receiver<bool>,
    mut exports: mpsc::Receiver<ExportCall>,
    recover: bool,
) {
    let mut restarts = VecDeque::with_capacity(3);
    loop {
        let (outcome, restart) =
            run_one(&mut launch, &state, &mut stop, &mut exports, recover).await;
        if !restart
            || !matches!(
                outcome,
                Status::Failed {
                    exit_confirmed: true,
                    ..
                }
            )
        {
            state.send_replace(outcome);
            return;
        }
        let now = Instant::now();
        restarts.retain(|at| now.duration_since(*at) < Duration::from_secs(60));
        if restarts.len() >= 3 || launch.epoch >= i32::MAX as u32 {
            state.send_replace(Status::Failed {
                reason: Failure::RestartLimit,
                exit_confirmed: true,
            });
            return;
        }
        tokio::select! {
            biased;
            _ = stopping(&mut stop) => {
                state.send_replace(Status::Stopped);
                return;
            }
            _ = sleep(Duration::from_millis(750) * (1 << restarts.len())) => {}
        }
        restarts.push_back(Instant::now());
        launch.epoch += 1;
    }
}

async fn run_one(
    launch: &mut Launch,
    state: &watch::Sender<Status>,
    stop: &mut watch::Receiver<bool>,
    exports: &mut mpsc::Receiver<ExportCall>,
    recover: bool,
) -> (Status, bool) {
    let timing = launch.timing;
    let mut peer = match Peer::spawn(launch.clone()).await {
        Ok(peer) => peer,
        Err((reason, exit_confirmed)) => {
            return (
                Status::Failed {
                    reason,
                    exit_confirmed,
                },
                false,
            );
        }
    };
    let result = tokio::select! {
        biased;
        _ = stopping(stop) => Err(Failure::InterruptedStartup),
        result = peer.initialize(state, timing) => result,
    };
    let was_ready = result.is_ok();
    let result = match result {
        Ok(ready) => {
            let mut ready = Arc::new(ready);
            let mut migration = None;
            state.send_replace(Status::Ready(ready.clone()));
            loop {
                tokio::select! {
                    biased;
                    _ = stopping(stop) => {
                        state.send_replace(Status::Draining);
                        break peer.drain(Instant::now() + timing.drain).await;
                    }
                    result = peer.frames.recv() => break Err(match result {
                        Some(Ok(_)) => Failure::Protocol,
                        Some(Err(error)) => error.into(),
                        None => Failure::ChildExited,
                    }),
                    _ = peer.child.wait() => break Err(Failure::ChildExited),
                    Some(call) = exports.recv() => {
                        if call.epoch != launch.epoch || call.reply.is_closed() {
                            let _ = call.reply.send(Err("export_not_started"));
                            continue;
                        }
                        let migrates = call.method == METHOD_STORAGE_START && call.payload["action"] == "migrate";
                        if migrates && launch.epoch == i32::MAX as u32 {
                            let _ = call.reply.send(Err("export_not_started"));
                            continue;
                        }
                        let finishes_migration = call.method == METHOD_STORAGE_STATUS
                            && migration.as_deref() == call.payload["operationId"].as_str()
                            && migration.is_some();
                        if migration.is_some() && !finishes_migration {
                            let _ = call.reply.send(Err("export_not_started"));
                            continue;
                        }
                        let deadline = Instant::now() + Duration::from_secs(3);
                        match timeout_at(deadline, peer.exchange_with_id(call.method, call.payload, deadline)).await {
                            Ok(Ok((id, mut value))) => {
                                if migrates && value["state"] == "running" {
                                    migration = Some(id.clone());
                                    state.send_replace(Status::Migrating);
                                }
                                if finishes_migration && value["state"] == "finished" {
                                    migration = None;
                                    if value["unavailable"] == true {
                                        let _ = call.reply.send(Ok((id, value)));
                                        break Err(Failure::RuntimeNotReady);
                                    }
                                    if let Some(replacement) = value.as_object_mut().and_then(|receipt| receipt.remove("ready")) {
                                        let Ok(mut replacement) = control::decode::<Ready>(replacement) else { break Err(Failure::Protocol); };
                                        if !replacement.matches_child(ready.pid) || replacement.workspace_id != ready.workspace_id
                                            || replacement.launch_token() == ready.launch_token()
                                            || replacement.ui_bootstrap_token() == ready.ui_bootstrap_token() {
                                            break Err(Failure::Protocol);
                                        }
                                        launch.epoch += 1;
                                        replacement.epoch = launch.epoch;
                                        ready = Arc::new(replacement);
                                    } else if value.get("message").is_none() {
                                        break Err(Failure::Protocol);
                                    }
                                    state.send_replace(Status::Ready(ready.clone()));
                                }
                                let _ = call.reply.send(Ok((id, value)));
                            }
                            invalid => {
                                let _ = call.reply.send(Err("export_unknown"));
                                // Never reuse a pipe that may later deliver the timed-out reply.
                                break Err(invalid.ok().and_then(Result::err).unwrap_or(Failure::Protocol));
                            }
                        }
                    }
                }
            }
        }
        Err(Failure::InterruptedStartup) if recover => {
            state.send_replace(Status::Draining);
            peer.finish_interrupted_startup(timing.drain).await
        }
        Err(error) => Err(error),
    };
    let restart = recover && was_ready && result == Err(Failure::ChildExited);
    if recover
        && was_ready
        && matches!(
            result,
            Err(Failure::ChildExited | Failure::Pipe | Failure::Protocol)
        )
    {
        state.send_replace(Status::Recovering);
    }
    let outcome = match result {
        Ok(()) => Status::Stopped,
        Err(reason) => {
            let exit_confirmed = peer.force_reap(Instant::now() + timing.reap).await;
            Status::Failed {
                reason,
                exit_confirmed,
            }
        }
    };
    drop(peer);
    (outcome, restart)
}

async fn stopping(stop: &mut watch::Receiver<bool>) {
    // A dropped last handle is also a stop request; the actor owns cleanup.
    while !*stop.borrow_and_update() {
        if stop.changed().await.is_err() {
            break;
        }
    }
}

impl Peer {
    async fn spawn(launch: Launch) -> Result<Self, (Failure, bool)> {
        let invalid = (Failure::InvalidLaunch, true);
        let timing = launch.timing;
        if !launch.binary.is_absolute()
            || !launch.config_root.is_absolute()
            || launch.config_root.parent().is_none()
            || !(1..=i32::MAX as u32).contains(&launch.epoch)
            || [timing.handshake, timing.startup, timing.drain, timing.reap]
                .into_iter()
                .any(|d| d.is_zero() || d > Duration::from_secs(120))
            || timing.drain > Duration::from_secs(30)
        {
            return Err(invalid);
        }
        let binary = dunce::canonicalize(launch.binary).map_err(|_| invalid)?;
        let root = dunce::canonicalize(launch.config_root).map_err(|_| invalid)?;
        if !binary.is_file() || !root.is_dir() || root.parent().is_none() {
            return Err(invalid);
        }
        let test_launch = launch.build.app_version == "dev";
        let protocol = Protocol::new(launch.build, launch.epoch).map_err(|e| (e.into(), true))?;
        let job = Job::new().map_err(|_| (Failure::JobAssignment, true))?;
        let mut command = Command::new(&binary);
        command.args([std::ffi::OsStr::new("--config-root"), root.as_os_str()]);
        if let Some(resources) = launch.resource_root {
            if !resources.is_absolute() {
                return Err(invalid);
            }
            let resources = dunce::canonicalize(resources).map_err(|_| invalid)?;
            if !resources.is_dir() || resources.parent().is_none() {
                return Err(invalid);
            }
            command.arg("--resource-root").arg(resources);
        }
        let process_profile = if let Some(targets) = launch.fixture_targets {
            let parent = root.parent().ok_or(invalid)?;
            command.arg("--fixture-targets").arg(targets);
            // Runtime discovery and mandatory Windows byte-range locks are not workspace data.
            parent
        } else {
            &root
        };
        if test_launch {
            command
                .env("USERPROFILE", process_profile)
                .env("TMP", process_profile)
                .env("TEMP", process_profile);
        }
        let mut child = command
            .current_dir(binary.parent().ok_or(invalid)?)
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(if cfg!(feature = "workspace-dev") {
                Stdio::inherit()
            } else {
                Stdio::null()
            })
            .kill_on_drop(true)
            .spawn()
            .map_err(|_| (Failure::Spawn, true))?;
        // Do not send hello until the trusted Go bootstrap is in our job.
        if job.assign(&child).is_err() {
            let confirmed = timeout_at(Instant::now() + timing.reap, child.kill())
                .await
                .is_ok_and(|r| r.is_ok());
            return Err((Failure::JobAssignment, confirmed));
        }
        let (Some(input), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
            let _ = job.terminate();
            let confirmed = timeout_at(Instant::now() + timing.reap, wait_empty(&job, &mut child))
                .await
                .is_ok_and(|r| r.is_ok());
            return Err((Failure::Pipe, confirmed));
        };
        let (tx, frames) = mpsc::channel(1);
        let reader = tokio::spawn(read_frames(stdout, tx));
        Ok(Self {
            child,
            job,
            input: Some(input),
            frames,
            reader,
            protocol,
        })
    }

    async fn initialize(
        &mut self,
        state: &watch::Sender<Status>,
        timing: Timing,
    ) -> Result<Ready, Failure> {
        let pid = self.child.id().ok_or(Failure::ChildExited)?;
        timeout_at(Instant::now() + timing.handshake, async {
            let input = self.input.as_mut().ok_or(Failure::Pipe)?;
            control::write_frame(input, &self.protocol.hello()).await?;
            let ack = self.next_frame().await?;
            self.protocol.acknowledge(ack).map_err(Failure::from)
        })
        .await
        .map_err(|_| Failure::HandshakeTimeout)??;
        timeout_at(Instant::now() + timing.startup, async {
            loop {
                let value = self.next_frame().await?;
                match self.protocol.startup_event(value, pid)? {
                    Start::Progress(stage) => {
                        state.send_replace(Status::Starting(Some(stage)));
                    }
                    Start::Ready(ready) => {
                        if self.child.try_wait().map_err(|_| Failure::Pipe)?.is_some() {
                            return Err(Failure::ChildExited);
                        }
                        return Ok(ready);
                    }
                    Start::Failed(reason) => {
                        return Err(match reason {
                            StartupFailure::WorkspaceUnavailable => Failure::WorkspaceUnavailable,
                            StartupFailure::RuntimeStartFailed => Failure::RuntimeStartFailed,
                            StartupFailure::RuntimeNotReady => Failure::RuntimeNotReady,
                        });
                    }
                }
            }
        })
        .await
        .map_err(|_| Failure::StartupTimeout)?
    }

    async fn next_frame(&mut self) -> Result<Value, Failure> {
        self.frames
            .recv()
            .await
            .ok_or(Failure::ChildExited)?
            .map_err(Failure::from)
    }

    async fn exchange(
        &mut self,
        method: &'static str,
        payload: Value,
        deadline: Instant,
    ) -> Result<Value, Failure> {
        self.exchange_with_id(method, payload, deadline)
            .await
            .map(|(_, value)| value)
    }

    async fn exchange_with_id(
        &mut self,
        method: &'static str,
        payload: Value,
        deadline: Instant,
    ) -> Result<(String, Value), Failure> {
        let (id, request) = self.protocol.request(
            method,
            deadline.saturating_duration_since(Instant::now()),
            payload,
        );
        let input = self.input.as_mut().ok_or(Failure::Pipe)?;
        control::write_frame(input, &request).await?;
        let reply = self.next_frame().await?;
        self.protocol
            .response(reply, method, &id)?
            .map(|value| (id, value))
            .map_err(|outcome| match outcome {
                Outcome::NotStarted => Failure::ShutdownNotStarted,
                Outcome::Unknown => Failure::ShutdownUnknown,
            })
    }

    async fn drain(&mut self, deadline: Instant) -> Result<(), Failure> {
        timeout_at(deadline, async {
            let value = self
                .exchange(METHOD_PREPARE_SHUTDOWN, json!({}), deadline)
                .await?;
            let prepared: control::Preparation = control::decode(value)?;
            let request = serde_json::to_value(prepared).map_err(|_| Failure::Protocol)?;
            self.exchange(METHOD_SHUTDOWN, request, deadline).await?;
            let exit = wait_empty(&self.job, &mut self.child)
                .await
                .map_err(|_| Failure::ShutdownUnknown)?;
            if exit.success() {
                Ok(())
            } else {
                Err(Failure::ShutdownUnknown)
            }
        })
        .await
        .map_err(|_| Failure::ShutdownTimeout)?
        .map_err(|error| match error {
            Failure::Pipe | Failure::ChildExited | Failure::Protocol => Failure::ShutdownUnknown,
            known => known,
        })
    }

    async fn finish_interrupted_startup(&mut self, budget: Duration) -> Result<(), Failure> {
        // EOF cancels Go startup and lets it remove the runtime descriptor before exit.
        drop(self.input.take());
        match timeout_at(
            Instant::now() + budget,
            wait_empty(&self.job, &mut self.child),
        )
        .await
        {
            Ok(Ok(exit)) if exit.success() => Ok(()),
            Ok(_) => Err(Failure::ShutdownUnknown),
            Err(_) => Err(Failure::ShutdownTimeout),
        }
    }

    async fn force_reap(&mut self, deadline: Instant) -> bool {
        let _ = self.job.terminate();
        timeout_at(deadline, wait_empty(&self.job, &mut self.child))
            .await
            .is_ok_and(|r| r.is_ok())
    }
}

async fn wait_empty(job: &Job, child: &mut Child) -> std::io::Result<std::process::ExitStatus> {
    let exit = child.wait().await?;
    while !job.is_empty()? {
        sleep(Duration::from_millis(15)).await;
    }
    Ok(exit)
}

async fn read_frames(mut stdout: ChildStdout, tx: mpsc::Sender<Result<Value, control::Error>>) {
    loop {
        let frame = control::read_frame(&mut stdout).await;
        let terminal = frame.is_err();
        if tx.send(frame).await.is_err() || terminal {
            break;
        }
    }
}
