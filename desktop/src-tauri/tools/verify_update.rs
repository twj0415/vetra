use std::{env, fs, path::PathBuf, process::ExitCode};

use vetra_desktop::update_integrity::{installer_signature, public_key, verify_installer};

fn verify() -> Result<(), &'static str> {
    let mut args = env::args_os().skip(1);
    let installer = PathBuf::from(args.next().ok_or("installer path required")?);
    let signature_path = args.next().ok_or("signature path required")?;
    if args.next().is_some() {
        return Err("unexpected argument");
    }
    let filename = installer
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("installer filename required")?;
    let key = env::var("VETRA_TAURI_UPDATE_PUBLIC_KEY").map_err(|_| "public key required")?;
    let key = public_key(&key)?;
    let encoded_signature =
        fs::read_to_string(signature_path).map_err(|_| "signature read failed")?;
    let encoded_signature = encoded_signature.trim();
    let signature = installer_signature(&key, encoded_signature, filename)?;
    let (_file, size, digest) = verify_installer(&key, &signature, &installer, None)?;
    println!(
        "{}",
        serde_json::json!({ "size": size, "sha256": digest, "signature": encoded_signature })
    );
    Ok(())
}

fn main() -> ExitCode {
    match verify() {
        Ok(()) => ExitCode::SUCCESS,
        Err(reason) => {
            eprintln!("{reason}");
            ExitCode::FAILURE
        }
    }
}
