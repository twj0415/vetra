use std::{
    cell::RefCell,
    fs::OpenOptions,
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    path::Path,
    rc::Rc,
};

use tauri::WebviewWindow;
use windows::{
    Win32::{
        System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, CoTaskMemFree},
        UI::Shell::{
            Common::COMDLG_FILTERSPEC, FDE_OVERWRITE_RESPONSE, FDE_SHAREVIOLATION_RESPONSE,
            FDEOR_DEFAULT, FDESVR_DEFAULT, FOS_DONTADDTORECENT, FOS_FORCEFILESYSTEM,
            FOS_NOCHANGEDIR, FOS_OVERWRITEPROMPT, FOS_PATHMUSTEXIST, FileSaveDialog, IFileDialog,
            IFileDialogEvents, IFileDialogEvents_Impl, IFileSaveDialog, IShellItem,
            SIGDN_FILESYSPATH,
        },
    },
    core::{HRESULT, HSTRING, PCWSTR, Ref, w},
};
use windows_sys::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
    FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES, GetFileInformationByHandle,
};

use crate::owned_media_save::StaApartment;

pub(crate) struct SaveDestination {
    pub(crate) path: String,
    pub(crate) overwrite_identity: Option<String>,
}

#[windows_core::implement(IFileDialogEvents)]
struct OverwriteEvents(Rc<RefCell<Option<SaveDestination>>>);

#[allow(non_snake_case)]
impl IFileDialogEvents_Impl for OverwriteEvents_Impl {
    fn OnFileOk(&self, _: Ref<'_, IFileDialog>) -> windows::core::Result<()> {
        Ok(())
    }
    fn OnFolderChanging(
        &self,
        _: Ref<'_, IFileDialog>,
        _: Ref<'_, IShellItem>,
    ) -> windows::core::Result<()> {
        Ok(())
    }
    fn OnFolderChange(&self, _: Ref<'_, IFileDialog>) -> windows::core::Result<()> {
        Ok(())
    }
    fn OnSelectionChange(&self, _: Ref<'_, IFileDialog>) -> windows::core::Result<()> {
        Ok(())
    }
    fn OnTypeChange(&self, _: Ref<'_, IFileDialog>) -> windows::core::Result<()> {
        Ok(())
    }
    fn OnShareViolation(
        &self,
        _: Ref<'_, IFileDialog>,
        _: Ref<'_, IShellItem>,
    ) -> windows::core::Result<FDE_SHAREVIOLATION_RESPONSE> {
        Ok(FDESVR_DEFAULT)
    }
    fn OnOverwrite(
        &self,
        _: Ref<'_, IFileDialog>,
        item: Ref<'_, IShellItem>,
    ) -> windows::core::Result<FDE_OVERWRITE_RESPONSE> {
        let target = item
            .as_ref()
            .and_then(|item| shell_path(item).ok())
            .map(|path| SaveDestination {
                overwrite_identity: file_identity(Path::new(&path)),
                path,
            });
        *self.0.borrow_mut() = target;
        // Let Windows display and validate its own overwrite confirmation.
        Ok(FDEOR_DEFAULT)
    }
}

pub(crate) fn choose_destination(
    window: &WebviewWindow,
    name: &str,
) -> Result<Option<SaveDestination>, &'static str> {
    let owner = window.hwnd().map_err(|_| "dialog_failed")?;
    let _apartment = StaApartment::initialize().map_err(|_| "dialog_failed")?;
    let observed = Rc::new(RefCell::new(None));
    let events: IFileDialogEvents = OverwriteEvents(observed.clone()).into();
    let dialog: IFileSaveDialog =
        unsafe { CoCreateInstance(&FileSaveDialog, None, CLSCTX_INPROC_SERVER) }
            .map_err(|_| "dialog_failed")?;
    unsafe {
        let options = dialog.GetOptions().map_err(|_| "dialog_failed")?;
        dialog
            .SetOptions(
                options
                    | FOS_FORCEFILESYSTEM
                    | FOS_NOCHANGEDIR
                    | FOS_PATHMUSTEXIST
                    | FOS_OVERWRITEPROMPT
                    | FOS_DONTADDTORECENT,
            )
            .map_err(|_| "dialog_failed")?;
        dialog
            .SetTitle(w!("\u{4fdd}\u{5b58}\u{6587}\u{4ef6}"))
            .map_err(|_| "dialog_failed")?;
        dialog
            .SetFileName(&HSTRING::from(name))
            .map_err(|_| "dialog_failed")?;
        if let Some(ext) = Path::new(name)
            .extension()
            .and_then(|ext| ext.to_str())
            .filter(|ext| !ext.is_empty())
        {
            let label = HSTRING::from(format!("{} \u{6587}\u{4ef6} (*.{ext})", ext.to_uppercase()));
            let pattern = HSTRING::from(format!("*.{ext}"));
            dialog
                .SetFileTypes(&[COMDLG_FILTERSPEC {
                    pszName: PCWSTR(label.as_ptr()),
                    pszSpec: PCWSTR(pattern.as_ptr()),
                }])
                .map_err(|_| "dialog_failed")?;
            dialog
                .SetDefaultExtension(&HSTRING::from(ext))
                .map_err(|_| "dialog_failed")?;
        }
        let subscription = dialog.Advise(&events).map_err(|_| "dialog_failed")?;
        let outcome = dialog.Show(Some(owner));
        dialog.Unadvise(subscription).map_err(|_| "dialog_failed")?;
        match outcome {
            Err(err) if err.code() == HRESULT::from_win32(1223) => return Ok(None),
            Err(_) => return Err("dialog_failed"),
            Ok(()) => {}
        }
        let item = dialog.GetResult().map_err(|_| "dialog_failed")?;
        let path = shell_path(&item).map_err(|_| "destination_invalid")?;
        let overwrite_identity = observed
            .borrow_mut()
            .take()
            .filter(|target| target.path == path)
            .and_then(|target| target.overwrite_identity);
        Ok(Some(SaveDestination {
            path,
            overwrite_identity,
        }))
    }
}

fn shell_path(item: &IShellItem) -> Result<String, &'static str> {
    let path =
        unsafe { item.GetDisplayName(SIGDN_FILESYSPATH) }.map_err(|_| "destination_invalid")?;
    let decoded = unsafe { path.to_string() };
    unsafe { CoTaskMemFree(Some(path.0.cast())) };
    decoded.map_err(|_| "destination_invalid")
}

fn file_identity(path: &Path) -> Option<String> {
    let file = OpenOptions::new()
        .access_mode(FILE_READ_ATTRIBUTES)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)
        .ok()?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0
        || info.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT) != 0
    {
        return None;
    }
    // The private pipe carries file identity and version, not just an overwrite boolean.
    Some(format!(
        "{:08x}{:08x}{:08x}{:08x}{:08x}{:08x}{:08x}{:08x}{:08x}",
        info.dwVolumeSerialNumber,
        info.nFileIndexHigh,
        info.nFileIndexLow,
        info.ftCreationTime.dwHighDateTime,
        info.ftCreationTime.dwLowDateTime,
        info.ftLastWriteTime.dwHighDateTime,
        info.ftLastWriteTime.dwLowDateTime,
        info.nFileSizeHigh,
        info.nFileSizeLow
    ))
}
