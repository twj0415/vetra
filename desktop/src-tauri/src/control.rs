use std::{fmt, io, net::SocketAddrV4, time::Duration};

use serde::{
    Deserialize, Serialize,
    de::{self, DeserializeSeed, MapAccess, Visitor},
};
use serde_json::{Map, Value, json};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use vetra_desktop_control_contract::{generated::*, validate_message};

const MAX_FRAME: usize = 1 << 20;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Error {
    Closed,
    Io,
    Invalid,
}

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Build {
    pub app_version: String,
    pub build_id: String,
}

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Session {
    protocol_version: u32,
    instance_id: String,
    epoch: u32,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum StartupStage {
    Workspace,
    Runtime,
    Recovery,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Assistant {
    Ready,
    Unavailable,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ready {
    #[serde(skip)]
    pub epoch: u32,
    #[serde(rename = "baseURL")]
    base_url: String,
    pub pid: u32,
    pub workspace_id: String,
    pub assistant: Assistant,
    launch_token: String,
    ui_bootstrap_token: String,
}

// No Debug/Serialize: the WebView uses an explicit, separate bootstrap DTO in P3.
impl Ready {
    pub fn base_url(&self) -> &str {
        &self.base_url
    }
    pub fn launch_token(&self) -> &str {
        &self.launch_token
    }
    pub fn ui_bootstrap_token(&self) -> &str {
        &self.ui_bootstrap_token
    }

    pub(crate) fn matches_child(&self, pid: u32) -> bool {
        self.pid == pid
            && self
                .base_url
                .strip_prefix("http://")
                .and_then(|s| s.strip_suffix("/api"))
                .and_then(|s| s.parse::<SocketAddrV4>().ok())
                .is_some_and(|address| {
                    address.ip().octets() == [127, 0, 0, 1] && address.port() != 0
                })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Envelope {
    #[serde(flatten)]
    session: Session,
    kind: String,
    #[serde(flatten)]
    build: Option<Build>,
    event: Option<String>,
    sequence: Option<String>,
    request_id: Option<String>,
    method: Option<String>,
    ok: Option<bool>,
    payload: Option<Value>,
    error: Option<ShutdownError>,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum StartupFailure {
    WorkspaceUnavailable,
    RuntimeStartFailed,
    RuntimeNotReady,
}

#[derive(Deserialize)]
struct ShutdownError {
    outcome: Outcome,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Outcome {
    NotStarted,
    Unknown,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Preparation {
    preparation_id: String,
}

pub(crate) enum Start {
    Progress(StartupStage),
    Failed(StartupFailure),
    Ready(Ready),
}

pub(crate) struct Protocol {
    session: Session,
    build: Build,
    sequence: u64,
    last_stage: Option<StartupStage>,
    next_id: u64,
}

impl Protocol {
    pub(crate) fn new(build: Build, epoch: u32) -> Result<Self, Error> {
        let mut nonce = [0; 16];
        getrandom::fill(&mut nonce).map_err(|_| Error::Io)?;
        use fmt::Write;
        let mut instance_id = String::with_capacity(32);
        for byte in nonce {
            write!(instance_id, "{byte:02x}").map_err(|_| Error::Io)?;
        }
        Ok(Self {
            session: Session {
                protocol_version: PROTOCOL_VERSION,
                instance_id,
                epoch,
            },
            build,
            sequence: 0,
            last_stage: None,
            next_id: 1,
        })
    }

    pub(crate) fn hello(&self) -> Value {
        json!({"kind": KIND_HELLO, "protocolVersion": self.session.protocol_version,
            "instanceId": self.session.instance_id, "epoch": self.session.epoch,
            "appVersion": self.build.app_version, "buildId": self.build.build_id, "payload": {"mode": "desktop"}})
    }

    fn envelope(&self, value: Value) -> Result<Envelope, Error> {
        let env: Envelope = serde_json::from_value(value).map_err(|_| Error::Invalid)?;
        if env.session != self.session {
            return Err(Error::Invalid);
        }
        Ok(env)
    }

    pub(crate) fn acknowledge(&self, value: Value) -> Result<(), Error> {
        let env = self.envelope(value)?;
        if env.kind != KIND_HELLO_ACK || env.build.as_ref() != Some(&self.build) {
            return Err(Error::Invalid);
        }
        Ok(())
    }

    pub(crate) fn startup_event(&mut self, value: Value, pid: u32) -> Result<Start, Error> {
        let env = self.envelope(value)?;
        let sequence = env
            .sequence
            .and_then(|s| s.parse().ok())
            .ok_or(Error::Invalid)?;
        if env.kind != KIND_EVENT || sequence != self.sequence + 1 {
            return Err(Error::Invalid);
        }
        self.sequence = sequence;
        let payload = env.payload.ok_or(Error::Invalid)?;
        match env.event.as_deref() {
            Some(EVENT_STARTUP_PROGRESS) => {
                #[derive(Deserialize)]
                struct Progress {
                    stage: StartupStage,
                }
                let Progress { stage } = decode(payload)?;
                if !matches!(
                    (self.last_stage, stage),
                    (None, StartupStage::Workspace)
                        | (Some(StartupStage::Workspace), StartupStage::Runtime)
                        | (Some(StartupStage::Runtime), StartupStage::Recovery)
                ) {
                    return Err(Error::Invalid);
                }
                self.last_stage = Some(stage);
                Ok(Start::Progress(stage))
            }
            Some(EVENT_STARTUP_FAILED) => {
                #[derive(Deserialize)]
                struct Failed {
                    reason: StartupFailure,
                }
                Ok(Start::Failed(decode::<Failed>(payload)?.reason))
            }
            Some(EVENT_RUNTIME_READY)
                if env.build.as_ref() == Some(&self.build)
                    && self.last_stage == Some(StartupStage::Recovery) =>
            {
                let ready: Ready = decode(payload)?;
                if !ready.matches_child(pid) {
                    return Err(Error::Invalid);
                }
                Ok(Start::Ready(Ready {
                    epoch: self.session.epoch,
                    ..ready
                }))
            }
            _ => Err(Error::Invalid),
        }
    }

    pub(crate) fn request(
        &mut self,
        method: &'static str,
        timeout: Duration,
        payload: Value,
    ) -> (String, Value) {
        let id = self.next_id.to_string();
        self.next_id += 1;
        let message = json!({"kind": KIND_REQUEST, "protocolVersion": self.session.protocol_version,
            "instanceId": self.session.instance_id, "epoch": self.session.epoch,
            "requestId": id, "method": method, "timeoutMs": timeout.as_millis().clamp(1, 30_000), "payload": payload});
        (id, message)
    }

    pub(crate) fn response(
        &self,
        value: Value,
        method: &str,
        id: &str,
    ) -> Result<Result<Value, Outcome>, Error> {
        let env = self.envelope(value)?;
        if env.kind != KIND_RESPONSE
            || env.method.as_deref() != Some(method)
            || env.request_id.as_deref() != Some(id)
        {
            return Err(Error::Invalid);
        }
        match env.ok {
            Some(true) => Ok(Ok(env.payload.ok_or(Error::Invalid)?)),
            Some(false) => Ok(Err(env.error.ok_or(Error::Invalid)?.outcome)),
            None => Err(Error::Invalid),
        }
    }
}

pub(crate) fn decode<T: de::DeserializeOwned>(value: Value) -> Result<T, Error> {
    serde_json::from_value(value).map_err(|_| Error::Invalid)
}

pub(crate) async fn read_frame(input: &mut (impl AsyncRead + Unpin)) -> Result<Value, Error> {
    let mut header = [0; 4];
    if input.read(&mut header[..1]).await.map_err(|_| Error::Io)? == 0 {
        return Err(Error::Closed);
    }
    input.read_exact(&mut header[1..]).await.map_err(frame_io)?;
    let size = u32::from_be_bytes(header) as usize;
    if !(1..=MAX_FRAME).contains(&size) {
        return Err(Error::Invalid);
    }
    let mut bytes = vec![0; size];
    input.read_exact(&mut bytes).await.map_err(frame_io)?;
    parse(&bytes)
}

fn frame_io(error: io::Error) -> Error {
    if error.kind() == io::ErrorKind::UnexpectedEof {
        Error::Invalid
    } else {
        Error::Io
    }
}

pub(crate) async fn write_frame(
    output: &mut (impl AsyncWrite + Unpin),
    value: &Value,
) -> Result<(), Error> {
    let bytes = serde_json::to_vec(value).map_err(|_| Error::Invalid)?;
    if !(1..=MAX_FRAME).contains(&bytes.len()) || !validate_message(value) {
        return Err(Error::Invalid);
    }
    output
        .write_all(&(bytes.len() as u32).to_be_bytes())
        .await
        .map_err(|_| Error::Io)?;
    output.write_all(&bytes).await.map_err(|_| Error::Io)?;
    output.flush().await.map_err(|_| Error::Io)
}

fn parse(bytes: &[u8]) -> Result<Value, Error> {
    let mut reader = serde_json::Deserializer::from_slice(bytes);
    let value = Strict(0)
        .deserialize(&mut reader)
        .map_err(|_| Error::Invalid)?;
    reader.end().map_err(|_| Error::Invalid)?;
    validate_message(&value)
        .then_some(value)
        .ok_or(Error::Invalid)
}

// Deserialize with Serde, but reject duplicates, oversized collections and non-integer numbers
// before a JSON Value would discard the original distinction.
struct Strict(u8);

impl<'de> DeserializeSeed<'de> for Strict {
    type Value = Value;
    fn deserialize<D: de::Deserializer<'de>>(self, d: D) -> Result<Value, D::Error> {
        if self.0 > 8 {
            return Err(de::Error::custom("message depth"));
        }
        d.deserialize_any(self)
    }
}

impl<'de> Visitor<'de> for Strict {
    type Value = Value;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a bounded control value")
    }
    fn visit_bool<E: de::Error>(self, v: bool) -> Result<Value, E> {
        Ok(v.into())
    }
    fn visit_str<E: de::Error>(self, v: &str) -> Result<Value, E> {
        Ok(v.into())
    }
    fn visit_string<E: de::Error>(self, v: String) -> Result<Value, E> {
        Ok(v.into())
    }
    fn visit_unit<E: de::Error>(self) -> Result<Value, E> {
        Ok(Value::Null)
    }
    fn visit_i64<E: de::Error>(self, v: i64) -> Result<Value, E> {
        Ok(v.into())
    }
    fn visit_u64<E: de::Error>(self, v: u64) -> Result<Value, E> {
        i64::try_from(v)
            .map(Value::from)
            .map_err(|_| E::custom("integer range"))
    }
    fn visit_seq<A: de::SeqAccess<'de>>(self, mut input: A) -> Result<Value, A::Error> {
        let mut items = Vec::new();
        while let Some(item) = input.next_element_seed(Strict(self.0 + 1))? {
            if items.len() >= crate::MAX_EXPORT_ITEMS {
                return Err(de::Error::custom("message array size"));
            }
            items.push(item);
        }
        Ok(Value::Array(items))
    }
    fn visit_map<A: MapAccess<'de>>(self, mut input: A) -> Result<Value, A::Error> {
        let mut object = Map::new();
        while let Some(name) = input.next_key::<String>()? {
            if object.len() >= 16 || object.contains_key(&name) {
                return Err(de::Error::custom("message keys"));
            }
            object.insert(name, input.next_value_seed(Strict(self.0 + 1))?);
        }
        Ok(object.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn frames_reject_partial_oversize_and_bad_wire_json() {
        let protocol = Protocol::new(
            Build {
                app_version: "dev".into(),
                build_id: "dev".into(),
            },
            1,
        )
        .unwrap();
        let mut packed = Vec::new();
        write_frame(&mut packed, &protocol.hello()).await.unwrap();
        assert_eq!(
            read_frame(&mut packed.as_slice()).await,
            Ok(protocol.hello())
        );
        assert_eq!(read_frame(&mut &packed[..2]).await, Err(Error::Invalid));
        assert_eq!(
            read_frame(&mut &packed[..packed.len() - 1]).await,
            Err(Error::Invalid)
        );
        assert_eq!(
            read_frame(&mut &((MAX_FRAME + 1) as u32).to_be_bytes()[..]).await,
            Err(Error::Invalid)
        );
        assert_eq!(read_frame(&mut &[][..]).await, Err(Error::Closed));
        let hello = protocol.hello().to_string();
        for replacement in [
            "\"epoch\":1.0",
            "\"epoch\":1e0",
            "\"epoch\":2,\"epoch\":1",
            "\"epoch\":[]",
        ] {
            assert_eq!(
                parse(hello.replace("\"epoch\":1", replacement).as_bytes()),
                Err(Error::Invalid)
            );
        }
        assert_eq!(
            parse(format!("{hello} null").as_bytes()),
            Err(Error::Invalid)
        );
    }
}
