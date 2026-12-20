//! Shared wire format for the desktop app, command line and stdio MCP server.
use clap::{Args, Subcommand};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{io, net::Ipv4Addr, path::PathBuf, time::Duration};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpStream,
    time::timeout,
};

#[derive(Args, Debug, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Project {
    /// Saved project ID, display name or folder name.
    #[arg(long)]
    pub project: String,
}

#[derive(Args, Debug, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Target {
    /// Project ID or name. Required for ambiguous command names.
    #[arg(long)]
    pub project: Option<String>,
    /// Saved command ID or name.
    #[arg(long)]
    pub command: String,
}

#[derive(Args, Debug, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Logs {
    #[command(flatten)]
    #[serde(flatten)]
    pub target: Target,
    /// Number of terminal lines, from 1 to 500 (default 100).
    #[arg(long, value_parser = clap::value_parser!(u16).range(1..=500))]
    #[schemars(range(min = 1, max = 500))]
    pub tail: Option<u16>,
}

#[derive(Args, Debug, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Wait {
    #[command(flatten)]
    #[serde(flatten)]
    pub target: Target,
    /// Maximum seconds to wait, from 1 to 60 (default 30).
    #[arg(long, value_parser = clap::value_parser!(u16).range(1..=60))]
    #[schemars(range(min = 1, max = 60))]
    pub timeout: Option<u16>,
}

#[derive(Debug, Subcommand, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "lowercase")]
pub enum Request {
    /// List shared projects.
    Projects,
    /// List commands, readiness and exit status.
    Status(Project),
    /// Read recent terminal output.
    Logs(Logs),
    /// List staged and working tree changes.
    Changes(Project),
    /// Start a saved command and its dependencies.
    Start(Target),
    /// Stop a saved command.
    Stop(Target),
    /// Restart a saved command.
    Restart(Target),
    /// Wait for a running command to be ready.
    Wait(Wait),
}

pub fn endpoint_path() -> io::Result<PathBuf> {
    #[cfg(debug_assertions)]
    if let Some(path) = std::env::var_os("PROJECT_HUB_TEST_CONFIG") {
        return Ok(PathBuf::from(path).with_extension("agents.json"));
    }
    Ok(dirs::config_dir()
        .ok_or_else(|| io::Error::other("No configuration directory"))?
        .join("com.sitefinitysteve.projecthub")
        .join("agents.json"))
}

#[derive(Serialize, Deserialize)]
pub struct Endpoint {
    pub port: u16,
    pub token: String,
}
#[derive(Serialize, Deserialize)]
pub struct Envelope {
    pub token: String,
    pub request: Request,
}
pub type Reply = Result<Value, String>;

pub async fn send(stream: &mut TcpStream, message: &impl Serialize) -> io::Result<()> {
    let bytes = serde_json::to_vec(message)?;
    stream
        .write_u32(bytes.len().try_into().map_err(io::Error::other)?)
        .await?;
    stream.write_all(&bytes).await
}

pub async fn receive<T: serde::de::DeserializeOwned>(
    stream: &mut TcpStream,
    max: usize,
) -> io::Result<T> {
    let len = stream.read_u32().await? as usize;
    if len > max {
        return Err(io::Error::other("Message too large"));
    }
    let mut buf = vec![0; len];
    stream.read_exact(&mut buf).await?;
    Ok(serde_json::from_slice(&buf)?)
}

pub async fn call(request: Request) -> Reply {
    let exchange = async {
        let endpoint: Endpoint = serde_json::from_slice(&std::fs::read(endpoint_path()?)?)?;
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, endpoint.port)).await?;
        send(
            &mut stream,
            &Envelope {
                token: endpoint.token,
                request,
            },
        )
        .await?;
        receive::<Reply>(&mut stream, 32 * 1024 * 1024).await
    };
    timeout(Duration::from_secs(70), exchange)
        .await
        .map_err(|_| "Project Hub timed out")?
        .map_err(|e| format!("Open Project Hub and enable access in Settings → AI Agents. ({e})"))?
}
