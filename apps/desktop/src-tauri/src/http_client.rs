use reqwest::header::{HeaderMap, HeaderName, HeaderValue, SET_COOKIE};
use reqwest::StatusCode;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tokio::sync::oneshot;

fn default_follow_redirects() -> bool {
    true
}

#[derive(Debug, Deserialize)]
pub struct NativeHttpRequest {
    pub url: String,
    pub method: Option<String>,
    pub headers: Option<HashMap<String, String>>,
    pub body: Option<String>,
    pub request_id: Option<String>,
    #[serde(default = "default_follow_redirects")]
    pub follow_redirects: bool,
}

#[derive(Debug, Serialize)]
pub struct NativeHttpResponse {
    pub ok: bool,
    pub status: u16,
    pub status_text: String,
    pub headers: HashMap<String, String>,
    pub body: String,
    pub body_base64: Option<String>,
}

#[derive(Clone, Debug)]
struct ProxyConfig {
    mode: String, // "system" | "custom" | "none"
    custom_url: Option<String>,
}

impl Default for ProxyConfig {
    fn default() -> Self {
        Self {
            mode: "system".to_string(),
            custom_url: None,
        }
    }
}

static DIRECT_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static SYSTEM_PROXY_CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
static PROXY_CONFIG: OnceLock<Mutex<ProxyConfig>> = OnceLock::new();
static CUSTOM_CLIENT_CACHE: OnceLock<Mutex<Option<(String, reqwest::Client)>>> = OnceLock::new();
static IN_FLIGHT_ABORT_HANDLES: OnceLock<Mutex<HashMap<String, oneshot::Sender<()>>>> =
    OnceLock::new();

fn get_proxy_config_store() -> &'static Mutex<ProxyConfig> {
    PROXY_CONFIG.get_or_init(|| Mutex::new(ProxyConfig::default()))
}

fn get_abort_handles_store() -> &'static Mutex<HashMap<String, oneshot::Sender<()>>> {
    IN_FLIGHT_ABORT_HANDLES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn get_direct_client() -> &'static reqwest::Client {
    DIRECT_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(6))
            .timeout(Duration::from_secs(20))
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

fn get_system_proxy_client() -> &'static reqwest::Client {
    // 使用 reqwest 默认系统代理策略（自动读取 OS 系统代理与 HTTP_PROXY/HTTPS_PROXY 环境变量）
    SYSTEM_PROXY_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(6))
            .timeout(Duration::from_secs(20))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    })
}

fn get_custom_proxy_client(proxy_url: &str) -> Option<reqwest::Client> {
    let cache = CUSTOM_CLIENT_CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(guard) = cache.lock() {
        if let Some((ref cached_url, ref client)) = *guard {
            if cached_url == proxy_url {
                return Some(client.clone());
            }
        }
    }

    let proxy = reqwest::Proxy::all(proxy_url).ok()?;
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(20))
        .proxy(proxy)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .ok()?;

    if let Ok(mut guard) = cache.lock() {
        *guard = Some((proxy_url.to_string(), client.clone()));
    }
    Some(client)
}

/// 供流媒体代理在需要代理兜底时获取当前用户配置的自定义代理客户端
pub fn build_custom_proxy_client_for_stream() -> Option<reqwest::Client> {
    let cfg = get_proxy_config_store().lock().ok()?.clone();
    if cfg.mode == "custom" {
        if let Some(ref raw) = cfg.custom_url {
            let trimmed = raw.trim();
            if !trimmed.is_empty() {
                if let Ok(proxy) = reqwest::Proxy::all(trimmed) {
                    return reqwest::Client::builder()
                        .proxy(proxy)
                        .redirect(crate::stream_proxy::cdn_redirect_policy())
                        .connect_timeout(Duration::from_secs(6))
                        .build()
                        .ok();
                }
            }
        }
    }
    None
}

#[tauri::command]
pub fn set_network_proxy_config(mode: String, custom_url: Option<String>) -> Result<(), String> {
    let normalized_mode = match mode.as_str() {
        "system" | "custom" | "none" => mode,
        _ => return Err("无效的代理模式".to_string()),
    };

    if normalized_mode == "custom" {
        let raw = custom_url.as_deref().unwrap_or("").trim();
        if raw.is_empty() {
            return Err("自定义代理地址不能为空".to_string());
        }
        reqwest::Proxy::all(raw).map_err(|e| format!("代理地址格式无效: {}", e))?;
    }

    if let Ok(mut guard) = get_proxy_config_store().lock() {
        guard.mode = normalized_mode;
        guard.custom_url = custom_url.map(|s| s.trim().to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn cancel_http_request(request_id: String) {
    if let Ok(mut map) = get_abort_handles_store().lock() {
        if let Some(tx) = map.remove(&request_id) {
            let _ = tx.send(());
        }
    }
}

pub fn truncate_url_preview(url: &str, max_chars: usize) -> String {
    match url.char_indices().nth(max_chars) {
        Some((idx, _)) => format!("{}...", &url[..idx]),
        None => url.to_string(),
    }
}

/// 提取主机名用于重定向同站判断，防止跨域重定向泄露 Cookie/Authorization
pub fn is_same_registrable_domain(initial_url: &str, target_url: &str) -> bool {
    let Ok(u1) = reqwest::Url::parse(initial_url) else {
        return false;
    };
    let Ok(u2) = reqwest::Url::parse(target_url) else {
        return false;
    };
    let (Some(h1), Some(h2)) = (u1.host_str(), u2.host_str()) else {
        return false;
    };
    let h1 = h1.to_ascii_lowercase();
    let h2 = h2.to_ascii_lowercase();
    if h1 == h2 {
        return true;
    }

    const TRUSTED_BASES: &[&str] = &[
        "bilibili.com",
        "bilivideo.com",
        "bilivideo.cn",
        "hdslb.com",
        "163.com",
        "qq.com",
    ];
    for base in TRUSTED_BASES {
        let suffix = format!(".{}", base);
        let m1 = h1 == *base || h1.ends_with(&suffix);
        let m2 = h2 == *base || h2.ends_with(&suffix);
        if m1 && m2 {
            return true;
        }
    }
    false
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = if chunk.len() > 1 { chunk[1] as usize } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as usize } else { 0 };

        out.push(TABLE[(b0 >> 2) & 0x3F] as char);
        out.push(TABLE[((b0 & 0x03) << 4) | ((b1 >> 4) & 0x0F)] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((b1 & 0x0F) << 2) | ((b2 >> 6) & 0x03)] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[b2 & 0x3F] as char);
        } else {
            out.push('=');
        }
    }
    out
}

async fn execute_request_on_client(
    client: &reqwest::Client,
    request: &NativeHttpRequest,
) -> Result<NativeHttpResponse, String> {
    let method = request
        .method
        .as_deref()
        .unwrap_or("GET")
        .to_uppercase();

    let mut current_method = method;
    let mut current_url = request.url.clone();
    let mut all_set_cookies: Vec<String> = Vec::new();
    let mut redirect_count = 0;

    loop {
        let same_site = redirect_count == 0 || is_same_registrable_domain(&request.url, &current_url);

        let req_builder = match current_method.as_str() {
            "POST" => client.post(&current_url),
            "PUT" => client.put(&current_url),
            "DELETE" => client.delete(&current_url),
            "HEAD" => client.head(&current_url),
            _ => client.get(&current_url),
        };

        let mut header_map = HeaderMap::new();
        if let Some(ref headers) = request.headers {
            for (k, v) in headers {
                let lower_k = k.to_lowercase();
                // 跨域重定向时剥离敏感认证请求头，防止 Cookie 与令牌泄露给第三方站点
                if !same_site
                    && matches!(
                        lower_k.as_str(),
                        "cookie" | "authorization" | "referer" | "x-csrf-token"
                    )
                {
                    continue;
                }
                if let (Ok(hn), Ok(hv)) = (
                    HeaderName::from_bytes(lower_k.as_bytes()),
                    HeaderValue::from_str(v),
                ) {
                    header_map.insert(hn, hv);
                }
            }
        }

        if !header_map.contains_key("user-agent") {
            if let Ok(ua_val) = HeaderValue::from_str(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            ) {
                header_map.insert(HeaderName::from_static("user-agent"), ua_val);
            }
        }

        // 仅同站跳转才透传前面跃点下发的 Set-Cookie
        if same_site && !all_set_cookies.is_empty() && !header_map.contains_key("cookie") {
            let cookie_parts: Vec<String> = all_set_cookies
                .iter()
                .filter_map(|c| c.split(';').next().map(|p| p.trim().to_string()))
                .collect();
            if !cookie_parts.is_empty() {
                if let Ok(cv) = HeaderValue::from_str(&cookie_parts.join("; ")) {
                    header_map.insert(HeaderName::from_static("cookie"), cv);
                }
            }
        }

        let mut req_builder = req_builder.headers(header_map);
        if redirect_count == 0 && current_method != "GET" && current_method != "HEAD" {
            if let Some(ref body_str) = request.body {
                req_builder = req_builder.body(body_str.clone());
            }
        }

        let response = req_builder.send().await.map_err(|e| e.to_string())?;
        let status = response.status();

        if same_site {
            for val in response.headers().get_all(SET_COOKIE).iter() {
                if let Ok(val_str) = val.to_str() {
                    all_set_cookies.push(val_str.to_string());
                }
            }
        }

        if request.follow_redirects && status.is_redirection() && redirect_count < 5 {
            if let Some(loc) = response.headers().get(reqwest::header::LOCATION) {
                if let Ok(loc_str) = loc.to_str() {
                    current_url = if loc_str.starts_with("http://") || loc_str.starts_with("https://")
                    {
                        loc_str.to_string()
                    } else if let Ok(base_url) = reqwest::Url::parse(&current_url) {
                        base_url
                            .join(loc_str)
                            .map(|u| u.to_string())
                            .unwrap_or_else(|_| loc_str.to_string())
                    } else {
                        loc_str.to_string()
                    };

                    if matches!(
                        status,
                        StatusCode::MOVED_PERMANENTLY
                            | StatusCode::FOUND
                            | StatusCode::SEE_OTHER
                    ) && current_method == "POST"
                    {
                        current_method = "GET".to_string();
                    }

                    redirect_count += 1;
                    continue;
                }
            }
        }

        let status_code = status.as_u16();
        let status_text = status.canonical_reason().unwrap_or("").to_string();
        let ok = status.is_success() || status.is_redirection();

        let mut resp_headers = HashMap::new();
        for (name, val) in response.headers().iter() {
            let name_str = name.as_str().to_lowercase();
            if name != SET_COOKIE {
                if let Ok(val_str) = val.to_str() {
                    resp_headers.insert(name_str, val_str.to_string());
                }
            }
        }

        if !all_set_cookies.is_empty() {
            resp_headers.insert("set-cookie".to_string(), all_set_cookies.join("\n"));
        }

        let raw_bytes = response.bytes().await.map_err(|e| e.to_string())?;
        let is_binary = std::str::from_utf8(&raw_bytes).is_err() || current_url.contains("/eapi/");
        let body_base64 = if is_binary {
            Some(encode_base64(&raw_bytes))
        } else {
            None
        };
        let body = String::from_utf8_lossy(&raw_bytes).into_owned();

        return Ok(NativeHttpResponse {
            ok,
            status: status_code,
            status_text,
            headers: resp_headers,
            body,
            body_base64,
        });
    }
}

async fn perform_native_http(request: NativeHttpRequest) -> Result<NativeHttpResponse, String> {
    let url_preview = truncate_url_preview(&request.url, 90);
    let cfg = get_proxy_config_store()
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();

    // 1. 若未显式禁用代理，则根据配置选用自定义代理或系统代理，失败后回退直连
    if cfg.mode == "custom" {
        if let Some(ref custom_url) = cfg.custom_url {
            if let Some(custom_client) = get_custom_proxy_client(custom_url) {
                match execute_request_on_client(&custom_client, &request).await {
                    Ok(res) => return Ok(res),
                    Err(e) => {
                        crate::window_ext::write_log_line(&format!(
                            "[NativeHttp] 自定义代理请求异常 ({}): {}, url: {}",
                            custom_url, e, url_preview
                        ));
                    }
                }
            }
        }
    } else if cfg.mode == "system" {
        match execute_request_on_client(get_system_proxy_client(), &request).await {
            Ok(proxy_res) => {
                if proxy_res.ok || (proxy_res.status > 0 && proxy_res.status < 500) {
                    return Ok(proxy_res);
                }
            }
            Err(e) => {
                crate::window_ext::write_log_line(&format!(
                    "[NativeHttp] 系统代理通道请求异常，回退直连: {}, url: {}",
                    e, url_preview
                ));
            }
        }
    }

    // 2. 直连通道
    match execute_request_on_client(get_direct_client(), &request).await {
        Ok(res) => Ok(res),
        Err(e) => {
            crate::window_ext::write_log_line(&format!(
                "[NativeHttp] 直连通道请求异常: {}, url: {}",
                e, url_preview
            ));
            Err(e)
        }
    }
}

#[tauri::command]
pub async fn native_http_request(request: NativeHttpRequest) -> Result<NativeHttpResponse, String> {
    let req_id_opt = request.request_id.clone();
    if let Some(ref req_id) = req_id_opt {
        let (tx, rx) = oneshot::channel::<()>();
        if let Ok(mut map) = get_abort_handles_store().lock() {
            map.insert(req_id.clone(), tx);
        }

        let res = tokio::select! {
            r = perform_native_http(request) => r,
            _ = rx => Err("AbortError: 请求已取消".to_string()),
        };

        if let Ok(mut map) = get_abort_handles_store().lock() {
            map.remove(req_id);
        }
        res
    } else {
        perform_native_http(request).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_truncate_url_preview_utf8_safe() {
        let cjk = "https://api.bilibili.com/x/web-interface/search/type?keyword=".to_string()
            + &"中文歌曲名测试".repeat(20);
        let preview = truncate_url_preview(&cjk, 90);
        assert!(preview.ends_with("..."));
        assert_eq!(preview.chars().count(), 93);
    }

    #[test]
    fn test_is_same_registrable_domain() {
        assert!(is_same_registrable_domain(
            "https://api.bilibili.com/x/web-interface/nav",
            "https://passport.bilibili.com/login"
        ));
        assert!(!is_same_registrable_domain(
            "https://api.bilibili.com/x/web-interface/nav",
            "https://evil-collector.example/leak"
        ));
    }

    #[test]
    fn test_encode_base64() {
        assert_eq!(encode_base64(b"hello"), "aGVsbG8=");
        assert_eq!(encode_base64(&[0xDE, 0xAD, 0xBE, 0xEF]), "3q2+7w==");
    }
}
