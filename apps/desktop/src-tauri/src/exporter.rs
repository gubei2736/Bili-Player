use futures_util::StreamExt;
use mp4ameta::{Data, Fourcc, Tag};
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::Manager;
use tokio::io::AsyncWriteExt;

static CUSTOM_FFMPEG_PATH: OnceLock<Mutex<Option<String>>> = OnceLock::new();

fn get_custom_ffmpeg_store() -> &'static Mutex<Option<String>> {
    CUSTOM_FFMPEG_PATH.get_or_init(|| Mutex::new(None))
}

#[derive(Debug, Serialize, Clone)]
pub struct FfmpegStatus {
    pub available: bool,
    pub resolved_path: Option<String>,
    pub version: Option<String>,
    pub custom_path: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ExportTrackParams {
    #[serde(default)]
    pub cached_file_path: Option<String>,
    #[serde(default)]
    pub stream_url: Option<String>,
    #[serde(default)]
    pub backup_urls: Vec<String>,
    #[serde(default)]
    pub cache_save_path: Option<String>,
    pub output_path: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub cover_url: Option<String>,
    pub lyrics: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ExportResult {
    pub success: bool,
    pub file_path: String,
    pub file_size: u64,
}

fn extract_ffmpeg_version_line(stdout: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(stdout);
    text.lines()
        .map(|l| l.trim())
        .find(|l| !l.is_empty())
        .map(|l| l.chars().take(120).collect())
}

fn probe_ffmpeg_binary(candidate: &Path) -> Option<String> {
    let mut check_cmd = std::process::Command::new(candidate);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        check_cmd.creation_flags(0x08000000);
    }
    let output = check_cmd.arg("-version").output().ok()?;
    if output.status.success() {
        Some(
            extract_ffmpeg_version_line(&output.stdout)
                .unwrap_or_else(|| "ffmpeg available".to_string()),
        )
    } else {
        None
    }
}

fn resolve_ffmpeg_with_version() -> (Option<PathBuf>, Option<String>) {
    // 1. 优先使用用户在设置页显式配置的 FFmpeg 可执行路径
    if let Ok(guard) = get_custom_ffmpeg_store().lock() {
        if let Some(ref raw) = *guard {
            let trimmed = raw.trim();
            if !trimmed.is_empty() {
                let p = PathBuf::from(trimmed);
                if p.is_file() {
                    if let Some(ver) = probe_ffmpeg_binary(&p) {
                        return (Some(p), Some(ver));
                    }
                }
            }
        }
    }

    // 2. 其次检查环境变量 FFMPEG_BINARY（支持外部工具链注入，不硬编码个人目录）
    if let Ok(env_bin) = std::env::var("FFMPEG_BINARY") {
        let trimmed = env_bin.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if p.is_file() {
                if let Some(ver) = probe_ffmpeg_binary(&p) {
                    return (Some(p), Some(ver));
                }
            }
        }
    }

    // 3. 回退系统 PATH 中的 ffmpeg
    let system_ffmpeg = PathBuf::from("ffmpeg");
    if let Some(ver) = probe_ffmpeg_binary(&system_ffmpeg) {
        return (Some(system_ffmpeg), Some(ver));
    }

    (None, None)
}

fn find_ffmpeg() -> Option<PathBuf> {
    resolve_ffmpeg_with_version().0
}

#[tauri::command]
pub async fn get_ffmpeg_status() -> FfmpegStatus {
    tokio::task::spawn_blocking(|| {
        let custom_path = get_custom_ffmpeg_store()
            .lock()
            .ok()
            .and_then(|g| g.clone());
        let (resolved, version) = resolve_ffmpeg_with_version();
        FfmpegStatus {
            available: resolved.is_some(),
            resolved_path: resolved.map(|p| p.to_string_lossy().to_string()),
            version,
            custom_path,
        }
    })
    .await
    .unwrap_or(FfmpegStatus {
        available: false,
        resolved_path: None,
        version: None,
        custom_path: None,
    })
}

#[tauri::command]
pub async fn set_ffmpeg_path(path: Option<String>) -> Result<FfmpegStatus, String> {
    let cleaned = path.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());

    if let Some(ref p_str) = cleaned {
        let candidate = PathBuf::from(p_str);
        if !candidate.is_file() {
            return Err("指定的 FFmpeg 可执行文件不存在".to_string());
        }
        let check_path = candidate.clone();
        let valid = tokio::task::spawn_blocking(move || probe_ffmpeg_binary(&check_path))
            .await
            .map_err(|e| format!("检测 FFmpeg 异常: {}", e))?;
        if valid.is_none() {
            return Err("指定文件无法正常执行 ffmpeg -version，请确认选择的是正确的 FFmpeg 程序".to_string());
        }
    }

    if let Ok(mut guard) = get_custom_ffmpeg_store().lock() {
        *guard = cleaned;
    }

    Ok(get_ffmpeg_status().await)
}

#[tauri::command]
pub async fn pick_ffmpeg_binary(default_path: Option<String>) -> Result<Option<String>, String> {
    let mut dialog = rfd::AsyncFileDialog::new().set_title("选择 FFmpeg 可执行文件");
    #[cfg(target_os = "windows")]
    {
        dialog = dialog.add_filter("FFmpeg 可执行文件 (*.exe)", &["exe"]);
    }
    if let Some(ref raw) = default_path {
        let p = Path::new(raw.trim());
        if let Some(dir) = if p.is_file() { p.parent() } else { Some(p) } {
            if dir.exists() {
                dialog = dialog.set_directory(dir);
            }
        }
    }
    let file = dialog.pick_file().await;
    Ok(file.map(|f| f.path().to_string_lossy().to_string()))
}

fn is_path_in_audio_cache(app: &tauri::AppHandle, candidate: &Path) -> bool {
    let Ok(cache_dir) = app.path().app_cache_dir() else {
        return false;
    };
    let audio_cache = cache_dir.join("audio_cache");
    let Ok(canon_cache) = fs::canonicalize(&audio_cache) else {
        return false;
    };
    let Ok(canon_file) = fs::canonicalize(candidate) else {
        return false;
    };
    canon_file.is_file() && canon_file.starts_with(&canon_cache)
}

fn is_raw_flac_header(path: &Path) -> bool {
    let Ok(mut f) = File::open(path) else {
        return false;
    };
    let mut magic = [0u8; 4];
    if f.read_exact(&mut magic).is_ok() {
        return &magic == b"fLaC";
    }
    false
}

#[tauri::command]
pub async fn export_track_audio(
    app: tauri::AppHandle,
    params: ExportTrackParams,
) -> Result<ExportResult, String> {
    let out_path = PathBuf::from(&params.output_path);
    if let Some(parent) = out_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建导出目录失败: {}", e))?;
    }

    let is_flac_target = out_path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|s| s.eq_ignore_ascii_case("flac"))
        .unwrap_or(false);

    // 校验本地缓存文件必须源自应用音频缓存或受信任的本地音乐白名单，防止任意文件读取转发
    let validated_cached_path: Option<PathBuf> = match &params.cached_file_path {
        Some(p) if !p.trim().is_empty() => {
            let path = PathBuf::from(p);
            if path.exists()
                && fs::metadata(&path).map(|m| m.len() > 0).unwrap_or(false)
                && (is_path_in_audio_cache(&app, &path)
                    || crate::local_scanner::is_path_authorized_audio(&path).is_some())
            {
                Some(path)
            } else {
                None
            }
        }
        _ => None,
    };

    let temp_audio_path = if is_flac_target {
        out_path.with_extension("tmp_download.m4s")
    } else {
        out_path.clone()
    };

    if let Some(ref cached_path) = validated_cached_path {
        fs::copy(cached_path, &temp_audio_path)
            .map_err(|e| format!("复制本地缓存音频文件失败: {}", e))?;
    } else if let Some(ref stream_url) = params.stream_url {
        let mut candidate_urls: Vec<String> = Vec::new();
        for raw in std::iter::once(stream_url.as_str()).chain(params.backup_urls.iter().map(|s| s.as_str())) {
            let trimmed = raw.trim();
            if !trimmed.is_empty()
                && crate::stream_proxy::is_allowed_bilibili_cdn_url(trimmed)
                && !candidate_urls.iter().any(|u| u == trimmed)
            {
                candidate_urls.push(trimmed.to_string());
            }
        }

        if stream_url.trim().is_empty() && candidate_urls.is_empty() {
            return Err("未找到本地缓存且音频流地址为空".to_string());
        }
        if candidate_urls.is_empty() {
            return Err("安全限制：音频流地址不在允许的 B 站 CDN 域名列表中".to_string());
        }

        let client = reqwest::Client::builder()
            .redirect(crate::stream_proxy::cdn_redirect_policy())
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(300))
            .user_agent(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            )
            .build()
            .map_err(|e| format!("初始化网络请求客户端失败: {}", e))?;

        let mut selected_resp: Option<reqwest::Response> = None;
        let mut last_err = String::new();

        for target_url in &candidate_urls {
            match client
                .get(target_url)
                .header(reqwest::header::REFERER, "https://www.bilibili.com/")
                .send()
                .await
            {
                Ok(r) if r.status().is_success() => {
                    selected_resp = Some(r);
                    break;
                }
                Ok(r) => {
                    last_err = format!("下载音频流服务器返回错误状态码: {}", r.status());
                }
                Err(e) => {
                    last_err = format!("请求远程音频流失败: {}", e);
                }
            }
        }

        let resp = match selected_resp {
            Some(r) => r,
            None => return Err(last_err),
        };

        // 流式分块写盘，避免大体积无损流一次性驻留内存
        let mut out_file = tokio::fs::File::create(&temp_audio_path)
            .await
            .map_err(|e| format!("创建音频临时文件失败: {}", e))?;
        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let bytes = chunk.map_err(|e| {
                let _ = fs::remove_file(&temp_audio_path);
                format!("读取音频流分片失败: {}", e)
            })?;
            out_file.write_all(&bytes).await.map_err(|e| {
                let _ = fs::remove_file(&temp_audio_path);
                format!("写入音频临时文件失败: {}", e)
            })?;
        }
        out_file
            .flush()
            .await
            .map_err(|e| format!("刷新音频临时文件失败: {}", e))?;
        drop(out_file);

        // 若提供了 cache_save_path 且位于应用缓存目录内，流式复制复用并在落盘后触发 LRU 容量控制
        if let Some(ref cache_save_path) = params.cache_save_path {
            if let Ok(cache_base) = app.path().app_cache_dir() {
                let cache_p = PathBuf::from(cache_save_path);
                if let Some(parent) = cache_p.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                if let (Ok(c_base), Ok(c_parent)) = (
                    fs::canonicalize(&cache_base),
                    cache_p.parent().map(fs::canonicalize).transpose(),
                ) {
                    if c_parent.is_some_and(|p| p.starts_with(&c_base))
                        && fs::copy(&temp_audio_path, &cache_p).is_ok()
                    {
                        let audio_cache_dir = cache_base.join("audio_cache");
                        let _ = tokio::task::spawn_blocking(move || {
                            crate::stream_proxy::enforce_audio_cache_limit_sync(
                                &audio_cache_dir,
                                crate::stream_proxy::MAX_AUDIO_CACHE_BYTES,
                                false,
                            );
                        })
                        .await;
                    }
                }
            }
        }
    } else {
        return Err("音频尚未在本地缓存，且未提供下载流地址".to_string());
    }

    // 2. 获取内嵌封面
    let cover_data: Option<Vec<u8>> = if let Some(ref url) = params.cover_url {
        let trimmed_cover = url.trim();
        if trimmed_cover.starts_with("https://") || trimmed_cover.starts_with("http://") {
            if let Ok(c) = reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(6))
                .timeout(Duration::from_secs(15))
                .build()
            {
                if let Ok(res) = c.get(trimmed_cover).send().await {
                    if res.status().is_success() {
                        res.bytes().await.ok().map(|b| b.to_vec())
                    } else {
                        None
                    }
                } else {
                    None
                }
            } else {
                None
            }
        } else {
            None
        }
    } else {
        None
    };

    // 3. 封装与元数据写入
    if is_flac_target {
        let ffmpeg_opt = find_ffmpeg();
        if let Some(ffmpeg_bin) = ffmpeg_opt {
            let temp_cover_path = if let Some(ref bytes) = cover_data {
                let cov = out_path.with_extension("tmp_cov.jpg");
                let _ = fs::write(&cov, bytes);
                Some(cov)
            } else {
                None
            };

            let mut cmd = std::process::Command::new(&ffmpeg_bin);
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x08000000);
            }

            cmd.arg("-y").arg("-i").arg(&temp_audio_path);

            if let Some(ref cov_path) = temp_cover_path {
                cmd.arg("-i")
                    .arg(cov_path)
                    .arg("-map")
                    .arg("0:a")
                    .arg("-map")
                    .arg("1:0")
                    .arg("-c:a")
                    .arg("copy")
                    .arg("-c:v")
                    .arg("copy")
                    .arg("-disposition:v:0")
                    .arg("attached_pic");
            } else {
                cmd.arg("-c:a").arg("copy");
            }

            cmd.arg("-metadata")
                .arg(format!("title={}", params.title))
                .arg("-metadata")
                .arg(format!("artist={}", params.artist));

            if let Some(ref album) = params.album {
                cmd.arg("-metadata").arg(format!("album={}", album));
            }
            if let Some(ref lyr) = params.lyrics {
                cmd.arg("-metadata").arg(format!("lyrics={}", lyr));
            }
            cmd.arg(&out_path);

            let output_res = cmd.output();
            let _ = fs::remove_file(&temp_audio_path);
            if let Some(ref cov_path) = temp_cover_path {
                let _ = fs::remove_file(cov_path);
            }

            match output_res {
                Ok(out) if out.status.success() => {}
                Ok(out) => {
                    let _ = fs::remove_file(&out_path);
                    let stderr_tail = String::from_utf8_lossy(&out.stderr);
                    return Err(format!(
                        "FFmpeg 转封装 FLAC 失败（源音轨可能不是 FLAC 编码，建议改用 .m4a 导出）: {}",
                        stderr_tail.chars().take(200).collect::<String>()
                    ));
                }
                Err(e) => {
                    let _ = fs::remove_file(&out_path);
                    return Err(format!("启动 FFmpeg 执行转封装失败: {}", e));
                }
            }
        } else if is_raw_flac_header(&temp_audio_path) {
            fs::rename(&temp_audio_path, &out_path)
                .map_err(|e| format!("保存原生 FLAC 文件失败: {}", e))?;
        } else {
            let _ = fs::remove_file(&temp_audio_path);
            return Err("导出 FLAC 无损容器需要安装 FFmpeg 以解除 fMP4 (.m4s) 封装，请先配置 FFmpeg 或选择 .m4a 格式导出".to_string());
        }
    } else {
        match Tag::read_from_path(&out_path) {
            Ok(mut tag) => {
                tag.set_title(&params.title);
                tag.set_artist(&params.artist);
                if let Some(ref album) = params.album {
                    tag.set_album(album);
                }
                if let Some(ref lyr) = params.lyrics {
                    tag.set_lyrics(lyr);
                }
                if let Some(bytes) = cover_data {
                    tag.set_data(Fourcc(*b"covr"), Data::Jpeg(bytes));
                }
                let _ = tag.write_to_path(&out_path);
            }
            Err(err) => {
                log::warn!("Could not parse mp4 atoms for tagging: {}", err);
            }
        }
    }

    let meta = fs::metadata(&out_path).map_err(|e| format!("未找到导出文件: {}", e))?;

    Ok(ExportResult {
        success: true,
        file_path: out_path.to_string_lossy().to_string(),
        file_size: meta.len(),
    })
}

/// 兼容旧前端调用名，内部直接转发至 `export_track_audio`
#[tauri::command]
pub async fn export_cached_track_to_m4a(
    app: tauri::AppHandle,
    params: ExportTrackParams,
) -> Result<ExportResult, String> {
    export_track_audio(app, params).await
}

#[tauri::command]
pub async fn pick_export_path(
    default_filename: String,
    default_dir: Option<String>,
) -> Result<Option<String>, String> {
    let mut dialog = rfd::AsyncFileDialog::new()
        .set_file_name(&default_filename)
        .add_filter("音频文件 (*.m4a; *.flac)", &["m4a", "flac"]);

    if let Some(ref dir) = default_dir {
        dialog = dialog.set_directory(dir);
    }

    let file = dialog.save_file().await;
    Ok(file.map(|f| f.path().to_string_lossy().to_string()))
}

#[tauri::command]
pub async fn pick_export_dir(default_dir: Option<String>) -> Result<Option<String>, String> {
    let mut dialog = rfd::AsyncFileDialog::new().set_title("选择音频导出目录");
    if let Some(ref dir) = default_dir {
        dialog = dialog.set_directory(dir);
    }
    let folder = dialog.pick_folder().await;
    Ok(folder.map(|f| f.path().to_string_lossy().to_string()))
}

#[tauri::command]
pub fn open_folder_in_explorer(folder_path: String) -> Result<(), String> {
    let path = Path::new(&folder_path);
    let target = if path.is_file() {
        path.parent().unwrap_or(path)
    } else {
        path
    };

    let canonical_dir =
        fs::canonicalize(target).map_err(|_| "目标目录不存在或无法访问".to_string())?;
    if !canonical_dir.is_dir() {
        return Err("目标路径不是有效目录".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = std::process::Command::new("explorer");
        cmd.creation_flags(0x08000000);
        cmd.arg(&canonical_dir)
            .spawn()
            .map_err(|e| format!("打开系统文件夹失败: {}", e))?;
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::process::Command::new("open")
            .arg(&canonical_dir)
            .spawn()
            .map_err(|e| format!("打开目录失败: {}", e))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_extract_ffmpeg_version_line() {
        let sample = b"ffmpeg version 7.1-full_build Copyright (c) 2000-2024 the FFmpeg developers\nbuilt with gcc 14\n";
        assert_eq!(
            extract_ffmpeg_version_line(sample).as_deref(),
            Some("ffmpeg version 7.1-full_build Copyright (c) 2000-2024 the FFmpeg developers")
        );
        assert_eq!(extract_ffmpeg_version_line(b"   \n"), None);
    }
}
