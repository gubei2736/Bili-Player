import { invoke } from '@tauri-apps/api/core'
import type { SecureCredentialStorage } from '@bbplayer/shared-core'

/**
 * 基于 Tauri 原生安全凭据库的敏感 Cookie 存储适配器：
 * Windows 平台使用系统 DPAPI (CryptProtectData) 绑定当前用户加密落盘，
 * 避免登录态 Cookie 以明文保存在 SQLite 数据库中。
 */
export function createDesktopSecureCredentialStorage(): SecureCredentialStorage {
	return {
		getSecret: async (key: string): Promise<string | null> => {
			try {
				const res = await invoke<string | null>('load_secure_secret', { key })
				return res ?? null
			} catch (err) {
				console.warn(`[SecureStore] 读取安全凭据 ${key} 失败:`, err)
				return null
			}
		},

		setSecret: async (key: string, value: string): Promise<void> => {
			try {
				await invoke('save_secure_secret', { key, value })
			} catch (err) {
				console.warn(`[SecureStore] 写入安全凭据 ${key} 失败:`, err)
			}
		},

		deleteSecret: async (key: string): Promise<void> => {
			try {
				await invoke('delete_secure_secret', { key })
			} catch (err) {
				console.warn(`[SecureStore] 删除安全凭据 ${key} 失败:`, err)
			}
		},
	}
}
