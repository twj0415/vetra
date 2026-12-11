use std::{
    fs,
    io::{self, Read},
    os::windows::{
        fs::MetadataExt,
        io::{FromRawHandle, OwnedHandle},
    },
    path::{Path, PathBuf},
};

use serde::Deserialize;
use sha2::{Digest, Sha256};
use windows_sys::Win32::{
    Foundation::{ERROR_ALREADY_EXISTS, GetLastError},
    Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT,
    System::Threading::CreateMutexW,
};

const MARKER: &str = ".vetra-rollback";
const MARKER_CONTENT: &[u8] = b"Vetra rollback v1\r\n";
const BACKUP_PREFIX: &str = ".vetra-rollback-";
const MANIFEST: &str = "vetra-components.json";
const ROOT_FILES: &str = ".installed-root-files.txt";
const EXECUTABLES: [&str; 2] = ["Vetra.exe", "vetra-sidecar.exe"];

#[derive(Deserialize)]
struct Manifest {
    format: u32,
    platform: String,
    files: Vec<Component>,
}

#[derive(Deserialize)]
struct Component {
    path: String,
    size: u64,
    sha256: String,
}

pub(crate) fn prune_after_startup() -> io::Result<()> {
    let executable = dunce::canonicalize(std::env::current_exe()?)?;
    let Some(active) = executable.parent().filter(|dir| {
        dir.file_name()
            .is_some_and(|name| name.eq_ignore_ascii_case("vetra"))
            && installed_package(dir)
    }) else {
        return Ok(());
    };

    // NSIS uses the lifetime of this named object to exclude installers.
    let name: Vec<u16> = "Local\\vetra.Installation"
        .encode_utf16()
        .chain([0])
        .collect();
    let handle = unsafe { CreateMutexW(std::ptr::null(), 0, name.as_ptr()) };
    let result = unsafe { GetLastError() };
    if handle.is_null() {
        return Err(io::Error::from_raw_os_error(result as i32));
    }
    let _lock = unsafe { OwnedHandle::from_raw_handle(handle) };
    if result == ERROR_ALREADY_EXISTS {
        return Ok(());
    }

    prune(active)
}

fn prune(active: &Path) -> io::Result<()> {
    let parent = active
        .parent()
        .ok_or_else(|| io::Error::other("missing installation parent"))?;
    let mut backups = Vec::new();
    for entry in fs::read_dir(parent)? {
        let entry = entry?;
        if !entry
            .file_name()
            .to_str()
            .is_some_and(|name| name.starts_with(BACKUP_PREFIX))
        {
            continue;
        }
        let backup = entry.path();
        if !plain_metadata(&backup)?.is_some_and(|meta| meta.is_dir()) {
            continue;
        }
        let marker = backup.join(MARKER);
        if let Some(meta) = plain_metadata(&marker)?.filter(|meta| meta.is_file())
            && meta.len() == MARKER_CONTENT.len() as u64
            && fs::read(marker)? == MARKER_CONTENT
        {
            backups.push((meta.modified()?, backup));
        }
    }

    let Some((newest, retained)) = backups.iter().max_by_key(|(time, _)| *time) else {
        return Ok(());
    };
    if !installed_package(retained) {
        return Ok(());
    }
    let newest = *newest;
    let mut result = Ok(());
    for (time, backup) in backups {
        // Equal timestamps cannot establish which of those backups is newer.
        if time < newest
            && let Err(error) = remove_old_payload(&backup)
        {
            result = Err(error);
        }
    }
    result
}

fn installed_package(dir: &Path) -> bool {
    [MANIFEST, ROOT_FILES, EXECUTABLES[0], EXECUTABLES[1]]
        .into_iter()
        .all(|name| {
            plain_metadata(&dir.join(name)).is_ok_and(|meta| meta.is_some_and(|m| m.is_file()))
        })
}

fn plain_metadata(path: &Path) -> io::Result<Option<fs::Metadata>> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0 => Ok(Some(meta)),
        Ok(_) => Ok(None),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn remove_old_payload(backup: &Path) -> io::Result<()> {
    let path = backup.join(MANIFEST);
    let Some(meta) = plain_metadata(&path)?.filter(|meta| meta.is_file()) else {
        return Ok(());
    };
    const MAX_MANIFEST_BYTES: u64 = 8 * 1024 * 1024;
    let mut bytes = Vec::new();
    fs::File::open(&path)?
        .take(MAX_MANIFEST_BYTES + 1)
        .read_to_end(&mut bytes)?;
    if meta.len() > MAX_MANIFEST_BYTES || bytes.len() as u64 > MAX_MANIFEST_BYTES {
        return Err(io::Error::other("rollback manifest is too large"));
    }
    let manifest: Manifest = serde_json::from_slice(&bytes)?;
    if manifest.format != 1
        || manifest.platform != "windows-amd64"
        || !EXECUTABLES
            .into_iter()
            .all(|name| manifest.files.iter().any(|file| file.path == name))
        || manifest.files.iter().any(|file| {
            !file.path.split('/').all(valid_path_part)
                || [MANIFEST, MARKER, ROOT_FILES, "Uninstall.exe"]
                    .iter()
                    .any(|name| file.path.eq_ignore_ascii_case(name))
                || file.sha256.len() != 64
                || !file.sha256.bytes().all(|byte| byte.is_ascii_hexdigit())
        })
    {
        return Err(io::Error::other("invalid rollback manifest"));
    }
    for file in manifest.files {
        let mut path = PathBuf::from(backup);
        let mut parts = file.path.split('/').peekable();
        while let Some(part) = parts.next() {
            path.push(part);
            if parts.peek().is_none() {
                remove_matching_file(backup, &path, &file)?;
            } else if !plain_metadata(&path)?.is_some_and(|meta| meta.is_dir()) {
                break;
            }
        }
    }
    for name in [ROOT_FILES, "Uninstall.exe", MANIFEST, MARKER] {
        let path = backup.join(name);
        if plain_metadata(&path)?.is_some_and(|meta| meta.is_file()) {
            fs::remove_file(path)?;
        }
    }
    let _ = fs::remove_dir(backup);
    Ok(())
}

fn valid_path_part(part: &str) -> bool {
    if part.is_empty()
        || part.ends_with([' ', '.'])
        || part
            .chars()
            .any(|ch| ch.is_control() || "\\:<>\"|?*".contains(ch))
    {
        return false;
    }
    let stem = part.split('.').next().unwrap_or_default().trim_end();
    let stem = stem.to_ascii_uppercase();
    !matches!(stem.as_str(), "CON" | "NUL" | "PRN" | "AUX")
        && !["COM", "LPT"].iter().any(|prefix| {
            stem.strip_prefix(prefix).is_some_and(|suffix| {
                matches!(
                    suffix,
                    "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        })
}

fn remove_matching_file(backup: &Path, path: &Path, component: &Component) -> io::Result<()> {
    if !plain_metadata(path)?.is_some_and(|meta| meta.is_file() && meta.len() == component.size) {
        return Ok(());
    }
    let mut hash = Sha256::new();
    let read = io::copy(&mut fs::File::open(path)?, &mut hash)?;
    if read != component.size
        || !format!("{:x}", hash.finalize()).eq_ignore_ascii_case(&component.sha256)
    {
        return Ok(());
    }
    fs::remove_file(path)?;
    for dir in path.ancestors().skip(1).take_while(|dir| *dir != backup) {
        if fs::remove_dir(dir).is_err() {
            break;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::time::{Duration, UNIX_EPOCH};

    #[test]
    fn prunes_only_older_marked_packages_and_preserves_user_files() {
        let test_executable = std::env::current_exe().unwrap();
        let root = test_executable.parent().unwrap().join(format!(
            "vetra-rollback-test-{:x}",
            getrandom::u64().unwrap()
        ));
        fs::create_dir(&root).unwrap();
        let active = root.join("vetra");
        let newest = root.join(".vetra-rollback-new");
        let older = root.join(".vetra-rollback-old");
        let no_user_files = root.join(".vetra-rollback-clean");
        let unmarked = root.join("old-temp-backup");
        let invalid = root.join(".vetra-rollback-invalid");
        for package in [
            &active,
            &newest,
            &older,
            &no_user_files,
            &unmarked,
            &invalid,
        ] {
            fs::create_dir_all(package.join("runtime")).unwrap();
            let files = [EXECUTABLES[0], EXECUTABLES[1], "runtime/shipped.bin"];
            let payload = b"hello";
            let digest = format!("{:x}", Sha256::digest(payload));
            let entries: Vec<_> = files
                .iter()
                .map(|name| {
                    fs::write(package.join(name), payload).unwrap();
                    json!({"path": name, "size": payload.len(), "sha256": digest})
                })
                .collect();
            fs::write(
                package.join(MANIFEST),
                json!({"format": 1, "platform": "windows-amd64", "files": entries}).to_string(),
            )
            .unwrap();
            fs::write(package.join(ROOT_FILES), "").unwrap();
            fs::write(package.join("Uninstall.exe"), payload).unwrap();
        }
        for (backup, timestamp) in [
            (&older, 0),
            (&no_user_files, 5),
            (&invalid, 10),
            (&newest, 20),
        ] {
            let marker = backup.join(MARKER);
            fs::write(&marker, MARKER_CONTENT).unwrap();
            fs::OpenOptions::new()
                .write(true)
                .open(marker)
                .unwrap()
                .set_modified(UNIX_EPOCH + Duration::from_secs(1_700_000_000 + timestamp))
                .unwrap();
        }
        fs::write(older.join("runtime/user-data.bin"), "keep").unwrap();
        fs::write(older.join("Vetra.exe"), "edits").unwrap();
        let mut bad: serde_json::Value =
            serde_json::from_slice(&fs::read(invalid.join(MANIFEST)).unwrap()).unwrap();
        bad["files"][2]["path"] = json!("../vetra/Vetra.exe");
        fs::write(invalid.join(MANIFEST), bad.to_string()).unwrap();

        assert!(prune(&active).is_err());
        assert_eq!(
            fs::read(older.join("runtime/user-data.bin")).unwrap(),
            b"keep"
        );
        assert_eq!(fs::read(older.join("Vetra.exe")).unwrap(), b"edits");
        assert!(!older.join("runtime/shipped.bin").exists());
        assert!(!older.join("vetra-sidecar.exe").exists());
        assert!(!older.join("Uninstall.exe").exists());
        assert!(!older.join(MARKER).exists());
        assert!(!no_user_files.exists());
        for untouched in [&active, &newest, &unmarked, &invalid] {
            assert_eq!(fs::read(untouched.join("Vetra.exe")).unwrap(), b"hello");
            assert!(untouched.join("runtime/shipped.bin").is_file());
        }
        fs::remove_dir_all(root).unwrap();
    }
}
