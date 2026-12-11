use serde::{Deserialize, Serialize};
use tauri::{Manager, State, WebviewWindow};
use vetra_desktop::Status;

use crate::{
    Desktop, apply_close_action,
    close_gate::{CloseDecision, CloseView},
    is_workspace_document, workspace_document_url,
};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum WindowTheme {
    Light,
    Dark,
}

impl WindowTheme {
    fn native(self) -> tauri::Theme {
        match self {
            Self::Light => tauri::Theme::Light,
            Self::Dark => tauri::Theme::Dark,
        }
    }
}

pub(crate) fn read_startup_theme(path: &std::path::Path) -> Option<tauri::Theme> {
    use std::io::Read;
    let mut content = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .take(6)
        .read_to_end(&mut content)
        .ok()?;
    match content.as_slice() {
        b"light" => Some(tauri::Theme::Light),
        b"dark" => Some(tauri::Theme::Dark),
        _ => None,
    }
}

pub(crate) fn startup_background(theme: Option<&tauri::Theme>) -> tauri::window::Color {
    // Match the two first-paint colors in web/index.html, defaulting to dark.
    let value = if matches!(theme, Some(tauri::Theme::Light)) {
        0xf5
    } else {
        0x0f
    };
    tauri::window::Color(value, value, value, 0xff)
}

#[tauri::command]
pub(crate) fn set_workspace_theme(
    window: WebviewWindow,
    desktop: State<'_, Desktop>,
    theme: WindowTheme,
    startup: bool,
) -> Result<(), &'static str> {
    verify_window(&window)?;
    if !startup {
        return window
            .set_theme(Some(theme.native()))
            .map_err(|_| "theme_unavailable");
    }
    let value: &[u8] = match theme {
        WindowTheme::Light => b"light",
        WindowTheme::Dark => b"dark",
    };
    let tmp = desktop.theme_file.with_extension("tmp");
    std::fs::write(&tmp, value)
        .and_then(|_| std::fs::rename(&tmp, &desktop.theme_file))
        .map_err(|_| "theme_unavailable")
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RuntimeBootstrap {
    epoch: u32,
    workspace_id: String,
    #[serde(rename = "baseURL")]
    base_url: String,
    launch_token: String,
    ui_bootstrap_token: String,
    restore_workspace_transfer: bool,
}

#[tauri::command]
pub(crate) fn runtime_bootstrap(
    window: WebviewWindow,
    desktop: State<'_, Desktop>,
) -> Result<Option<RuntimeBootstrap>, &'static str> {
    verify_window(&window)?;
    match desktop.backend.status() {
        Status::Ready(ready) => {
            if !desktop
                .windows
                .lock()
                .map_err(|_| "close_unavailable")?
                .expose_workspace(window.label())
            {
                return Err("desktop_closing");
            }
            Ok(Some(RuntimeBootstrap {
                epoch: ready.epoch,
                workspace_id: ready.workspace_id.clone(),
                base_url: ready.base_url().to_owned(),
                launch_token: ready.launch_token().to_owned(),
                ui_bootstrap_token: ready.ui_bootstrap_token().to_owned(),
                restore_workspace_transfer: window.label() == "main"
                    && desktop.restore_workspace_transfer,
            }))
        }
        Status::Starting(_) | Status::Recovering | Status::Migrating => Ok(None),
        _ => Err("backend_unavailable"),
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub(crate) enum StorageOperation {
    Usage,
    Cleanup,
    Migrate { target: String },
}

#[tauri::command]
pub(crate) async fn workspace_storage(
    window: WebviewWindow,
    desktop: State<'_, Desktop>,
    epoch: u32,
    operation: StorageOperation,
) -> Result<Option<serde_json::Value>, String> {
    verify_window(&window)?;
    let busy = "存储操作正在进行，请稍后重试";
    let guard = desktop
        .storage_operation
        .clone()
        .try_lock_owned()
        .map_err(|_| busy)?;
    let open = desktop
        .windows
        .lock()
        .is_ok_and(|mut windows| windows.all_idle(std::time::Instant::now()));
    if !open || !matches!(desktop.backend.status(), Status::Ready(ready) if ready.epoch == epoch) {
        return Err("当前工作区尚未就绪，请稍后重试".into());
    }
    let backend = desktop.backend.clone();
    tauri::async_runtime::spawn(async move {
        let _guard = guard;
        match operation {
            StorageOperation::Usage => backend.storage(epoch, "usage", None).await,
            StorageOperation::Cleanup => backend.storage(epoch, "cleanup", None).await,
            StorageOperation::Migrate { target } => {
                if target.trim().is_empty() || target.len() > 32768 || target.contains('\0') {
                    return Err("请选择有效的本机文件夹".into());
                }
                backend.storage(epoch, "migrate", Some(&target)).await
            }
        }
    })
    .await
    .map_err(|_| "无法确认存储操作结果，请重新打开设置检查当前目录")?
}

#[tauri::command]
pub(crate) fn runtime_resolve_close(
    window: WebviewWindow,
    desktop: State<'_, Desktop>,
    ticket: u32,
    decision: CloseDecision,
    epoch: Option<u32>,
) -> Result<(), &'static str> {
    verify_window(&window)?;
    let decision = match decision {
        CloseDecision::Saved if !matches!(desktop.backend.status(), Status::Ready(ready) if Some(ready.epoch) == epoch) => {
            CloseDecision::Blocked
        }
        decision => decision,
    };
    let action = desktop
        .windows
        .lock()
        .map_err(|_| "close_unavailable")?
        .resolve(window.label(), ticket, decision, std::time::Instant::now())?;
    apply_close_action(&window, action)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum WindowAction {
    IsMaximized,
    Minimize,
    ToggleMaximize,
    Close,
}

#[tauri::command]
pub(crate) async fn workspace_window_control(
    window: WebviewWindow,
    action: WindowAction,
) -> Result<Option<bool>, &'static str> {
    verify_window(&window)?;
    let result = match action {
        WindowAction::IsMaximized => {
            return window
                .is_maximized()
                .map(Some)
                .map_err(|_| "window_control_failed");
        }
        WindowAction::Minimize => window.minimize(),
        WindowAction::ToggleMaximize => match window.is_maximized() {
            Ok(true) => window.unmaximize(),
            Ok(false) => window.maximize(),
            Err(error) => Err(error),
        },
        WindowAction::Close => window.close(),
    };
    result.map(|()| None).map_err(|_| "window_control_failed")
}

pub(crate) fn verify_window(window: &WebviewWindow) -> Result<(), &'static str> {
    let url = window.url().map_err(|_| "untrusted_window")?;
    let origin = workspace_document_url();
    if is_workspace_document(&url, &origin)
        && window
            .state::<Desktop>()
            .windows
            .lock()
            .is_ok_and(|mut windows| {
                windows
                    .view(window.label(), std::time::Instant::now())
                    .is_some_and(|state| state != CloseView::Draining)
            })
    {
        Ok(())
    } else {
        Err("untrusted_window")
    }
}
