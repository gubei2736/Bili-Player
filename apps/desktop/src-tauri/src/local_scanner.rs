use lofty::prelude::*;
use lofty::probe::Probe;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ScannedAudioFile {
    pub path: String,
    pub filename: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub duration: u64,
    pub has_cover: bool,
    pub size: u64,
    pub extension: String,
}

const SUPPORTED_EXTENSIONS: &[&str] = &["mp3", "flac", "wav", "m4a", "ogg", "aac", "wma", "opus"];

static AUTHORIZED_LOCAL_DIRS: OnceLock<Mutex<HashSet<PathBuf>>> = OnceLock::new();

fn get_authorized_dirs() -> &'static Mutex<HashSet<PathBuf>> {
    AUTHORIZED_LOCAL_DIRS.get_or_init(|| Mutex::new(HashSet::new()))
}

/// 将指定目录规范化并登记为已授权的本地音频目录
pub fn authorize_dir(dir: &Path) {
    if let Ok(canon) = fs::canonicalize(dir) {
        if canon.is_dir() {
            if let Ok(mut set) = get_authorized_dirs().lock() {
                set.insert(canon);
            }
        }
    }
}

/// 校验目标路径是否为受支持的音频文件，且位于用户已授权的本地目录范围内
pub fn is_path_authorized_audio(path: &Path) -> Option<PathBuf> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    if !SUPPORTED_EXTENSIONS.contains(&ext.as_str()) {
        return None;
    }

    let canonical_file = fs::canonicalize(path).ok()?;
    if !canonical_file.is_file() {
        return None;
    }

    let guard = get_authorized_dirs().lock().ok()?;
    let is_in_authorized_dir = guard.iter().any(|dir| canonical_file.starts_with(dir));
    if is_in_authorized_dir {
        Some(canonical_file)
    } else {
        None
    }
}

/// 读取已授权本地音频文件的内嵌封面图片及其 MIME 类型
pub fn read_local_audio_cover(path: &Path) -> Option<(Vec<u8>, String)> {
    let tagged_file = Probe::open(path).ok()?.read().ok()?;
    let tag = tagged_file
        .primary_tag()
        .or_else(|| tagged_file.first_tag())?;
    let pic = tag.pictures().first()?;
    let mime = pic
        .mime_type()
        .map(|m| m.as_str().to_string())
        .unwrap_or_else(|| "image/jpeg".to_string());
    Some((pic.data().to_vec(), mime))
}

/// Tauri Command: 批量登记已持久化本地曲目的父目录至白名单（仅受信任的 Tauri 前端可调用）
#[tauri::command]
pub fn authorize_local_music_paths(paths: Vec<String>) {
    for p in paths {
        let path = PathBuf::from(p.trim());
        if path.is_dir() {
            authorize_dir(&path);
        } else if let Some(parent) = path.parent() {
            if parent.exists() {
                authorize_dir(parent);
            }
        }
    }
}

/// Tauri Command: 打开系统目录选择对话框，选择要扫描的本地音乐文件夹
#[tauri::command]
pub async fn pick_local_music_dir(default_dir: Option<String>) -> Result<Option<String>, String> {
    let mut dialog = rfd::AsyncFileDialog::new().set_title("选择本地音乐扫描文件夹");
    if let Some(ref dir) = default_dir {
        dialog = dialog.set_directory(dir);
    }
    let folder = dialog.pick_folder().await;
    if let Some(ref f) = folder {
        authorize_dir(f.path());
    }
    Ok(folder.map(|f| f.path().to_string_lossy().to_string()))
}

/// 文件名兜底解析："歌手 - 歌名" 或 "歌名"
pub fn parse_filename_metadata(file_stem: &str) -> (String, String) {
    if file_stem.contains(" - ") {
        let parts: Vec<&str> = file_stem.splitn(2, " - ").collect();
        (parts[0].trim().to_string(), parts[1].trim().to_string())
    } else if file_stem.contains(" — ") {
        let parts: Vec<&str> = file_stem.splitn(2, " — ").collect();
        (parts[0].trim().to_string(), parts[1].trim().to_string())
    } else if file_stem.contains('_') && !file_stem.starts_with('_') {
        let parts: Vec<&str> = file_stem.splitn(2, '_').collect();
        if parts[0].len() <= 20 && !parts[1].is_empty() {
            (parts[0].trim().to_string(), parts[1].trim().to_string())
        } else {
            ("本地音乐".to_string(), file_stem.to_string())
        }
    } else {
        ("本地音乐".to_string(), file_stem.to_string())
    }
}

struct ExtractedAudioMeta {
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    duration: u64,
    has_cover: bool,
}

fn extract_embedded_audio_metadata(path: &Path) -> ExtractedAudioMeta {
    let Ok(probe) = Probe::open(path) else {
        return ExtractedAudioMeta {
            title: None,
            artist: None,
            album: None,
            duration: 0,
            has_cover: false,
        };
    };
    let Ok(tagged_file) = probe.read() else {
        return ExtractedAudioMeta {
            title: None,
            artist: None,
            album: None,
            duration: 0,
            has_cover: false,
        };
    };

    let duration = tagged_file.properties().duration().as_secs();
    let tag_opt = tagged_file
        .primary_tag()
        .or_else(|| tagged_file.first_tag());

    if let Some(tag) = tag_opt {
        let title = tag
            .title()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let artist = tag
            .artist()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let album = tag
            .album()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let has_cover = !tag.pictures().is_empty();
        ExtractedAudioMeta {
            title,
            artist,
            album,
            duration,
            has_cover,
        }
    } else {
        ExtractedAudioMeta {
            title: None,
            artist: None,
            album: None,
            duration,
            has_cover: false,
        }
    }
}

/// 递归扫描目录（限制最大递归深度为 6，防止无限循环或过深遍历）
fn scan_dir_recursive(dir: &Path, depth: usize, max_depth: usize, results: &mut Vec<ScannedAudioFile>) {
    if depth > max_depth {
        return;
    }
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(_) => return,
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            scan_dir_recursive(&path, depth + 1, max_depth, results);
        } else if path.is_file() {
            if let Some(ext) = path.extension().and_then(|s| s.to_str()) {
                let lower_ext = ext.to_ascii_lowercase();
                if SUPPORTED_EXTENSIONS.contains(&lower_ext.as_str()) {
                    let filename = path
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("")
                        .to_string();
                    let file_stem = path
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("")
                        .to_string();

                    let embedded = extract_embedded_audio_metadata(&path);
                    let (fallback_artist, fallback_title) = parse_filename_metadata(&file_stem);

                    let title = embedded
                        .title
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| {
                            if fallback_title.is_empty() {
                                file_stem.clone()
                            } else {
                                fallback_title
                            }
                        });

                    let artist = embedded
                        .artist
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| {
                            if fallback_artist.is_empty() {
                                "本地歌手".to_string()
                            } else {
                                fallback_artist
                            }
                        });

                    let size = entry.metadata().map(|m| m.len()).unwrap_or(0);

                    results.push(ScannedAudioFile {
                        path: path.to_string_lossy().to_string(),
                        filename,
                        title,
                        artist,
                        album: embedded.album,
                        duration: embedded.duration,
                        has_cover: embedded.has_cover,
                        size,
                        extension: lower_ext,
                    });
                }
            }
        }
    }
}

/// Tauri Command: 扫描指定目录下的音频文件（放入阻塞线程池避免卡死 Tokio 异步调度）
#[tauri::command]
pub async fn scan_local_music_dir(dir_path: String) -> Result<Vec<ScannedAudioFile>, String> {
    tokio::task::spawn_blocking(move || {
        let path = PathBuf::from(&dir_path);
        if !path.exists() {
            return Err("指定的目录不存在".to_string());
        }
        if !path.is_dir() {
            return Err("指定的路径不是文件夹目录".to_string());
        }

        authorize_dir(&path);

        let mut results = Vec::new();
        scan_dir_recursive(&path, 0, 6, &mut results);

        // 按照歌曲标题自然排序
        results.sort_by(|a, b| a.title.to_lowercase().cmp(&b.title.to_lowercase()));

        Ok(results)
    })
    .await
    .map_err(|e| format!("扫描目录任务异常: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_filename_metadata_fallback() {
        assert_eq!(
            parse_filename_metadata("周杰伦 - 晴天"),
            ("周杰伦".to_string(), "晴天".to_string())
        );
        assert_eq!(
            parse_filename_metadata("宇多田光 — One Last Kiss"),
            ("宇多田光".to_string(), "One Last Kiss".to_string())
        );
        assert_eq!(
            parse_filename_metadata("纯音乐无歌手"),
            ("本地音乐".to_string(), "纯音乐无歌手".to_string())
        );
    }
}
