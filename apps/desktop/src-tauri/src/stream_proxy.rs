use axum::{
    body::Body,
    extract::{Query, State},
    http::{header, response::Builder as ResponseBuilder, HeaderMap, HeaderValue, StatusCode},
    response::Response,
    routing::get,
    Router,
};
use futures_util::StreamExt;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hasher};
use std::sync::atomic::{AtomicU16, AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use tokio::fs::{self, File};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt, SeekFrom};
use tokio::net::TcpListener;

pub static PROXY_PORT: AtomicU16 = AtomicU16::new(0);
static PROXY_TOKEN: OnceLock<String> = OnceLock::new();
static PART_SEQ: AtomicU64 = AtomicU64::new(1);

pub const MAX_AUDIO_CACHE_BYTES: u64 = 500 * 1024 * 1024; // 500 MB
const STALE_PART_MAX_AGE_SECS: u64 = 30 * 60;

const ALLOWED_ORIGINS: &[&str] = &[
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
    "http://localhost:1420",
    "http://127.0.0.1:1420",
];

#[derive(Debug, Serialize, Clone)]
pub struct StreamProxyInfo {
    pub port: u16,
    pub token: String,
}

fn generate_session_token() -> String {
    // 利用两个独立 OS CSPRNG RandomState 混合时间熵生成 32 位十六进制随机会话密钥
    let s1 = RandomState::new();
    let s2 = RandomState::new();
    let mut h1 = s1.build_hasher();
    let mut h2 = s2.build_hasher();
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    h1.write_u128(nanos);
    h2.write_u32(std::process::id());
    format!("{:016x}{:016x}", h1.finish(), h2.finish())
}

fn get_or_init_token() -> &'static str {
    PROXY_TOKEN.get_or_init(generate_session_token).as_str()
}

fn verify_proxy_token(token: Option<&str>) -> Result<(), (StatusCode, String)> {
    let expected = get_or_init_token().as_bytes();
    let provided = token.unwrap_or("").as_bytes();
    if expected.len() != provided.len() {
        return Err((StatusCode::FORBIDDEN, "无效的本地流代理鉴权令牌".to_string()));
    }
    let mut diff = 0u8;
    for (a, b) in expected.iter().zip(provided.iter()) {
        diff |= a ^ b;
    }
    if diff == 0 {
        Ok(())
    } else {
        Err((StatusCode::FORBIDDEN, "无效的本地流代理鉴权令牌".to_string()))
    }
}

pub fn is_valid_bvid(bvid: &str) -> bool {
    bvid.len() >= 3
        && bvid.len() <= 24
        && bvid.starts_with("BV")
        && bvid.bytes().all(|b| b.is_ascii_alphanumeric())
}

pub fn is_allowed_bilibili_cdn_url(raw_url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(raw_url) else {
        return false;
    };
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return false;
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return false;
    }
    let domain = match parsed.host_str() {
        Some(host) => {
            let s = host.to_ascii_lowercase();
            if s.parse::<std::net::IpAddr>().is_ok()
                || (s.starts_with('[') && s.ends_with(']'))
                || s == "localhost"
            {
                return false;
            }
            s
        }
        None => return false,
    };

    const ALLOWED_SUFFIXES: &[&str] = &[
        "bilivideo.com",
        "bilivideo.cn",
        "hdslb.com",
        "akamaized.net",
        "bilibili.com",
    ];
    ALLOWED_SUFFIXES
        .iter()
        .any(|suffix| domain == *suffix || domain.ends_with(&format!(".{}", suffix)))
}

fn is_public_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => {
            if v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_broadcast()
                || v4.is_multicast()
                || v4.is_unspecified()
            {
                return false;
            }
            let octets = v4.octets();
            // 拦截 0.0.0.0/8 ("this" network)、100.64.0.0/10 (CGNAT)、198.18.0.0/15 (基准测试) 及保留网段 >= 240
            if octets[0] == 0
                || (octets[0] == 100 && (octets[1] & 0xc0) == 64)
                || (octets[0] == 198 && (octets[1] & 0xfe) == 18)
                || octets[0] >= 240
            {
                return false;
            }
            true
        }
        std::net::IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_public_ip(std::net::IpAddr::V4(mapped));
            }
            if v6.is_loopback() || v6.is_unspecified() || v6.is_multicast() {
                return false;
            }
            let seg0 = v6.segments()[0];
            // 拦截唯一本地地址 fc00::/7 与链路本地 fe80::/10
            if (seg0 & 0xfe00) == 0xfc00 || (seg0 & 0xffc0) == 0xfe80 {
                return false;
            }
            true
        }
    }
}

/// 校验 B 站官方 CDN 302 重定向目标：放行安全公网边缘节点，严禁跳转内网/回环/CGNAT 及本地域名（防 SSRF）
pub fn is_safe_public_cdn_redirect_url(url: &reqwest::Url) -> bool {
    if url.scheme() != "https" && url.scheme() != "http" {
        return false;
    }
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let Some(raw_host) = url.host_str() else {
        return false;
    };
    let host_trimmed = raw_host
        .trim()
        .trim_start_matches('[')
        .trim_end_matches(']');
    if let Ok(ip) = host_trimmed.parse::<std::net::IpAddr>() {
        return is_public_ip(ip);
    }
    let domain = raw_host.trim_end_matches('.').to_ascii_lowercase();
    if domain.is_empty() || domain == "localhost" || !domain.contains('.') {
        return false;
    }
    const INTERNAL_SUFFIXES: &[&str] = &[
        ".localhost",
        ".local",
        ".internal",
        ".lan",
        ".home.arpa",
        ".arpa",
    ];
    !INTERNAL_SUFFIXES
        .iter()
        .any(|suffix| domain.ends_with(suffix))
}

fn build_cache_file_path(cache_dir: &std::path::Path, bvid: &str, cid: u64, quality: Option<u32>) -> std::path::PathBuf {
    match quality {
        Some(q) if q > 0 => cache_dir.join(format!("{}_{}_{}.m4s", bvid, cid, q)),
        _ => cache_dir.join(format!("{}_{}.m4s", bvid, cid)),
    }
}

/// 同步清理孤儿 .part 临时文件，并按最近修改时间升序执行 LRU 淘汰以限制缓存总体积不超过上限
pub fn enforce_audio_cache_limit_sync(
    audio_cache_dir: &std::path::Path,
    max_bytes: u64,
    purge_all_parts: bool,
) {
    if !audio_cache_dir.exists() {
        return;
    }

    let Ok(entries) = std::fs::read_dir(audio_cache_dir) else {
        return;
    };

    let now = std::time::SystemTime::now();
    let mut total_bytes: u64 = 0;
    let mut cached_files: Vec<(std::path::PathBuf, u64, std::time::SystemTime)> = Vec::new();

    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_file() {
            continue;
        }

        let path = entry.path();
        let is_part = path
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.ends_with(".part"));

        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let modified = meta.modified().unwrap_or(std::time::SystemTime::UNIX_EPOCH);

        if is_part {
            let should_remove = purge_all_parts
                || now
                    .duration_since(modified)
                    .map(|d| d.as_secs() > STALE_PART_MAX_AGE_SECS)
                    .unwrap_or(false);
            if should_remove {
                let _ = std::fs::remove_file(&path);
            }
            continue;
        }

        let len = meta.len();
        total_bytes = total_bytes.saturating_add(len);
        cached_files.push((path, len, modified));
    }

    if total_bytes <= max_bytes {
        return;
    }

    // 最久未访问/更新的缓存文件排在前面优先淘汰
    cached_files.sort_by_key(|(_, _, modified)| *modified);

    let mut removed_count: usize = 0;
    let mut freed_bytes: u64 = 0;

    for (path, len, _) in cached_files {
        if total_bytes <= max_bytes {
            break;
        }
        if std::fs::remove_file(&path).is_ok() {
            total_bytes = total_bytes.saturating_sub(len);
            removed_count += 1;
            freed_bytes = freed_bytes.saturating_add(len);
        }
    }

    if removed_count > 0 {
        crate::window_ext::write_log_line(&format!(
            "[StreamProxy Cache] LRU 自动淘汰 {} 个旧音频缓存，释放 {} 字节，当前剩余 {} 字节",
            removed_count, freed_bytes, total_bytes
        ));
    }
}

fn apply_cors_headers(req_headers: &HeaderMap, mut builder: ResponseBuilder) -> ResponseBuilder {
    if let Some(origin_val) = req_headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) {
        if ALLOWED_ORIGINS.contains(&origin_val) {
            if let Ok(hv) = HeaderValue::from_str(origin_val) {
                builder = builder
                    .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, hv)
                    .header(header::VARY, "Origin")
                    .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
                    .header(header::ACCESS_CONTROL_ALLOW_HEADERS, "Range, Content-Type")
                    .header(
                        header::ACCESS_CONTROL_EXPOSE_HEADERS,
                        "Content-Length, Content-Range, Accept-Ranges",
                    );
            }
        }
    }
    builder
}

/// 纯函数解析 HTTP Range 请求头，彻底杜绝空文件及越界 Range 引发的整数下溢
pub fn parse_byte_range(
    range_header: Option<&str>,
    total_len: u64,
) -> Result<(u64, u64, StatusCode), StatusCode> {
    if total_len == 0 {
        return if range_header.is_some() {
            Err(StatusCode::RANGE_NOT_SATISFIABLE)
        } else {
            Ok((0, 0, StatusCode::OK))
        };
    }

    let last_byte = total_len - 1;
    let Some(raw) = range_header else {
        return Ok((0, last_byte, StatusCode::OK));
    };

    let Some(spec) = raw.trim().strip_prefix("bytes=") else {
        return Ok((0, last_byte, StatusCode::OK));
    };

    // 仅处理单一段 Range
    let first_range = spec.split(',').next().unwrap_or("").trim();
    let Some((start_str, end_str)) = first_range.split_once('-') else {
        return Err(StatusCode::RANGE_NOT_SATISFIABLE);
    };

    let start_str = start_str.trim();
    let end_str = end_str.trim();

    if start_str.is_empty() {
        // 后缀分片: bytes=-<suffix_len>
        let suffix_len = end_str
            .parse::<u64>()
            .map_err(|_| StatusCode::RANGE_NOT_SATISFIABLE)?;
        if suffix_len == 0 {
            return Err(StatusCode::RANGE_NOT_SATISFIABLE);
        }
        let s = total_len.saturating_sub(suffix_len);
        return Ok((s, last_byte, StatusCode::PARTIAL_CONTENT));
    }

    let s = start_str
        .parse::<u64>()
        .map_err(|_| StatusCode::RANGE_NOT_SATISFIABLE)?;
    if s >= total_len {
        return Err(StatusCode::RANGE_NOT_SATISFIABLE);
    }

    let e = if end_str.is_empty() {
        last_byte
    } else {
        let parsed_end = end_str
            .parse::<u64>()
            .map_err(|_| StatusCode::RANGE_NOT_SATISFIABLE)?;
        parsed_end.min(last_byte)
    };

    if s > e {
        return Err(StatusCode::RANGE_NOT_SATISFIABLE);
    }

    Ok((s, e, StatusCode::PARTIAL_CONTENT))
}

#[tauri::command]
pub fn get_stream_proxy_port() -> u16 {
    PROXY_PORT.load(Ordering::Relaxed)
}

#[tauri::command]
pub fn get_stream_proxy_info() -> StreamProxyInfo {
    StreamProxyInfo {
        port: PROXY_PORT.load(Ordering::Relaxed),
        token: get_or_init_token().to_string(),
    }
}

#[tauri::command]
pub async fn get_cached_track_path(
    app: tauri::AppHandle,
    bvid: String,
    cid: u64,
    quality: Option<u32>,
) -> Result<Option<String>, String> {
    if !is_valid_bvid(&bvid) {
        return Err("非法的 BV 号标识".to_string());
    }
    use tauri::Manager;
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("audio_cache");
    let path = build_cache_file_path(&cache_dir, &bvid, cid, quality);
    if path.exists() && fs::metadata(&path).await.map(|m| m.len() > 0).unwrap_or(false) {
        Ok(Some(path.to_string_lossy().to_string()))
    } else {
        Ok(None)
    }
}

#[derive(Clone)]
pub struct ProxyState {
    direct_client: Client,
    system_client: Client,
    pub cache_dir: std::path::PathBuf,
}

#[derive(Deserialize)]
pub struct ProxyParams {
    pub url: String,
    pub backup_url: Option<String>,
    pub backup_url_2: Option<String>,
    pub bvid: Option<String>,
    pub cid: Option<u64>,
    pub quality: Option<u32>,
    pub token: Option<String>,
}

async fn serve_cached_file(
    file_path: std::path::PathBuf,
    req_headers: &HeaderMap,
) -> Result<Response, (StatusCode, String)> {
    crate::window_ext::write_log_line(&format!("[StreamProxy Cache] Serving from disk: {:?}", file_path));
    let mut file = File::open(&file_path)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let total_len = file
        .metadata()
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .len();

    let range_str = req_headers.get(header::RANGE).and_then(|v| v.to_str().ok());
    let (start, end, status) = match parse_byte_range(range_str, total_len) {
        Ok(res) => res,
        Err(StatusCode::RANGE_NOT_SATISFIABLE) => {
            let builder = apply_cors_headers(
                req_headers,
                Response::builder()
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(header::CONTENT_RANGE, format!("bytes */{}", total_len)),
            );
            return builder
                .body(Body::empty())
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()));
        }
        Err(code) => return Err((code, "请求分片范围无效".to_string())),
    };

    let mime_type = match file_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("mp3") => "audio/mpeg",
        Some("flac") => "audio/flac",
        Some("wav") => "audio/wav",
        Some("ogg") => "audio/ogg",
        Some("aac") => "audio/aac",
        _ => "audio/mp4",
    };

    if total_len == 0 {
        let builder = apply_cors_headers(
            req_headers,
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, mime_type)
                .header(header::ACCEPT_RANGES, "bytes")
                .header(header::CONTENT_LENGTH, "0"),
        );
        return builder
            .body(Body::empty())
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()));
    }

    let content_len = end
        .checked_sub(start)
        .and_then(|v| v.checked_add(1))
        .ok_or((StatusCode::RANGE_NOT_SATISFIABLE, "分片计算溢出".to_string()))?;

    file.seek(SeekFrom::Start(start))
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let stream = tokio_util::io::ReaderStream::new(file.take(content_len));
    let body = Body::from_stream(stream);

    let mut builder = apply_cors_headers(
        req_headers,
        Response::builder()
            .status(status)
            .header(header::CONTENT_TYPE, mime_type)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_LENGTH, content_len.to_string()),
    );

    if status == StatusCode::PARTIAL_CONTENT {
        builder = builder.header(
            header::CONTENT_RANGE,
            format!("bytes {}-{}/{}", start, end, total_len),
        );
    }

    builder
        .body(body)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))
}

#[derive(Deserialize)]
pub struct LocalFileParams {
    pub path: String,
    pub token: Option<String>,
}

async fn local_file_handler(
    headers: HeaderMap,
    Query(params): Query<LocalFileParams>,
) -> Result<Response, (StatusCode, String)> {
    verify_proxy_token(params.token.as_deref())?;

    let raw_path = std::path::PathBuf::from(&params.path);
    let Some(authorized_path) = crate::local_scanner::is_path_authorized_audio(&raw_path) else {
        return Err((StatusCode::FORBIDDEN, "未授权或非受支持的本地音频路径".to_string()));
    };
    serve_cached_file(authorized_path, &headers).await
}

async fn local_cover_handler(
    headers: HeaderMap,
    Query(params): Query<LocalFileParams>,
) -> Result<Response, (StatusCode, String)> {
    verify_proxy_token(params.token.as_deref())?;

    let raw_path = std::path::PathBuf::from(&params.path);
    let Some(authorized_path) = crate::local_scanner::is_path_authorized_audio(&raw_path) else {
        return Err((StatusCode::FORBIDDEN, "未授权或非受支持的本地音频路径".to_string()));
    };

    let cover_opt = tokio::task::spawn_blocking(move || {
        crate::local_scanner::read_local_audio_cover(&authorized_path)
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let Some((bytes, mime)) = cover_opt else {
        return Err((StatusCode::NOT_FOUND, "该本地音频不含内嵌封面".to_string()));
    };

    apply_cors_headers(
        &headers,
        Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, mime)
            .header(header::CACHE_CONTROL, "private, max-age=86400")
            .header(header::CONTENT_LENGTH, bytes.len().to_string()),
    )
    .body(Body::from(bytes))
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))
}

async fn proxy_handler(
    State(state): State<Arc<ProxyState>>,
    headers: HeaderMap,
    Query(params): Query<ProxyParams>,
) -> Result<Response, (StatusCode, String)> {
    verify_proxy_token(params.token.as_deref())?;

    let mut candidate_urls: Vec<String> = Vec::new();
    for raw_opt in [
        Some(params.url.as_str()),
        params.backup_url.as_deref(),
        params.backup_url_2.as_deref(),
    ] {
        if let Some(raw) = raw_opt {
            let trimmed = raw.trim();
            if !trimmed.is_empty()
                && is_allowed_bilibili_cdn_url(trimmed)
                && !candidate_urls.iter().any(|u| u == trimmed)
            {
                candidate_urls.push(trimmed.to_string());
            }
        }
    }

    if candidate_urls.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "仅允许代理合法的 B 站音频 CDN 地址".to_string()));
    }

    if let Some(ref bvid) = params.bvid {
        if !is_valid_bvid(bvid) {
            return Err((StatusCode::BAD_REQUEST, "非法的 BV 号参数".to_string()));
        }
    }

    crate::window_ext::write_log_line(&format!(
        "[StreamProxy] >>> GET /proxy | bvid={:?}, cid={:?}, quality={:?}, Range={:?}",
        params.bvid,
        params.cid,
        params.quality,
        headers.get(header::RANGE).and_then(|v| v.to_str().ok())
    ));

    let cache_dir = state.cache_dir.join("audio_cache");
    let target_cache_file = if let Some(ref bvid) = params.bvid {
        let cid_val = params.cid.unwrap_or(0);
        let path = build_cache_file_path(&cache_dir, bvid, cid_val, params.quality);
        if path.exists() && fs::metadata(&path).await.map(|m| m.len() > 0).unwrap_or(false) {
            // 仅对 audio_cache 内受管缓存文件刷新修改时间以维持 LRU 热度，不触碰用户本地目录
            let touch_path = path.clone();
            tokio::task::spawn_blocking(move || {
                if let Ok(f) = std::fs::OpenOptions::new().write(true).open(&touch_path) {
                    let _ = f.set_modified(std::time::SystemTime::now());
                }
            });
            return serve_cached_file(path, &headers).await;
        }
        Some(path)
    } else {
        None
    };

    let send_upstream = |client: &Client, target_url: &str| {
        let mut req = client
            .get(target_url)
            .header(header::REFERER, "https://www.bilibili.com/")
            .header(
                header::USER_AGENT,
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            );
        if let Some(range) = headers.get(header::RANGE) {
            req = req.header(header::RANGE, range);
        }
        req.send()
    };

    let custom_proxy_client = crate::http_client::build_custom_proxy_client_for_stream();
    let fallback_client = custom_proxy_client.as_ref().unwrap_or(&state.system_client);

    let mut chosen_upstream: Option<reqwest::Response> = None;
    let mut last_error_detail = String::new();

    for (idx, target_url) in candidate_urls.iter().enumerate() {
        let candidate_res = match send_upstream(&state.direct_client, target_url).await {
            Ok(res) if res.status().is_success() || res.status().as_u16() == 206 => Ok(res),
            Ok(res) => {
                crate::window_ext::write_log_line(&format!(
                    "[StreamProxy WARNING] Direct request returned status {}. Checking proxy fallback...",
                    res.status()
                ));
                if let Ok(p_res) = send_upstream(fallback_client, target_url).await {
                    if p_res.status().is_success() || p_res.status().as_u16() == 206 {
                        Ok(p_res)
                    } else {
                        Ok(res)
                    }
                } else {
                    Ok(res)
                }
            }
            Err(e) => {
                crate::window_ext::write_log_line(&format!(
                    "[StreamProxy ERROR] Direct upstream request failed: {}. Trying proxy fallback...",
                    e
                ));
                match send_upstream(fallback_client, target_url).await {
                    Ok(p_res) => Ok(p_res),
                    Err(p_err) => Err(format!("direct={}, proxy={}", e, p_err)),
                }
            }
        };

        let has_more = idx + 1 < candidate_urls.len();
        match candidate_res {
            Ok(res) if res.status().is_success() || res.status().as_u16() == 206 => {
                chosen_upstream = Some(res);
                break;
            }
            Ok(res) => {
                if has_more {
                    crate::window_ext::write_log_line(&format!(
                        "[StreamProxy WARNING] CDN 节点返回 {}，切换至备用官方 CDN 地址",
                        res.status()
                    ));
                }
                chosen_upstream = Some(res);
            }
            Err(err_str) => {
                last_error_detail = err_str;
                if has_more {
                    crate::window_ext::write_log_line(&format!(
                        "[StreamProxy WARNING] CDN 节点请求失败 ({})，切换至备用官方 CDN 地址",
                        last_error_detail
                    ));
                }
            }
        }
    }

    let upstream = match chosen_upstream {
        Some(res) if !res.status().is_redirection() => res,
        Some(res) => {
            return Err((
                StatusCode::BAD_GATEWAY,
                format!("Upstream CDN returned unhandled redirect status: {}", res.status()),
            ));
        }
        None => {
            return Err((
                StatusCode::BAD_GATEWAY,
                format!("All upstream attempts failed: {}", last_error_detail),
            ));
        }
    };

    let status = StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::OK);

    // 识别上游实际 MIME，ISO BMFF 媒体分段（含 30251 FLAC-in-fMP4）统一使用 audio/mp4 以确保 Chromium 解复用器正常解析
    let upstream_ct = upstream
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    let final_ct = if upstream_ct.starts_with("audio/") && upstream_ct != "audio/flac" {
        upstream_ct.as_str()
    } else {
        "audio/mp4"
    };

    let mut response_builder = apply_cors_headers(
        &headers,
        Response::builder()
            .status(status)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_TYPE, final_ct),
    );

    if let Some(cr) = upstream.headers().get(header::CONTENT_RANGE) {
        response_builder = response_builder.header(header::CONTENT_RANGE, cr);
    }

    if let Some(cl) = upstream.headers().get(header::CONTENT_LENGTH) {
        response_builder = response_builder.header(header::CONTENT_LENGTH, cl);
    }

    // 非 Range 整段响应时异步边播边存，使用唯一序列号临时文件避免并发写入冲突
    let is_range = headers.contains_key(header::RANGE);
    if !is_range && target_cache_file.is_some() {
        let cache_path = target_cache_file.unwrap();
        let _ = fs::create_dir_all(&cache_dir).await;
        let seq = PART_SEQ.fetch_add(1, Ordering::Relaxed);
        let part_path = cache_path.with_extension(format!("m4s.{}.part", seq));

        let mut upstream_stream = upstream.bytes_stream();
        let (tx, rx) = tokio::sync::mpsc::channel::<Result<bytes::Bytes, std::io::Error>>(32);

        let cleanup_dir = cache_dir.clone();
        tokio::spawn(async move {
            let mut file_opt = File::create(&part_path).await.ok();
            let mut aborted = false;
            while let Some(chunk_res) = upstream_stream.next().await {
                match chunk_res {
                    Ok(bytes) => {
                        if let Some(ref mut f) = file_opt {
                            if f.write_all(&bytes).await.is_err() {
                                file_opt = None;
                                let _ = fs::remove_file(&part_path).await;
                            }
                        }
                        if tx.send(Ok(bytes)).await.is_err() {
                            aborted = true;
                            break;
                        }
                    }
                    Err(e) => {
                        let _ = tx
                            .send(Err(std::io::Error::new(
                                std::io::ErrorKind::Other,
                                e.to_string(),
                            )))
                            .await;
                        aborted = true;
                        break;
                    }
                }
            }

            if let Some(mut f) = file_opt {
                let _ = f.flush().await;
                drop(f);
                if !aborted {
                    if fs::rename(&part_path, &cache_path).await.is_ok() {
                        tokio::task::spawn_blocking(move || {
                            enforce_audio_cache_limit_sync(
                                &cleanup_dir,
                                MAX_AUDIO_CACHE_BYTES,
                                false,
                            );
                        });
                    } else {
                        let _ = fs::remove_file(&part_path).await;
                    }
                } else {
                    let _ = fs::remove_file(&part_path).await;
                }
            } else {
                let _ = fs::remove_file(&part_path).await;
            }
        });

        let body = Body::from_stream(tokio_stream::wrappers::ReceiverStream::new(rx));
        return response_builder
            .body(body)
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()));
    }

    let stream = upstream.bytes_stream();
    let body = Body::from_stream(stream);

    response_builder
        .body(body)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))
}

async fn options_handler(headers: HeaderMap) -> Response {
    apply_cors_headers(&headers, Response::builder().status(StatusCode::NO_CONTENT))
        .body(Body::empty())
        .unwrap()
}

pub fn cdn_redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            attempt.error("CDN 重定向次数超过上限")
        } else if is_safe_public_cdn_redirect_url(attempt.url()) {
            attempt.follow()
        } else {
            attempt.error("已拦截指向非公网目标的异常重定向")
        }
    })
}

/// Spawns the local Axum proxy server on loopback, binding to an ephemeral port.
pub async fn start_proxy_server(
    cache_dir: std::path::PathBuf,
) -> Result<u16, Box<dyn std::error::Error + Send + Sync>> {
    let _ = get_or_init_token();

    // 启动时清理历史遗留的 .part 临时文件并执行一次 500MB LRU 容量巡检
    let init_audio_cache_dir = cache_dir.join("audio_cache");
    tokio::task::spawn_blocking(move || {
        enforce_audio_cache_limit_sync(&init_audio_cache_dir, MAX_AUDIO_CACHE_BYTES, true);
    });

    let direct_client = Client::builder()
        .no_proxy()
        .redirect(cdn_redirect_policy())
        .connect_timeout(std::time::Duration::from_secs(6))
        .build()
        .unwrap_or_else(|_| Client::new());

    let system_client = Client::builder()
        .redirect(cdn_redirect_policy())
        .connect_timeout(std::time::Duration::from_secs(6))
        .build()
        .unwrap_or_else(|_| Client::new());

    let state = Arc::new(ProxyState {
        direct_client,
        system_client,
        cache_dir,
    });

    let app = Router::new()
        .route("/proxy", get(proxy_handler).options(options_handler))
        .route("/local_file", get(local_file_handler).options(options_handler))
        .route("/local_cover", get(local_cover_handler).options(options_handler))
        .with_state(state);

    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let port = listener.local_addr()?.port();
    PROXY_PORT.store(port, Ordering::Relaxed);

    crate::window_ext::write_log_line(&format!(
        "[StreamProxy] Local streaming proxy successfully bound to http://127.0.0.1:{}",
        port
    ));

    tokio::spawn(async move {
        if let Err(err) = axum::serve(listener, app).await {
            crate::window_ext::write_log_line(&format!("[StreamProxy Server Error] {}", err));
        }
    });

    Ok(port)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_byte_range_boundaries() {
        // 0 字节文件边界
        assert_eq!(parse_byte_range(None, 0), Ok((0, 0, StatusCode::OK)));
        assert_eq!(
            parse_byte_range(Some("bytes=0-10"), 0),
            Err(StatusCode::RANGE_NOT_SATISFIABLE)
        );

        // 正常全量与分片
        assert_eq!(parse_byte_range(None, 500), Ok((0, 499, StatusCode::OK)));
        assert_eq!(
            parse_byte_range(Some("bytes=0-99"), 500),
            Ok((0, 99, StatusCode::PARTIAL_CONTENT))
        );
        assert_eq!(
            parse_byte_range(Some("bytes=400-"), 500),
            Ok((400, 499, StatusCode::PARTIAL_CONTENT))
        );
        assert_eq!(
            parse_byte_range(Some("bytes=-100"), 500),
            Ok((400, 499, StatusCode::PARTIAL_CONTENT))
        );

        // 越界 Range 必须返回 416，不允许整数下溢
        assert_eq!(
            parse_byte_range(Some("bytes=500-"), 500),
            Err(StatusCode::RANGE_NOT_SATISFIABLE)
        );
        assert_eq!(
            parse_byte_range(Some("bytes=1000-2000"), 500),
            Err(StatusCode::RANGE_NOT_SATISFIABLE)
        );
        assert_eq!(
            parse_byte_range(Some("bytes=300-100"), 500),
            Err(StatusCode::RANGE_NOT_SATISFIABLE)
        );
    }

    #[test]
    fn test_is_valid_bvid() {
        assert!(is_valid_bvid("BV1xx411c7mD"));
        assert!(!is_valid_bvid(""));
        assert!(!is_valid_bvid("..\\..\\secret"));
        assert!(!is_valid_bvid("BV123/../../evil"));
        assert!(!is_valid_bvid("av123456"));
    }

    #[test]
    fn test_is_allowed_bilibili_cdn_url() {
        assert!(is_allowed_bilibili_cdn_url("https://upos-sz-mirrorcos.bilivideo.com/upgcxcode/test.m4s"));
        assert!(is_allowed_bilibili_cdn_url("https://xy123.mcdn.bilivideo.cn:4483/v1/resource/test.m4s"));
        assert!(is_allowed_bilibili_cdn_url("https://i0.hdslb.com/bfs/audio/test.m4a"));

        assert!(!is_allowed_bilibili_cdn_url("http://127.0.0.1:8080/secret"));
        assert!(!is_allowed_bilibili_cdn_url("http://192.168.1.1/admin"));
        assert!(!is_allowed_bilibili_cdn_url("http://localhost:3000/test"));
        assert!(!is_allowed_bilibili_cdn_url("file:///C:/Windows/win.ini"));
        assert!(!is_allowed_bilibili_cdn_url("https://evilbilivideo.com/fake.m4s"));
        assert!(!is_allowed_bilibili_cdn_url("https://user@upos-sz-mirrorcos.bilivideo.com/test.m4s"));
    }

    #[test]
    fn test_enforce_audio_cache_limit_lru_and_parts() {
        let unique = format!(
            "bili_player_cache_lru_test_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        );
        let test_dir = std::env::temp_dir().join(unique);
        std::fs::create_dir_all(&test_dir).expect("创建测试缓存目录失败");

        let old_file = test_dir.join("BV1old_1_30280.m4s");
        let mid_file = test_dir.join("BV1mid_2_30280.m4s");
        let new_file = test_dir.join("BV1new_3_30280.m4s");
        let part_file = test_dir.join("BV1tmp_4_30280.m4s.1.part");

        let now = std::time::SystemTime::now();
        let data = vec![b'a'; 200];

        let write_with_age = |path: &std::path::Path, age_secs: u64| {
            std::fs::write(path, &data).unwrap();
            let f = std::fs::OpenOptions::new().write(true).open(path).unwrap();
            f.set_modified(now - std::time::Duration::from_secs(age_secs))
                .unwrap();
        };

        write_with_age(&old_file, 120);
        write_with_age(&mid_file, 60);
        write_with_age(&new_file, 10);

        std::fs::write(&part_file, b"partial").unwrap();

        enforce_audio_cache_limit_sync(&test_dir, 450, true);

        assert!(!part_file.exists(), "启动清理应移除残留 .part 临时文件");
        assert!(!old_file.exists(), "超额后应淘汰时间戳最早的缓存文件");
        assert!(mid_file.exists(), "较新的缓存文件应保留");
        assert!(new_file.exists(), "最新的缓存文件应保留");

        let _ = std::fs::remove_dir_all(&test_dir);
    }

    #[test]
    fn test_is_safe_public_cdn_redirect_url() {
        let check = |raw: &str| {
            let parsed = reqwest::Url::parse(raw).expect("测试 URL 应可解析");
            is_safe_public_cdn_redirect_url(&parsed)
        };

        assert!(check("https://zz12.yirujs.com/upgcxcode/test.m4s"));
        assert!(check("https://upos-sz-mirrorhw.bilivideo.com/test.m4s"));
        assert!(check("https://119.167.255.10/test.m4s"));

        assert!(!check("http://127.0.0.1:8080/a"));
        assert!(!check("http://10.0.0.1/a"));
        assert!(!check("http://192.168.1.1/a"));
        assert!(!check("http://172.16.0.1/a"));
        assert!(!check("http://169.254.169.254/latest/meta-data"));
        assert!(!check("http://100.64.0.1/a"));
        assert!(!check("http://[::1]/a"));
        assert!(!check("http://[::ffff:127.0.0.1]/a"));
        assert!(!check("http://localhost/a"));
        assert!(!check("http://fileserver.local/a"));
        assert!(!check("http://intranet/a"));
        assert!(!check("ftp://zz12.yirujs.com/test.m4s"));
        assert!(!check("https://user@zz12.yirujs.com/test.m4s"));
    }
}
