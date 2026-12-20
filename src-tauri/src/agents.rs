use project_hub::{endpoint_path, receive, send, Endpoint, Envelope, Reply, Request};
use serde::Serialize;
use std::{
    collections::HashMap,
    io,
    net::Ipv4Addr,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{ipc::Channel, State};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::oneshot,
    time::timeout,
};
use uuid::Uuid;

type Pending = Arc<Mutex<HashMap<String, oneshot::Sender<Reply>>>>;
#[derive(Default)]
pub struct Bridge {
    listener: Mutex<Option<Listener>>,
    pending: Pending,
}
struct Listener {
    port: u16,
    task: tokio::task::JoinHandle<()>,
}
impl Drop for Listener {
    fn drop(&mut self) {
        self.task.abort();
        // Another app instance may have published a new endpoint.
        if let Ok(path) = endpoint_path() {
            if std::fs::read(&path)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<Endpoint>(&bytes).ok())
                .is_some_and(|e| e.port == self.port)
            {
                let _ = std::fs::remove_file(path);
            }
        }
    }
}
impl Bridge {
    pub fn shutdown(&self) {
        self.listener.lock().unwrap().take();
        self.pending.lock().unwrap().clear();
    }
}
#[derive(Serialize)]
pub struct Job {
    id: String,
    request: Request,
}

#[tauri::command]
pub fn agent_reply(bridge: State<Bridge>, id: String, reply: Reply) {
    if let Some(tx) = bridge.pending.lock().unwrap().remove(&id) {
        let _ = tx.send(reply);
    }
}

async fn handle(
    mut socket: TcpStream,
    token: Arc<String>,
    channel: Channel<Job>,
    pending: Pending,
) -> io::Result<()> {
    let envelope: Envelope = timeout(Duration::from_secs(3), receive(&mut socket, 16384)).await??;
    if *token != envelope.token {
        return Ok(());
    }
    let id = Uuid::new_v4().to_string();
    let (tx, rx) = oneshot::channel();
    pending.lock().unwrap().insert(id.clone(), tx);
    let result = if channel
        .send(Job {
            id: id.clone(),
            request: envelope.request,
        })
        .is_ok()
    {
        timeout(Duration::from_secs(65), rx)
            .await
            .ok()
            .and_then(Result::ok)
    } else {
        None
    };
    pending.lock().unwrap().remove(&id);
    let reply = result.unwrap_or_else(|| Err("Project Hub did not respond".into()));
    timeout(Duration::from_secs(3), send(&mut socket, &reply)).await?
}

#[tauri::command]
pub async fn agent_bridge(
    bridge: State<'_, Bridge>,
    enabled: bool,
    channel: Channel<Job>,
) -> Result<(), String> {
    if !enabled {
        bridge.shutdown();
        return Ok(());
    };
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(|e| e.to_string())?;
    let endpoint = Endpoint {
        port: listener.local_addr().map_err(|e| e.to_string())?.port(),
        token: Uuid::new_v4().to_string(),
    };
    crate::workspace::write_json(&endpoint_path().map_err(|e| e.to_string())?, &endpoint)?;
    let token = Arc::new(endpoint.token);
    let pending = bridge.pending.clone();
    let task = tokio::spawn(async move {
        let limit = Arc::new(tokio::sync::Semaphore::new(16));
        while let Ok((socket, _)) = listener.accept().await {
            let Ok(permit) = limit.clone().try_acquire_owned() else {
                continue;
            };
            let exchange = handle(socket, token.clone(), channel.clone(), pending.clone());
            tokio::spawn(async move {
                let _permit = permit;
                let _ = exchange.await;
            });
        }
    });
    *bridge.listener.lock().unwrap() = Some(Listener {
        port: endpoint.port,
        task,
    });
    Ok(())
}

#[tauri::command]
pub fn agent_path() -> Result<String, String> {
    let path = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name(format!("ph{}", std::env::consts::EXE_SUFFIX));
    Ok(path.to_string_lossy().into_owned())
}

fn check_url(service: &str, path: &str) -> Result<reqwest::Url, String> {
    let mut url = reqwest::Url::parse(service).map_err(|_| "Invalid service URL")?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
        || !path.starts_with('/')
        || path.starts_with("//")
    {
        return Err(
            "Use an HTTP(S) service URL without credentials and an absolute health path".into(),
        );
    }
    url.set_path(path);
    url.set_query(None);
    url.set_fragment(None);
    Ok(url)
}

fn health_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: std::sync::OnceLock<Result<reqwest::Client, String>> =
        std::sync::OnceLock::new();
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .timeout(Duration::from_secs(3))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .map_err(|e| e.to_string())
        })
        .as_ref()
        .map_err(Clone::clone)
}

#[tauri::command]
pub async fn health_check(service: String, path: String) -> Result<bool, String> {
    let url = check_url(&service, &path)?;
    let client = health_client()?;
    Ok(client
        .get(url)
        .send()
        .await
        .is_ok_and(|r| r.status().is_success()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn probes_only_the_configured_origin() {
        let url = check_url("https://example.test:4000/app?debug=true", "/health").unwrap();
        assert_eq!(url.as_str(), "https://example.test:4000/health");
        assert!(check_url("https://example.test", "//other.test/path").is_err());
        assert!(check_url("file:///tmp", "/health").is_err());
        assert!(check_url("https://user@example.test", "/health").is_err());
    }

    #[tokio::test]
    async fn accepts_success_and_rejects_redirects_and_failures() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        for (status, expected) in [(204, true), (302, false), (503, false)] {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
            let url = format!("http://{}", listener.local_addr().unwrap());
            let server = tokio::spawn(async move {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut data = [0; 1024];
                let n = stream.read(&mut data).await.unwrap();
                assert!(data[..n].starts_with(b"GET /health "));
                let response = format!(
                    "HTTP/1.1 {status} Test\r\nContent-Length: 0\r\nLocation: /other\r\n\r\n"
                );
                stream.write_all(response.as_bytes()).await.unwrap();
            });
            assert_eq!(health_check(url, "/health".into()).await.unwrap(), expected);
            server.await.unwrap();
        }
    }
}
