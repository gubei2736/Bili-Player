use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const VAULT_DIR_NAME: &str = "secure_vault";

pub fn is_valid_secret_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 64
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn resolve_vault_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| format!("无法获取应用数据目录: {}", e))?;
    let dir = base.join(VAULT_DIR_NAME);
    fs::create_dir_all(&dir).map_err(|e| format!("创建安全凭据目录失败: {}", e))?;
    Ok(dir)
}

#[cfg(target_os = "windows")]
mod crypto_backend {
    use std::ffi::c_void;
    use std::path::Path;
    use std::ptr;

    const MAGIC_DPAPI: &[u8; 4] = b"BPW1";
    const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }

    extern "system" {
        fn LoadLibraryA(lp_lib_file_name: *const u8) -> *mut c_void;
        fn GetProcAddress(h_module: *mut c_void, lp_proc_name: *const u8) -> *mut c_void;
        fn FreeLibrary(h_lib_module: *mut c_void) -> i32;
        fn LocalFree(h_mem: *mut c_void) -> *mut c_void;
    }

    type CryptProtectDataFn = unsafe extern "system" fn(
        p_data_in: *const DataBlob,
        sz_data_descr: *const u16,
        p_optional_entropy: *const DataBlob,
        pv_reserved: *mut c_void,
        p_prompt_struct: *mut c_void,
        dw_flags: u32,
        p_data_out: *mut DataBlob,
    ) -> i32;

    type CryptUnprotectDataFn = unsafe extern "system" fn(
        p_data_in: *const DataBlob,
        ppsz_data_descr: *mut *mut u16,
        p_optional_entropy: *const DataBlob,
        pv_reserved: *mut c_void,
        p_prompt_struct: *mut c_void,
        dw_flags: u32,
        p_data_out: *mut DataBlob,
    ) -> i32;

    pub fn encrypt_bytes(_vault_dir: &Path, plaintext: &[u8]) -> Result<Vec<u8>, String> {
        unsafe {
            let crypt32 = LoadLibraryA(b"crypt32.dll\0".as_ptr());
            if crypt32.is_null() {
                return Err("加载 Windows crypt32.dll 失败".to_string());
            }
            let proc_ptr = GetProcAddress(crypt32, b"CryptProtectData\0".as_ptr());
            if proc_ptr.is_null() {
                FreeLibrary(crypt32);
                return Err("未找到 CryptProtectData 接口".to_string());
            }
            let protect_fn: CryptProtectDataFn = std::mem::transmute(proc_ptr);

            let mut in_buf = plaintext.to_vec();
            let data_in = DataBlob {
                cb_data: u32::try_from(in_buf.len())
                    .map_err(|_| "凭据数据超出最大加密长度".to_string())?,
                pb_data: if in_buf.is_empty() {
                    ptr::null_mut()
                } else {
                    in_buf.as_mut_ptr()
                },
            };
            let mut data_out = DataBlob {
                cb_data: 0,
                pb_data: ptr::null_mut(),
            };

            let ok = protect_fn(
                &data_in,
                ptr::null(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut data_out,
            );

            FreeLibrary(crypt32);

            if ok == 0 || data_out.pb_data.is_null() {
                return Err("Windows DPAPI 加密凭据失败".to_string());
            }

            let cipher_slice =
                std::slice::from_raw_parts(data_out.pb_data, data_out.cb_data as usize);
            let mut out = Vec::with_capacity(MAGIC_DPAPI.len() + cipher_slice.len());
            out.extend_from_slice(MAGIC_DPAPI);
            out.extend_from_slice(cipher_slice);

            LocalFree(data_out.pb_data as *mut c_void);
            Ok(out)
        }
    }

    pub fn decrypt_bytes(_vault_dir: &Path, encoded: &[u8]) -> Result<Vec<u8>, String> {
        if encoded.len() < MAGIC_DPAPI.len() || &encoded[..4] != MAGIC_DPAPI {
            return Err("无效的 DPAPI 凭据数据格式".to_string());
        }

        unsafe {
            let crypt32 = LoadLibraryA(b"crypt32.dll\0".as_ptr());
            if crypt32.is_null() {
                return Err("加载 Windows crypt32.dll 失败".to_string());
            }
            let proc_ptr = GetProcAddress(crypt32, b"CryptUnprotectData\0".as_ptr());
            if proc_ptr.is_null() {
                FreeLibrary(crypt32);
                return Err("未找到 CryptUnprotectData 接口".to_string());
            }
            let unprotect_fn: CryptUnprotectDataFn = std::mem::transmute(proc_ptr);

            let mut cipher = encoded[4..].to_vec();
            let data_in = DataBlob {
                cb_data: u32::try_from(cipher.len())
                    .map_err(|_| "凭据密文长度无效".to_string())?,
                pb_data: cipher.as_mut_ptr(),
            };
            let mut data_out = DataBlob {
                cb_data: 0,
                pb_data: ptr::null_mut(),
            };

            let ok = unprotect_fn(
                &data_in,
                ptr::null_mut(),
                ptr::null(),
                ptr::null_mut(),
                ptr::null_mut(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut data_out,
            );

            FreeLibrary(crypt32);

            if ok == 0 || data_out.pb_data.is_null() {
                return Err("Windows DPAPI 解密凭据失败".to_string());
            }

            let plain =
                std::slice::from_raw_parts(data_out.pb_data, data_out.cb_data as usize).to_vec();
            LocalFree(data_out.pb_data as *mut c_void);
            Ok(plain)
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod crypto_backend {
    use std::collections::hash_map::RandomState;
    use std::fs;
    use std::hash::{BuildHasher, Hasher};
    use std::path::Path;

    const MAGIC_UNIX: &[u8; 4] = b"BPU1";
    const KEY_FILE: &str = ".vault_key";

    fn get_or_create_master_key(vault_dir: &Path) -> Result<[u8; 32], String> {
        let key_path = vault_dir.join(KEY_FILE);
        if let Ok(bytes) = fs::read(&key_path) {
            if bytes.len() == 32 {
                let mut arr = [0u8; 32];
                arr.copy_from_slice(&bytes);
                return Ok(arr);
            }
        }

        let mut key = [0u8; 32];
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        for chunk in key.chunks_exact_mut(8) {
            let mut h = RandomState::new().build_hasher();
            h.write_u128(now);
            h.write_u32(std::process::id());
            chunk.copy_from_slice(&h.finish().to_le_bytes());
        }

        fs::write(&key_path, &key).map_err(|e| format!("写入本地主密钥失败: {}", e))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&key_path, fs::Permissions::from_mode(0o600));
        }
        Ok(key)
    }

    fn keystream_xor(key: &[u8; 32], nonce: &[u8; 16], data: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(data.len());
        let mut state: [u64; 4] = [
            u64::from_le_bytes(key[0..8].try_into().unwrap())
                ^ u64::from_le_bytes(nonce[0..8].try_into().unwrap()),
            u64::from_le_bytes(key[8..16].try_into().unwrap())
                ^ u64::from_le_bytes(nonce[8..16].try_into().unwrap()),
            u64::from_le_bytes(key[16..24].try_into().unwrap()),
            u64::from_le_bytes(key[24..32].try_into().unwrap()),
        ];

        for (idx, byte) in data.iter().enumerate() {
            let lane = idx & 3;
            state[lane] = state[lane]
                .wrapping_add(0x9e3779b97f4a7c15)
                .rotate_left(17)
                ^ state[(lane + 1) & 3];
            let mask = (state[lane] >> ((idx % 8) * 8)) as u8;
            out.push(byte ^ mask);
        }
        out
    }

    pub fn encrypt_bytes(vault_dir: &Path, plaintext: &[u8]) -> Result<Vec<u8>, String> {
        let key = get_or_create_master_key(vault_dir)?;
        let mut nonce = [0u8; 16];
        for chunk in nonce.chunks_exact_mut(8) {
            let h = RandomState::new().build_hasher().finish();
            chunk.copy_from_slice(&h.to_le_bytes());
        }
        let cipher = keystream_xor(&key, &nonce, plaintext);
        let mut out = Vec::with_capacity(MAGIC_UNIX.len() + nonce.len() + cipher.len());
        out.extend_from_slice(MAGIC_UNIX);
        out.extend_from_slice(&nonce);
        out.extend_from_slice(&cipher);
        Ok(out)
    }

    pub fn decrypt_bytes(vault_dir: &Path, encoded: &[u8]) -> Result<Vec<u8>, String> {
        if encoded.len() < 20 || &encoded[..4] != MAGIC_UNIX {
            return Err("无效的凭据密文格式".to_string());
        }
        let key = get_or_create_master_key(vault_dir)?;
        let mut nonce = [0u8; 16];
        nonce.copy_from_slice(&encoded[4..20]);
        Ok(keystream_xor(&key, &nonce, &encoded[20..]))
    }
}

fn secret_file_path(vault_dir: &Path, key: &str) -> PathBuf {
    vault_dir.join(format!("{}.bin", key))
}

#[tauri::command]
pub fn save_secure_secret(app: AppHandle, key: String, value: String) -> Result<(), String> {
    if !is_valid_secret_key(&key) {
        return Err("非法的安全凭据键名".to_string());
    }
    let vault_dir = resolve_vault_dir(&app)?;
    let encrypted = crypto_backend::encrypt_bytes(&vault_dir, value.as_bytes())?;
    let target = secret_file_path(&vault_dir, &key);
    let tmp = vault_dir.join(format!("{}.bin.tmp", key));
    fs::write(&tmp, &encrypted).map_err(|e| format!("写入加密凭据失败: {}", e))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, &target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("保存加密凭据失败: {}", e)
    })
}

#[tauri::command]
pub fn load_secure_secret(app: AppHandle, key: String) -> Result<Option<String>, String> {
    if !is_valid_secret_key(&key) {
        return Err("非法的安全凭据键名".to_string());
    }
    let vault_dir = resolve_vault_dir(&app)?;
    let target = secret_file_path(&vault_dir, &key);
    if !target.exists() {
        return Ok(None);
    }
    let encoded = fs::read(&target).map_err(|e| format!("读取加密凭据失败: {}", e))?;
    let plain = crypto_backend::decrypt_bytes(&vault_dir, &encoded)?;
    let text = String::from_utf8(plain).map_err(|_| "凭据内容 UTF-8 解码失败".to_string())?;
    Ok(Some(text))
}

#[tauri::command]
pub fn delete_secure_secret(app: AppHandle, key: String) -> Result<(), String> {
    if !is_valid_secret_key(&key) {
        return Err("非法的安全凭据键名".to_string());
    }
    let vault_dir = resolve_vault_dir(&app)?;
    let target = secret_file_path(&vault_dir, &key);
    if target.exists() {
        fs::remove_file(&target).map_err(|e| format!("删除加密凭据失败: {}", e))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_is_valid_secret_key() {
        assert!(is_valid_secret_key("bilibili_auth_cookie"));
        assert!(is_valid_secret_key("external_cookie_netease"));
        assert!(is_valid_secret_key("external-cookie-1"));
        assert!(!is_valid_secret_key(""));
        assert!(!is_valid_secret_key("../escape"));
        assert!(!is_valid_secret_key("a/b"));
        assert!(!is_valid_secret_key("key with space"));
    }

    #[test]
    fn test_secure_encrypt_decrypt_roundtrip() {
        let dir = std::env::temp_dir().join(format!(
            "bili_player_secure_vault_test_{}",
            std::process::id()
        ));
        let _ = fs::create_dir_all(&dir);

        let payload = r#"{"SESSDATA":"abc123%2Cxyz","bili_jct":"csrf_token_999"}"#;
        let encrypted = crypto_backend::encrypt_bytes(&dir, payload.as_bytes())
            .expect("加密凭据应成功");
        assert_ne!(encrypted, payload.as_bytes(), "密文不能等于明文");

        let decrypted =
            crypto_backend::decrypt_bytes(&dir, &encrypted).expect("解密凭据应成功");
        assert_eq!(String::from_utf8(decrypted).unwrap(), payload);

        let _ = fs::remove_dir_all(&dir);
    }
}
