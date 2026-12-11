use std::{
    fs::{File, OpenOptions},
    io::{Read, Seek},
    os::windows::fs::OpenOptionsExt,
    path::Path,
};

use base64::{Engine as _, engine::general_purpose::STANDARD};
use minisign_verify::{PublicKey, Signature};
use sha2::{Digest, Sha256};

const FILE_SHARE_READ: u32 = 1;
pub const MAX_INSTALLER: u64 = 2 * 1024 * 1024 * 1024;

const INVALID_SIGNATURE: &str = "update_signature_invalid";
const DISK_UNAVAILABLE: &str = "update_disk_unavailable";

fn decode(value: &str) -> Result<String, &'static str> {
    STANDARD
        .decode(value.trim())
        .ok()
        .and_then(|value| String::from_utf8(value).ok())
        .ok_or(INVALID_SIGNATURE)
}

pub fn public_key(value: &str) -> Result<PublicKey, &'static str> {
    PublicKey::decode(&decode(value)?).map_err(|_| INVALID_SIGNATURE)
}

pub fn installer_signature(
    key: &PublicKey,
    value: &str,
    filename: &str,
) -> Result<Signature, &'static str> {
    if value.len() > 4096 {
        return Err(INVALID_SIGNATURE);
    }
    let signature = Signature::decode(&decode(value)?).map_err(|_| INVALID_SIGNATURE)?;
    if signature
        .trusted_comment()
        .split('\t')
        .find_map(|part| part.strip_prefix("file:"))
        != Some(filename)
    {
        return Err(INVALID_SIGNATURE);
    }
    key.verify_stream(&signature)
        .map_err(|_| INVALID_SIGNATURE)?;
    Ok(signature)
}

// The caller can retain the handle to prevent modification before launching the installer.
pub fn verify_installer(
    key: &PublicKey,
    signature: &Signature,
    path: &Path,
    expected: Option<(u64, &str)>,
) -> Result<(File, u64, String), &'static str> {
    let mut file = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(path)
        .map_err(|_| DISK_UNAVAILABLE)?;
    let size = file.metadata().map_err(|_| DISK_UNAVAILABLE)?.len();
    if !(2..=MAX_INSTALLER).contains(&size)
        || expected.is_some_and(|(expected_size, _)| expected_size != size)
    {
        return Err(INVALID_SIGNATURE);
    }
    let mut stream = key
        .verify_stream(signature)
        .map_err(|_| INVALID_SIGNATURE)?;
    let mut hash = Sha256::new();
    let mut chunk = vec![0_u8; 1024 * 1024];
    if file.read_exact(&mut chunk[..2]).is_err() || chunk[..2] != *b"MZ" {
        return Err(INVALID_SIGNATURE);
    }
    file.rewind().map_err(|_| DISK_UNAVAILABLE)?;
    loop {
        let read = file.read(&mut chunk).map_err(|_| DISK_UNAVAILABLE)?;
        if read == 0 {
            break;
        }
        stream.update(&chunk[..read]);
        hash.update(&chunk[..read]);
    }
    let digest = format!("{:x}", hash.finalize());
    if expected.is_some_and(|(_, expected_digest)| expected_digest != digest) {
        return Err(INVALID_SIGNATURE);
    }
    stream.finalize().map_err(|_| INVALID_SIGNATURE)?;
    Ok((file, size, digest))
}
