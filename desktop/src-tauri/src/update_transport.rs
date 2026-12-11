use std::{
    fs::File,
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use minisign_verify::{PublicKey, Signature};
use reqwest::{Client, StatusCode, Url, header};
use semver::Version;
use serde::Deserialize;
use tokio::{fs, io::AsyncWriteExt};
use vetra_desktop::update_integrity::{
    MAX_INSTALLER, installer_signature, public_key, verify_installer,
};

const MAX_FEED: usize = 128 * 1024;

pub(crate) struct Transport {
    client: Client,
    endpoint: Url,
    pub(crate) key: PublicKey,
}

#[derive(Deserialize)]
struct Feed {
    version: Version,
    #[serde(default)]
    notes: String,
    platforms: Platforms,
}

#[derive(Deserialize)]
struct Platforms {
    #[serde(rename = "windows-x86_64")]
    windows: Artifact,
}

#[derive(Deserialize)]
struct Artifact {
    url: Url,
    signature: String,
    sha256: String,
    size: u64,
}

pub(crate) struct Target {
    pub(crate) version: Version,
    pub(crate) notes: String,
    pub(crate) digest: String,
    pub(crate) size: u64,
    url: Url,
    signature: Signature,
}

pub(crate) struct VerifiedInstaller {
    pub(crate) path: PathBuf,
    // Deny writers and replacement until CreateProcess opens the checked file.
    _handle: File,
}

impl Transport {
    pub(crate) fn new(
        endpoint: &str,
        key: &str,
        allow_test_http: bool,
    ) -> Result<Self, &'static str> {
        let endpoint = Url::parse(endpoint).map_err(|_| "update_configuration_invalid")?;
        let loopback =
            matches!(endpoint.host(), Some(url_host) if url_host.to_string() == "127.0.0.1");
        if !safe_url(&endpoint)
            || !(endpoint.scheme() == "https"
                || allow_test_http && loopback && endpoint.scheme() == "http")
        {
            return Err("update_configuration_invalid");
        }
        let key = public_key(key).map_err(|_| "update_configuration_invalid")?;
        let mut builder = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(30));
        if !allow_test_http {
            builder = builder.https_only(true);
        } else {
            builder = builder.no_proxy();
        }
        let client = builder
            .build()
            .map_err(|_| "update_configuration_invalid")?;
        Ok(Self {
            client,
            endpoint,
            key,
        })
    }

    pub(crate) async fn check(&self, installed: &Version) -> Result<Option<Target>, &'static str> {
        let mut response = self
            .client
            .get(self.endpoint.clone())
            .header(
                header::USER_AGENT,
                format!("Vetra-Desktop-Updater/v{installed}"),
            )
            .header(header::ACCEPT, "application/json")
            .timeout(Duration::from_secs(30))
            .send()
            .await
            .map_err(|_| "update_feed_unavailable")?;
        if response.status() == StatusCode::NO_CONTENT {
            return Ok(None);
        }
        if response.status() != StatusCode::OK {
            return Err("update_feed_unavailable");
        }
        let mut body = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "update_feed_unavailable")?
        {
            if body.len().saturating_add(chunk.len()) > MAX_FEED {
                return Err("update_feed_invalid");
            }
            body.extend_from_slice(&chunk);
        }
        let feed: Feed = serde_json::from_slice(&body).map_err(|_| "update_feed_invalid")?;
        if !feed.version.pre.is_empty() || !feed.version.build.is_empty() {
            return Err("update_feed_invalid");
        }
        if feed.version <= *installed {
            return Ok(None);
        }
        let artifact = feed.platforms.windows;
        let filename = format!("vetra-v{}-windows-amd64-tauri-setup.exe", feed.version);
        if artifact.url.origin() != self.endpoint.origin()
            || !safe_url(&artifact.url)
            || artifact.size == 0
            || artifact.size > MAX_INSTALLER
            || !is_sha256(&artifact.sha256)
            || artifact
                .url
                .path_segments()
                .and_then(|mut parts| parts.next_back())
                != Some(filename.as_str())
            || artifact.signature.len() > 4096
        {
            return Err("update_feed_invalid");
        }
        let signature = installer_signature(&self.key, &artifact.signature, &filename)?;
        Ok(Some(Target {
            version: feed.version,
            notes: feed.notes,
            digest: artifact.sha256,
            size: artifact.size,
            url: artifact.url,
            signature,
        }))
    }

    pub(crate) async fn download(
        &self,
        target: &Target,
        directory: &Path,
        mut progress: impl FnMut(u64, u64, bool),
    ) -> Result<PathBuf, &'static str> {
        fs::create_dir_all(directory).await.map_err(disk_error)?;
        let final_path = directory.join(format!("{}.exe", target.digest));
        let partial = directory.join(format!("{}.part", target.digest));
        let final_file_exists = fs::try_exists(&final_path).await.map_err(disk_error)?;
        let mut partial_file = if final_file_exists {
            final_path.clone()
        } else {
            partial.clone()
        };
        if !final_file_exists {
            for attempt in 0..3 {
                let resumed = match fs::metadata(&partial).await {
                    Ok(metadata) if metadata.len() > target.size => {
                        fs::remove_file(&partial)
                            .await
                            .map_err(|_| "update_disk_unavailable")?;
                        0
                    }
                    Ok(metadata) => metadata.len(),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => 0,
                    Err(error) => return Err(disk_error(error)),
                };
                if resumed == target.size {
                    break;
                }
                if attempt > 0 {
                    progress(resumed, 0, true);
                    tokio::time::sleep(Duration::from_secs(attempt)).await;
                }
                match self
                    .download_once(target, &partial, resumed, &mut progress)
                    .await
                {
                    Ok(()) => break,
                    Err("update_download_interrupted") if attempt < 2 => continue,
                    Err(error) => return Err(error),
                }
            }
        }
        progress(target.size, 0, false);
        let installer = self.verify(target, &partial_file).await;
        if let Err("update_signature_invalid") = installer {
            let _ = fs::remove_file(&partial_file).await;
            return Err("update_signature_invalid");
        }
        drop(installer?);
        if !final_file_exists {
            fs::rename(&partial_file, &final_path)
                .await
                .map_err(|_| "update_disk_unavailable")?;
            partial_file = final_path;
        }
        Ok(partial_file)
    }

    async fn download_once(
        &self,
        target: &Target,
        path: &Path,
        resume: u64,
        mut progress: impl FnMut(u64, u64, bool),
    ) -> Result<(), &'static str> {
        if resume >= target.size {
            return Err("update_signature_invalid");
        }
        let mut request = self
            .client
            .get(target.url.clone())
            .header(
                header::USER_AGENT,
                format!("Vetra-Desktop-Updater/v{}", target.version),
            )
            .header(header::ACCEPT_ENCODING, "identity");
        if resume > 0 {
            request = request.header(header::RANGE, format!("bytes={resume}-"));
        }
        let mut response = request
            .timeout(Duration::from_secs(20 * 60))
            .send()
            .await
            .map_err(|_| "update_download_interrupted")?;
        let start = match response.status() {
            StatusCode::OK => 0,
            StatusCode::PARTIAL_CONTENT if resume > 0 => {
                let range = format!("bytes {resume}-{}/{}", target.size - 1, target.size);
                if response
                    .headers()
                    .get(header::CONTENT_RANGE)
                    .and_then(|value| value.to_str().ok())
                    != Some(range.as_str())
                {
                    return Err("update_feed_invalid");
                }
                resume
            }
            status if status.is_server_error() || status == StatusCode::TOO_MANY_REQUESTS => {
                return Err("update_download_interrupted");
            }
            _ => return Err("update_feed_invalid"),
        };
        if response
            .content_length()
            .is_some_and(|len| len != target.size - start)
        {
            return Err("update_feed_invalid");
        }
        let mut options = fs::OpenOptions::new();
        options.create(true).write(true);
        if start > 0 {
            options.append(true);
        } else {
            options.truncate(true);
        }
        let mut file = options.open(path).await.map_err(disk_error)?;
        let began = Instant::now();
        let mut received = start;
        progress(received, 0, false);
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "update_download_interrupted")?
        {
            received += chunk.len() as u64;
            if received > target.size {
                return Err("update_feed_invalid");
            }
            file.write_all(&chunk)
                .await
                .map_err(|_| "update_disk_unavailable")?;
            let rate = (received - start) as f64 / began.elapsed().as_secs_f64().max(0.25);
            progress(received, rate as u64, false);
        }
        file.sync_all()
            .await
            .map_err(|_| "update_disk_unavailable")?;
        if received != target.size {
            return Err("update_download_interrupted");
        }
        Ok(())
    }

    pub(crate) async fn verify(
        &self,
        target: &Target,
        path: &Path,
    ) -> Result<VerifiedInstaller, &'static str> {
        let key = self.key.clone();
        let signature = target.signature.clone();
        let digest = target.digest.clone();
        let size = target.size;
        let path = path.to_owned();
        tokio::task::spawn_blocking(move || {
            let (file, _, _) = verify_installer(&key, &signature, &path, Some((size, &digest)))?;
            Ok(VerifiedInstaller {
                path,
                _handle: file,
            })
        })
        .await
        .map_err(|_| "update_verification_failed")?
    }
}

pub(crate) fn is_sha256(digest: &str) -> bool {
    digest.len() == 64
        && digest
            .bytes()
            .all(|ch| ch.is_ascii_digit() || (b'a'..=b'f').contains(&ch))
}

fn safe_url(url: &Url) -> bool {
    url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
        && url.query().is_none()
}

fn disk_error(_error: std::io::Error) -> &'static str {
    #[cfg(test)]
    eprintln!("updater I/O error: {_error}");
    "update_disk_unavailable"
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};
    use std::{
        io::{BufRead, BufReader, Write},
        net::TcpListener,
        thread,
    };

    // Public fixture generated by the pinned Tauri CLI. The test key never ships.
    const KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDE5NkE0REJCN0JBQzQ3MzkKUldRNVI2eDd1MDFxR1JLWlRBc0NoQVJCaEV4K2FMOGs1Tm1Ia0VxT2Y3YVVSMmpFZURxR0kyTC8K";
    const SIGNATURE: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVRNVI2eDd1MDFxR1psSWhiY3NEdHl4UC9BYzVnYXNBVEM3YVZYRkRGOTNPODY1bHpTVGt2WnNySHVXc1NqL29tZkYyNEFNKzdWeEIzbEZwMko1VGZHemVpNk5ZNWZEbXdZPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk1NDA5ODEzCWZpbGU6dmV0cmEtdjkuMC4wLXdpbmRvd3MtYW1kNjQtdGF1cmktc2V0dXAuZXhlCmtFazEzN3FzaWdTYUczbm41SEtOdG9CRGovN0hlSzJqeU9RbU9BaW43eDY5RHh2aFNla21XbklabGU3d3ZsMDBTNC90Q2dYbFhGbGU3NlJvYXBvT0JBPT0K";
    const SAMPLE: &[u8] = b"MZvetra updater fixture";

    #[tokio::test]
    async fn resumes_and_verifies_signed_installer() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let mut id = [0_u8; 16];
        getrandom::fill(&mut id).unwrap();
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("vetra-update-{:032x}", u128::from_be_bytes(id)));
        let digest = format!("{:x}", Sha256::digest(SAMPLE));
        let feed = serde_json::json!({
            "version": "9.0.0",
            "platforms": {"windows-x86_64": {
                "url": format!("{origin}/vetra-v9.0.0-windows-amd64-tauri-setup.exe"),
                "size": SAMPLE.len(), "sha256": digest, "signature": SIGNATURE
            }}
        });
        let worker = thread::spawn(move || {
            for request in 0..3 {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                let mut input = BufReader::new(&socket);
                let mut headers = String::new();
                loop {
                    let mut line = String::new();
                    if input.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                        break;
                    }
                    headers.push_str(&line.to_ascii_lowercase());
                }
                match request {
                    0 => {
                        let body = feed.to_string();
                        write!(socket, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
                    }
                    1 => {
                        write!(
                            socket,
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            SAMPLE.len()
                        )
                        .unwrap();
                        socket.write_all(&SAMPLE[..8]).unwrap();
                        thread::sleep(Duration::from_millis(250));
                    }
                    _ => {
                        assert!(headers.contains("range: bytes=8-\r\n"));
                        write!(socket, "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 8-{}/{}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", SAMPLE.len() - 1, SAMPLE.len(), SAMPLE.len() - 8).unwrap();
                        socket.write_all(&SAMPLE[8..]).unwrap();
                    }
                }
            }
        });
        let endpoint = format!("{origin}/update.json");
        assert!(Transport::new(&endpoint, KEY, false).is_err());
        let transport = Transport::new(&endpoint, KEY, true).unwrap();
        let mut target = transport
            .check(&Version::new(1, 0, 0))
            .await
            .unwrap()
            .unwrap();
        let mut reconnected = false;
        let installer = transport
            .download(&target, &root, |received, _, reconnecting| {
                if reconnecting {
                    assert_eq!(received, 8);
                    reconnected = true;
                }
            })
            .await
            .unwrap();
        assert!(reconnected);
        assert_eq!(fs::read(&installer).await.unwrap(), SAMPLE);
        worker.join().unwrap();

        let mut tampered = SAMPLE.to_vec();
        tampered[3] ^= 1;
        fs::write(&installer, &tampered).await.unwrap();
        target.digest = format!("{:x}", Sha256::digest(&tampered));
        assert!(matches!(
            transport.verify(&target, &installer).await,
            Err("update_signature_invalid")
        ));
        fs::remove_file(&installer).await.unwrap();
        fs::remove_dir(&root).await.unwrap();
    }
}
