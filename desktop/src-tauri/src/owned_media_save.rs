use std::{
    os::windows::ffi::OsStrExt,
    path::{Component, Path, Prefix},
    ptr::{NonNull, null_mut},
    sync::atomic::Ordering,
};

use crate::{Desktop, native_save_dialog::choose_destination, workspace_bridge::verify_window};
use serde::Serialize;
use tauri::{Manager, State, WebviewWindow};
use tokio::sync::oneshot;
use vetra_desktop::{ExportItem, ExportItemState, MAX_EXPORT_ITEMS, Status};
use windows::{
    Win32::{
        Foundation::HWND,
        System::Com::{
            CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx,
            CoTaskMemFree, CoUninitialize,
        },
        UI::Shell::{
            Common::ITEMIDLIST, FOS_DONTADDTORECENT, FOS_FORCEFILESYSTEM, FOS_NOCHANGEDIR,
            FOS_PATHMUSTEXIST, FOS_PICKFOLDERS, FileOpenDialog, IFileOpenDialog,
            SHOpenFolderAndSelectItems, SHParseDisplayName, SIGDN_FILESYSPATH,
        },
    },
    core::{HRESULT, PCWSTR},
};

#[cfg(feature = "workspace-fixture")]
use windows::Win32::UI::Shell::{IShellItem, SHCreateItemFromParsingName};

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum SaveResult {
    Saved,
    Cancelled,
}

enum ExportSource {
    Resource(String),
    Artifact(String),
}

#[tauri::command]
pub(crate) async fn save_owned_media(
    window: WebviewWindow,
    desktop: State<'_, Desktop>,
    epoch: u32,
    resource_id: String,
    file_name: String,
) -> Result<SaveResult, &'static str> {
    validate_resource_id(&resource_id)?;
    save_file(
        window,
        &desktop,
        epoch,
        file_name,
        ExportSource::Resource(resource_id),
    )
    .await
}

#[tauri::command]
pub(crate) async fn save_staged_artifact(
    window: WebviewWindow,
    desktop: State<'_, Desktop>,
    epoch: u32,
    artifact_id: String,
    file_name: String,
) -> Result<SaveResult, &'static str> {
    if artifact_id.len() != 32
        || !artifact_id
            .bytes()
            .all(|ch| ch.is_ascii_hexdigit() && !ch.is_ascii_uppercase())
    {
        return Err("resource_unavailable");
    }
    save_file(
        window,
        &desktop,
        epoch,
        file_name,
        ExportSource::Artifact(artifact_id),
    )
    .await
}

async fn save_file(
    window: WebviewWindow,
    desktop: &Desktop,
    epoch: u32,
    file_name: String,
    source: ExportSource,
) -> Result<SaveResult, &'static str> {
    verify_window(&window)?;
    validate_suggestion(&file_name)?;
    let _save = desktop
        .owned_media_save
        .try_lock()
        .map_err(|_| "export_busy")?;
    verify_ready(desktop, &window, epoch)?;
    let Some(destination) = run_dialog(&window, move |window| {
        choose_destination(window, &file_name)
    })
    .await?
    else {
        return Ok(SaveResult::Cancelled);
    };
    verify_ready(desktop, &window, epoch)?;
    match source {
        ExportSource::Resource(id) => {
            desktop
                .backend
                .export_owned_resource(
                    epoch,
                    &id,
                    &destination.path,
                    destination.overwrite_identity.as_deref(),
                )
                .await?
        }
        ExportSource::Artifact(id) => {
            desktop
                .backend
                .export_staged_artifact(
                    epoch,
                    &id,
                    &destination.path,
                    destination.overwrite_identity.as_deref(),
                )
                .await?
        }
    }
    Ok(SaveResult::Saved)
}

#[tauri::command]
pub(crate) async fn save_owned_media_batch(
    window: WebviewWindow,
    desktop: State<'_, Desktop>,
    epoch: u32,
    items: Vec<ExportItem>,
) -> Result<Option<Vec<ExportItemState>>, &'static str> {
    verify_window(&window)?;
    if !(1..=MAX_EXPORT_ITEMS).contains(&items.len()) {
        return Err("invalid_export_batch");
    }
    for item in &items {
        validate_resource_id(&item.resource_id)?;
        validate_suggestion(&item.file_name)?;
    }
    let _save = desktop
        .owned_media_save
        .try_lock()
        .map_err(|_| "export_busy")?;
    verify_ready(&desktop, &window, epoch)?;
    let Some(directory) = run_dialog(&window, choose_directory).await? else {
        return Ok(None);
    };
    verify_ready(&desktop, &window, epoch)?;
    desktop
        .backend
        .export_owned_batch(epoch, &directory, &items)
        .await
        .map(Some)
}

#[tauri::command]
pub(crate) async fn select_workspace_directory(
    window: WebviewWindow,
    desktop: State<'_, Desktop>,
    epoch: u32,
) -> Result<Option<String>, &'static str> {
    verify_window(&window)?;
    let _action = desktop
        .owned_media_save
        .try_lock()
        .map_err(|_| "export_busy")?;
    verify_ready(&desktop, &window, epoch)?;
    let Some(directory) = run_dialog(&window, choose_storage_directory).await? else {
        return Ok(None);
    };
    verify_ready(&desktop, &window, epoch)?;
    let path = std::path::Path::new(&directory);
    Ok(Some(if path.parent().is_none() {
        path.join("vetra").to_string_lossy().into_owned()
    } else {
        directory
    }))
}

#[tauri::command]
pub(crate) async fn reveal_owned_media(
    window: WebviewWindow,
    desktop: State<'_, Desktop>,
    epoch: u32,
    resource_id: String,
) -> Result<(), &'static str> {
    verify_window(&window)?;
    validate_resource_id(&resource_id)?;
    let _action = desktop
        .owned_media_save
        .try_lock()
        .map_err(|_| "reveal_busy")?;
    let check_ready = move |desktop: &Desktop, window: &WebviewWindow| {
        verify_ready(desktop, window, epoch).map_err(|error| match error {
            "export_not_started" => "reveal_not_started",
            _ => error,
        })
    };
    check_ready(&desktop, &window)?;
    let resolved = desktop
        .backend
        .resolve_owned_resource_for_reveal(epoch, &resource_id)
        .await?;
    tokio::task::spawn_blocking(move || {
        let path = Path::new(&resolved);
        if !local_file_path(path)
            || dunce::canonicalize(path).as_deref().ok() != Some(path)
            || !path.is_file()
        {
            return Err("resource_unavailable");
        }
        // Shell lookup can block; keep it off the window thread and recheck before the UI effect.
        let _apartment =
            StaApartment::initialize().map_err(|error| reveal_shell_error("apartment", error))?;
        let item = ShellItem::parse(path)?;
        check_ready(&window.state::<Desktop>(), &window)?;
        // With no child array, Shell opens the absolute item's parent and selects the item.
        unsafe { SHOpenFolderAndSelectItems(item.0.as_ptr(), None, 0) }
            .map_err(|error| reveal_shell_error("select", error))
    })
    .await
    .map_err(|_| "reveal_failed")?
}

struct ShellItem(NonNull<ITEMIDLIST>);

impl ShellItem {
    fn parse(path: &Path) -> Result<Self, &'static str> {
        let name: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
        let mut item = null_mut();
        unsafe { SHParseDisplayName(PCWSTR(name.as_ptr()), None, &mut item, 0, None) }
            .map_err(|error| reveal_shell_error("parse", error))?;
        NonNull::new(item).map(Self).ok_or("reveal_failed")
    }
}

impl Drop for ShellItem {
    fn drop(&mut self) {
        unsafe { CoTaskMemFree(Some(self.0.as_ptr().cast())) };
    }
}

fn reveal_shell_error(stage: &'static str, error: windows::core::Error) -> &'static str {
    eprintln!(
        "desktop_reveal stage={stage} hresult={:#010x}",
        error.code().0 as u32
    );
    "reveal_failed"
}

fn local_file_path(path: &Path) -> bool {
    let mut components = path.components();
    matches!(components.next(), Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::Disk(_)))
        && components.next() == Some(Component::RootDir)
        && path.file_name().is_some()
        && components.all(
            |part| matches!(part, Component::Normal(name) if !name.to_string_lossy().contains([':', '"', '\0'])),
        )
}

fn verify_ready(desktop: &Desktop, window: &WebviewWindow, epoch: u32) -> Result<(), &'static str> {
    if desktop.closing.load(Ordering::Acquire)
        || !matches!(desktop.backend.status(), Status::Ready(ready) if ready.epoch == epoch)
    {
        return Err("export_not_started");
    }
    verify_window(window)
}

type DialogResult<T = String> = Result<Option<T>, &'static str>;

async fn run_dialog<T: Send + 'static>(
    window: &WebviewWindow,
    choose: impl FnOnce(&WebviewWindow) -> DialogResult<T> + Send + 'static,
) -> DialogResult<T> {
    let dialog_window = window.clone();
    let (reply, receive) = oneshot::channel();
    window
        .run_on_main_thread(move || {
            let _ = reply.send(choose(&dialog_window));
        })
        .map_err(|_| "dialog_failed")?;
    receive.await.map_err(|_| "dialog_failed")?
}

fn validate_resource_id(id: &str) -> Result<(), &'static str> {
    if id.is_empty()
        || id.len() > 128
        || id.contains("..")
        || !id
            .bytes()
            .all(|b| b.is_ascii_graphic() && !b"/\\:".contains(&b))
    {
        return Err("resource_unavailable");
    }
    Ok(())
}

pub(crate) struct StaApartment(std::marker::PhantomData<std::rc::Rc<()>>);

impl StaApartment {
    pub(crate) fn initialize() -> windows::core::Result<Self> {
        unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) }.ok()?;
        Ok(Self(std::marker::PhantomData))
    }
}

impl Drop for StaApartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() };
    }
}

fn choose_directory(window: &WebviewWindow) -> DialogResult {
    choose_directory_with_title(window, Some(windows::core::w!("选择保存位置")))
}

fn choose_storage_directory(window: &WebviewWindow) -> DialogResult {
    choose_directory_with_title(window, Some(windows::core::w!("选择 Vetra 数据存储文件夹")))
}

fn choose_directory_with_title(
    window: &WebviewWindow,
    title: Option<windows::core::PCWSTR>,
) -> DialogResult {
    let owner = HWND(window.hwnd().map_err(|_| "dialog_failed")?.0);
    let _apartment = StaApartment::initialize().map_err(|_| "dialog_failed")?;
    unsafe {
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)
            .map_err(|_| "dialog_failed")?;
        let options = dialog.GetOptions().map_err(|_| "dialog_failed")?;
        if let Some(title) = title {
            dialog.SetTitle(title).map_err(|_| "dialog_failed")?;
        }
        dialog
            .SetOptions(
                options
                    | FOS_PICKFOLDERS
                    | FOS_FORCEFILESYSTEM
                    | FOS_PATHMUSTEXIST
                    | FOS_NOCHANGEDIR
                    | FOS_DONTADDTORECENT,
            )
            .map_err(|_| "dialog_failed")?;
        #[cfg(feature = "workspace-fixture")]
        if std::env::var_os("VETRA_FIXTURE_PICK_FROM_ROOT").as_deref() == Some("1".as_ref()) {
            let fixture = crate::fixture_paths().ok_or("dialog_failed")?;
            let root = fixture.config_root.parent().ok_or("dialog_failed")?;
            let path: Vec<u16> = root.as_os_str().encode_wide().chain([0]).collect();
            let folder: IShellItem = SHCreateItemFromParsingName(PCWSTR(path.as_ptr()), None)
                .map_err(|_| "dialog_failed")?;
            dialog.SetFolder(&folder).map_err(|_| "dialog_failed")?;
        }
        match dialog.Show(Some(owner)) {
            Err(err) if err.code() == HRESULT::from_win32(1223) => return Ok(None),
            Err(_) => return Err("dialog_failed"),
            Ok(()) => {}
        }
        let item = dialog.GetResult().map_err(|_| "dialog_failed")?;
        let path = item
            .GetDisplayName(SIGDN_FILESYSPATH)
            .map_err(|_| "destination_invalid")?;
        let decoded = path.to_string();
        CoTaskMemFree(Some(path.0.cast()));
        decoded.map(Some).map_err(|_| "destination_invalid")
    }
}

fn validate_suggestion(name: &str) -> Result<(), &'static str> {
    if name.is_empty()
        || name.encode_utf16().count() > 240
        || name.ends_with(['.', ' '])
        || name
            .chars()
            .any(|ch| ch.is_control() || "\\/:*?\"<>|".contains(ch))
    {
        return Err("destination_invalid");
    }
    Ok(())
}
