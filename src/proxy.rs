// Servidor HTTP loopback de audio de bajísima latencia para SwiftTube.
//
// Resuelve dos problemas fundamentales:
// 1. Audio local instantáneo (0ms): Lee archivos descargados (.webm, .m4a, .mp3, etc.)
//    con soporte completo de HTTP 206 Partial Content y Range, permitiendo que el elemento
//    <audio> del WebView2 inicie al instante y la barra de progreso pueda saltar (seek) sin trabarse.
// 2. Audio online sin bloqueo de memoria ni taint CORS: Reenvía streams de googlevideo en
//    chunks asíncronos tan pronto llegan (sin acumular 30-50MB en RAM), e incluye
//    las cabeceras CORS (Access-Control-Allow-Origin: *) para que el AnalyserNode de Web Audio API
//    (visualizador) funcione con sonido completo y sin silenciarse.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

pub struct StreamCache {
    map: Mutex<HashMap<String, (String, Instant)>>,
}

impl StreamCache {
    pub fn new() -> Self {
        Self {
            map: Mutex::new(HashMap::new()),
        }
    }
    pub fn get(&self, id: &str) -> Option<String> {
        self.map.lock().unwrap().get(id).and_then(|(u, t)| {
            if t.elapsed() < Duration::from_secs(5 * 3600) {
                Some(u.clone())
            } else {
                None
            }
        })
    }
    pub fn put(&self, id: &str, url: String) {
        self.map
            .lock()
            .unwrap()
            .insert(id.to_string(), (url, Instant::now()));
    }
    pub fn clear(&self, id: &str) {
        self.map.lock().unwrap().remove(id);
    }
}

pub struct AudioServer {
    port: Arc<AtomicU16>,
    cache: Arc<StreamCache>,
    downloads_dir: PathBuf,
}

impl AudioServer {
    pub fn new(cache: Arc<StreamCache>) -> Self {
        let base = dirs::data_dir().unwrap_or_else(|| PathBuf::from("."));
        let downloads_dir = base.join("SwiftTube").join("downloads");
        Self {
            port: Arc::new(AtomicU16::new(0)),
            cache,
            downloads_dir,
        }
    }

    pub fn port(&self) -> u16 {
        self.port.load(Ordering::SeqCst)
    }

    #[allow(dead_code)]
    pub fn cache(&self) -> Arc<StreamCache> {
        self.cache.clone()
    }

    /// Inicia el servidor loopback en 127.0.0.1 y asigna el puerto obtenido.
    pub async fn start(self: Arc<Self>) -> Result<u16, String> {
        // Intentar primero el puerto preferido 48920, si está ocupado enlazar al puerto dinámico 0
        let listener = match TcpListener::bind("127.0.0.1:48920").await {
            Ok(l) => l,
            Err(_) => TcpListener::bind("127.0.0.1:0")
                .await
                .map_err(|e| format!("No se pudo enlazar el servidor de audio: {e}"))?,
        };

        let addr: SocketAddr = listener
            .local_addr()
            .map_err(|e| format!("Error al obtener dirección local: {e}"))?;
        let port = addr.port();
        self.port.store(port, Ordering::SeqCst);

        let server_clone = self.clone();
        tokio::spawn(async move {
            loop {
                match listener.accept().await {
                    Ok((stream, _)) => {
                        let s = server_clone.clone();
                        tokio::spawn(async move {
                            let _ = s.handle_connection(stream).await;
                        });
                    }
                    Err(_) => {
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                }
            }
        });

        Ok(port)
    }

    async fn handle_connection(&self, mut socket: TcpStream) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        let mut buf = [0u8; 4096];
        let n = socket.read(&mut buf).await?;
        if n == 0 {
            return Ok(());
        }

        let req_str = String::from_utf8_lossy(&buf[..n]);
        let mut lines = req_str.lines();
        let request_line = match lines.next() {
            Some(l) => l,
            None => return Ok(()),
        };

        let mut parts = request_line.split_whitespace();
        let method = parts.next().unwrap_or("GET");
        let raw_path = parts.next().unwrap_or("/");

        // Cabeceras entrantes
        let mut range_header: Option<String> = None;
        for line in lines {
            if line.is_empty() {
                break;
            }
            if let Some(idx) = line.find(':') {
                let name = line[..idx].trim().to_ascii_lowercase();
                let val = line[idx + 1..].trim();
                if name == "range" {
                    range_header = Some(val.to_string());
                }
            }
        }

        // Manejo de preflight CORS (OPTIONS)
        if method.eq_ignore_ascii_case("OPTIONS") {
            let resp = "HTTP/1.1 204 No Content\r\n\
Access-Control-Allow-Origin: *\r\n\
Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n\
Access-Control-Allow-Headers: Range, Content-Type, Accept\r\n\
Access-Control-Max-Age: 86400\r\n\
\r\n";
            socket.write_all(resp.as_bytes()).await?;
            return Ok(());
        }

        // Parsear ruta: /audio/local/{id} o /audio/stream/{id}
        let clean_path = raw_path.split('?').next().unwrap_or("");
        if clean_path.starts_with("/audio/local/") {
            let id = clean_path.trim_start_matches("/audio/local/");
            self.serve_local(&mut socket, id, method, range_header).await?;
        } else if clean_path.starts_with("/audio/stream/") {
            let id = clean_path.trim_start_matches("/audio/stream/");
            self.serve_online(&mut socket, id, method, range_header).await?;
        } else {
            let resp = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n";
            socket.write_all(resp.as_bytes()).await?;
        }

        Ok(())
    }

    /// Sirve un archivo de audio local descargado con soporte completo de HTTP 206 Range.
    async fn serve_local(
        &self,
        socket: &mut TcpStream,
        id: &str,
        method: &str,
        range_header: Option<String>,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        let file_path = self.find_local_file(id);
        let path = match file_path {
            Some(p) => p,
            None => {
                let not_found = "HTTP/1.1 404 Not Found\r\n\
Access-Control-Allow-Origin: *\r\n\
Content-Length: 0\r\n\r\n";
                socket.write_all(not_found.as_bytes()).await?;
                return Ok(());
            }
        };

        let meta = match tokio::fs::metadata(&path).await {
            Ok(m) => m,
            Err(_) => {
                let not_found = "HTTP/1.1 404 Not Found\r\n\
Access-Control-Allow-Origin: *\r\n\
Content-Length: 0\r\n\r\n";
                socket.write_all(not_found.as_bytes()).await?;
                return Ok(());
            }
        };

        let file_size = meta.len();
        if file_size == 0 {
            let empty_resp = "HTTP/1.1 404 Not Found\r\n\
Access-Control-Allow-Origin: *\r\n\
Content-Length: 0\r\n\r\n";
            socket.write_all(empty_resp.as_bytes()).await?;
            return Ok(());
        }

        let mime = get_mime_type(&path);

        let (status_code, status_text, start, end) = match range_header.as_deref().and_then(parse_range) {
            Some((r_start, r_end)) => {
                let s = r_start.min(file_size.saturating_sub(1));
                let e = match r_end {
                    Some(val) => val.min(file_size.saturating_sub(1)),
                    None => file_size.saturating_sub(1),
                };
                let e = e.max(s);
                (206, "Partial Content", s, e)
            }
            None => (200, "OK", 0, file_size.saturating_sub(1)),
        };

        let content_length = (end - start) + 1;

        let mut headers = format!(
            "HTTP/1.1 {status_code} {status_text}\r\n\
Content-Type: {mime}\r\n\
Content-Length: {content_length}\r\n\
Accept-Ranges: bytes\r\n\
Access-Control-Allow-Origin: *\r\n\
Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n\
Access-Control-Allow-Headers: Range, Content-Type, Accept\r\n"
        );

        if status_code == 206 {
            headers.push_str(&format!(
                "Content-Range: bytes {start}-{end}/{file_size}\r\n"
            ));
        }
        headers.push_str("\r\n");

        socket.write_all(headers.as_bytes()).await?;

        if method.eq_ignore_ascii_case("HEAD") {
            return Ok(());
        }

        let mut file = tokio::fs::File::open(&path).await?;
        if start > 0 {
            file.seek(std::io::SeekFrom::Start(start)).await?;
        }

        let mut limited = file.take(content_length);
        let _ = tokio::io::copy(&mut limited, socket).await;

        Ok(())
    }

    /// Sirve audio online de YouTube canalizando los chunks en tiempo real sin almacenarlo entero en RAM.
    async fn serve_online(
        &self,
        socket: &mut TcpStream,
        id: &str,
        method: &str,
        range_header: Option<String>,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        let stream_url = match self.cache.get(id) {
            Some(u) => u,
            None => match crate::ytdlp::stream_url(id).await {
                Ok(u) => {
                    self.cache.put(id, u.clone());
                    u
                }
                Err(e) => {
                    let err_resp = format!(
                        "HTTP/1.1 502 Bad Gateway\r\n\
Access-Control-Allow-Origin: *\r\n\
Content-Type: text/plain\r\n\
Content-Length: {}\r\n\r\n\
Error resolviendo stream: {}",
                        e.to_string().len() + 25,
                        e
                    );
                    let _ = socket.write_all(err_resp.as_bytes()).await;
                    return Ok(());
                }
            },
        };

        let client = reqwest::Client::new();
        let mut req = client
            .get(&stream_url)
            .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)");

        if let Some(ref r) = range_header {
            req = req.header("Range", r);
        }

        let resp = match req.send().await {
            Ok(r) => r,
            Err(e) => {
                // Si la URL expiró, invalidar caché y reintentar una vez
                self.cache.clear(id);
                let err_resp = format!(
                    "HTTP/1.1 502 Bad Gateway\r\n\
Access-Control-Allow-Origin: *\r\n\
Content-Type: text/plain\r\n\
Content-Length: {}\r\n\r\n\
Error conectando a stream: {}",
                    e.to_string().len() + 25,
                    e
                );
                let _ = socket.write_all(err_resp.as_bytes()).await;
                return Ok(());
            }
        };

        let status = resp.status();
        let src_headers = resp.headers().clone();

        let mut headers = format!(
            "HTTP/1.1 {} {}\r\n\
Access-Control-Allow-Origin: *\r\n\
Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\n\
Access-Control-Allow-Headers: Range, Content-Type, Accept\r\n\
Accept-Ranges: bytes\r\n",
            status.as_u16(),
            status.canonical_reason().unwrap_or("OK")
        );

        for h in ["content-type", "content-length", "content-range"] {
            if let Some(val) = src_headers.get(h) {
                if let Ok(s) = val.to_str() {
                    headers.push_str(&format!("{h}: {s}\r\n"));
                }
            }
        }
        headers.push_str("\r\n");

        socket.write_all(headers.as_bytes()).await?;

        if method.eq_ignore_ascii_case("HEAD") {
            return Ok(());
        }

        // Canalizar chunks conforme llegan desde YouTube sin cargarlo entero en RAM
        let mut stream = resp.bytes_stream();
        while let Some(chunk_res) = stream.next().await {
            match chunk_res {
                Ok(chunk) => {
                    if socket.write_all(&chunk).await.is_err() {
                        // El cliente desconectó (saltó de canción o buscó otra posición)
                        break;
                    }
                }
                Err(_) => break,
            }
        }

        Ok(())
    }

    fn find_local_file(&self, id: &str) -> Option<PathBuf> {
        let valid_exts = ["opus", "webm", "m4a", "mp3", "ogg", "aac", "mp4"];
        for ext in valid_exts {
            let p = self.downloads_dir.join(format!("{id}.{ext}"));
            if p.exists() {
                if let Ok(meta) = std::fs::metadata(&p) {
                    if meta.len() > 1024 {
                        return Some(p);
                    }
                }
            }
        }
        None
    }
}

fn parse_range(header: &str) -> Option<(u64, Option<u64>)> {
    let clean = header.trim();
    if !clean.starts_with("bytes=") {
        return None;
    }
    let parts: Vec<&str> = clean["bytes=".len()..].split('-').collect();
    if parts.is_empty() {
        return None;
    }
    let start = parts[0].parse::<u64>().ok()?;
    let end = if parts.len() > 1 && !parts[1].is_empty() {
        parts[1].parse::<u64>().ok()
    } else {
        None
    };
    Some((start, end))
}

fn get_mime_type(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "webm" => "audio/webm; codecs=\"opus\"",
        "m4a" | "mp4" => "audio/mp4",
        "mp3" => "audio/mpeg",
        "ogg" | "opus" => "audio/ogg; codecs=\"opus\"",
        "aac" => "audio/aac",
        _ => "audio/webm",
    }
}
