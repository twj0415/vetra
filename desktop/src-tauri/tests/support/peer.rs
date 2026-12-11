use std::{
    io::{self, Read, Write},
    path::Path,
    process::{Command, Stdio},
    time::Duration,
};

use serde_json::{Value, json};
use vetra_desktop::{Build, Launch, Status, Supervisor, Timing};

fn main() {
    let args = std::env::args_os().skip(1).collect::<Vec<_>>();
    match args[0].to_str().unwrap() {
        "--supervise" => supervise(Path::new(&args[1]), Path::new(&args[2])),
        "--config-root" => peer(Path::new(&args[1])),
        "--sleeper" => std::thread::sleep(Duration::from_secs(25)),
        _ => panic!("unexpected fixture invocation"),
    }
}

fn supervise(binary: &Path, root: &Path) {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(async {
            let handle = Supervisor::start_isolated(Launch {
                fixture_targets: None,
                binary: binary.into(),
                config_root: root.into(),
                resource_root: None,
                build: Build {
                    app_version: "dev".into(),
                    build_id: "dev".into(),
                },
                epoch: 1,
                timing: Timing::default(),
            });
            let mut state = handle.subscribe();
            loop {
                match state.borrow_and_update().clone() {
                    Status::Ready(ready) => {
                        println!("{}", ready.pid);
                        break;
                    }
                    Status::Failed { reason, .. } => {
                        panic!("fixture host did not launch: {reason:?}")
                    }
                    _ => {}
                }
                state.changed().await.unwrap();
            }
            tokio::time::sleep(Duration::from_secs(25)).await;
            let _ = handle.shutdown().await;
        });
}

fn peer(root: &Path) {
    let mode = std::fs::read_to_string(root.join("fixture-mode")).unwrap();
    let hello = read();
    if mode == "no-ack" {
        std::fs::write(root.join("guest-pid"), std::process::id().to_string()).unwrap();
        std::thread::sleep(Duration::from_secs(25));
        return;
    }
    if mode == "half-frame" {
        io::stdout().write_all(&[0, 0, 0, 15, b'{']).unwrap();
        return;
    }
    let session = json!({"protocolVersion": hello["protocolVersion"], "instanceId": hello["instanceId"], "epoch": hello["epoch"]});
    let build = json!({"appVersion": hello["appVersion"], "buildId": hello["buildId"]});
    let mut ack = merge(&session, build.clone());
    ack["kind"] = json!("helloAck");
    if mode == "wrong-epoch" {
        ack["epoch"] = json!(2);
    }
    send(ack);
    if mode == "startup-cleanup" {
        let descriptor = root.join("runtime-marker");
        std::fs::write(&descriptor, b"starting").unwrap();
        send(merge(
            &session,
            json!({"kind":"event", "event":"startupProgress", "sequence":"1", "payload":{"stage":"workspace"}}),
        ));
        assert_eq!(io::stdin().read(&mut [0]).unwrap(), 0);
        std::fs::remove_file(descriptor).unwrap();
        return;
    }
    if mode == "no-ready" {
        std::fs::write(root.join("guest-pid"), std::process::id().to_string()).unwrap();
        std::thread::sleep(Duration::from_secs(25));
        return;
    }
    let mut descendant = Command::new(std::env::current_exe().unwrap())
        .arg("--sleeper")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    std::fs::write(root.join("worker-pid"), descendant.id().to_string()).unwrap();
    for (index, stage) in ["workspace", "runtime", "recovery"].into_iter().enumerate() {
        send(merge(
            &session,
            json!({"kind":"event", "event":"startupProgress", "sequence":(index+1).to_string(), "payload":{"stage":stage}}),
        ));
    }
    send(merge(
        &merge(&session, build),
        json!({"kind":"event", "event":"runtimeReady", "sequence":"4", "payload": {
            "baseURL":"http://127.0.0.1:12345/api", "pid":std::process::id(), "workspaceId":"fixture", "assistant":"unavailable",
            "launchToken":"0".repeat(64), "uiBootstrapToken":"1".repeat(64)
        }}),
    ));
    if mode == "wrong-reply-id" || mode == "ack-no-exit" {
        let prepare = read();
        send(merge(
            &session,
            json!({"kind":"response", "method":prepare["method"], "requestId": if mode == "wrong-reply-id" { json!("999") } else {prepare["requestId"].clone()},
            "ok":true,"payload":{"preparationId":"0".repeat(32),"activeTasks":0}}),
        ));
        if mode == "ack-no-exit" {
            let shutdown = read();
            send(merge(
                &session,
                json!({"kind":"response","method":shutdown["method"], "requestId":shutdown["requestId"], "ok":true,"payload":{}}),
            ));
        }
    }
    // Deliberately ignore pipe EOF: only a job cleanup can stop both processes.
    std::thread::sleep(Duration::from_secs(25));
    let _ = descendant.wait();
}

fn merge(base: &Value, mut fields: Value) -> Value {
    fields
        .as_object_mut()
        .unwrap()
        .extend(base.as_object().unwrap().clone());
    fields
}

fn read() -> Value {
    let mut input = io::stdin().lock();
    let mut size = [0; 4];
    input.read_exact(&mut size).unwrap();
    let size = u32::from_be_bytes(size) as usize;
    assert!((1..=1 << 20).contains(&size));
    let mut data = vec![0; size];
    input.read_exact(&mut data).unwrap();
    serde_json::from_slice(&data).unwrap()
}

fn send(message: Value) {
    let data = serde_json::to_vec(&message).unwrap();
    let mut out = io::stdout().lock();
    out.write_all(&(data.len() as u32).to_be_bytes()).unwrap();
    out.write_all(&data).unwrap();
    out.flush().unwrap();
}
