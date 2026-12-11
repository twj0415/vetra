fn main() {
    #[cfg(all(windows, feature = "window"))]
    {
        assert!(
            !cfg!(all(
                feature = "windows-release",
                feature = "workspace-fixture"
            )),
            "select a single desktop target"
        );
        println!("cargo:rerun-if-env-changed=TAURI_CONFIG");
        let workspace_config = include_str!("tauri.conf.json");
        let supplied_config = std::env::var("TAURI_CONFIG").ok();
        if cfg!(feature = "windows-release") {
            assert_release_config(workspace_config, supplied_config.as_deref());
        } else if cfg!(feature = "workspace-dev") {
            let mut expected: serde_json::Value = serde_json::from_str(workspace_config).unwrap();
            expected["build"]["frontendDist"] = "ui".into();
            expected["identifier"] = "dev.vetra.desktop".into();
            for capability in expected["app"]["security"]["capabilities"]
                .as_array_mut()
                .unwrap()
            {
                if capability == "main" {
                    *capability = serde_json::json!({
                        "identifier": "workspace-dev-main",
                        "windows": ["main"],
                        "permissions": ["allow-runtime-status"],
                    });
                }
                if capability.is_object() {
                    capability["remote"] = serde_json::json!({"urls": ["http://127.0.0.1:1420/*"]});
                }
            }
            let actual: serde_json::Value = serde_json::from_str(
                supplied_config
                    .as_deref()
                    .expect("use desktop/start-dev.cmd"),
            )
            .unwrap();
            assert_eq!(
                actual, expected,
                "invalid desktop development configuration"
            );
        } else if cfg!(feature = "workspace-fixture") {
            let mut expected: serde_json::Value = serde_json::from_str(workspace_config).unwrap();
            let actual: serde_json::Value = serde_json::from_str(
                supplied_config
                    .as_deref()
                    .expect("use desktop/build-workspace-fixture.ps1"),
            )
            .unwrap();
            let frontend = actual["build"]["frontendDist"].as_str();
            assert!(matches!(
                frontend,
                Some("target/workspace-ui" | "target/workspace-media-ui")
            ));
            expected["build"]["frontendDist"] = frontend.unwrap().into();
            expected["productName"] = "Vetra P3 Workspace Fixture".into();
            expected["identifier"] = "dev.vetra.p3-fixture".into();
            assert_eq!(
                actual, expected,
                "invalid desktop workspace fixture configuration"
            );
        } else {
            let expected: serde_json::Value =
                serde_json::from_str(include_str!("tauri.window-fixture.conf.json")).unwrap();
            let actual: serde_json::Value = serde_json::from_str(
                supplied_config
                    .as_deref()
                    .expect("use desktop/build-window-fixture.ps1"),
            )
            .unwrap();
            assert_eq!(
                actual, expected,
                "invalid desktop window fixture configuration"
            );
        }
        let commands: &[&str] = if cfg!(feature = "workspace") {
            &[
                "runtime_status",
                "runtime_bootstrap",
                "runtime_resolve_close",
                "save_owned_media",
                "save_staged_artifact",
                "select_workspace_directory",
                "set_workspace_theme",
                "workspace_window_control",
                "workspace_storage",
                "save_owned_media_batch",
                "reveal_owned_media",
                "desktop_update",
            ]
        } else {
            &["runtime_status"]
        };
        tauri_build::try_build(
            tauri_build::Attributes::new()
                .app_manifest(tauri_build::AppManifest::new().commands(commands)),
        )
        .expect("build desktop capabilities");
    }
}

#[cfg(all(windows, feature = "window"))]
fn assert_release_config(workspace_config: &str, supplied_config: Option<&str>) {
    use serde_json::{Value, json};

    for variable in [
        "TAURI_CONFIG",
        "VETRA_DESKTOP_VERSION",
        "VETRA_DESKTOP_BUILD_ID",
        "VETRA_TAURI_UPDATE_FEED",
        "VETRA_TAURI_UPDATE_PUBLIC_KEY",
    ] {
        println!("cargo:rerun-if-env-changed={variable}");
    }
    let version =
        std::env::var("VETRA_DESKTOP_VERSION").expect("use scripts/build-vetra-tauri-windows.ps1");
    let build = std::env::var("VETRA_DESKTOP_BUILD_ID").expect("release build identity");
    assert!(build.len() == 64 && build.bytes().all(|ch| ch.is_ascii_hexdigit()));
    assert_eq!(
        std::env::var_os("VETRA_TAURI_UPDATE_FEED").is_some(),
        std::env::var_os("VETRA_TAURI_UPDATE_PUBLIC_KEY").is_some(),
        "configure the updater endpoint and public key together"
    );
    let mut expected: Value = serde_json::from_str(workspace_config).expect("workspace config");
    expected["version"] = json!(
        version
            .strip_prefix('v')
            .expect("v-prefixed desktop version")
    );
    let actual: Value = serde_json::from_str(supplied_config.expect("release Tauri config"))
        .expect("valid release Tauri config");
    assert_eq!(
        actual, expected,
        "release must use the checked-in workspace permissions and security config"
    );
}
