import type { IHttpClient, HttpRequestOptions, HttpResponse } from '@bbplayer/shared-core'
import { invoke } from '@tauri-apps/api/core'
import { logDebug, logError } from '../utils/debugLogger'

interface NativeHttpResponse {
	ok: boolean
	status: number
	status_text: string
	headers: Record<string, string>
	body: string
	body_base64?: string | null
}

let requestSeq = 1

function createAbortError(): Error {
	const err = new Error('The operation was aborted.')
	err.name = 'AbortError'
	return err
}

function decodeBase64ToArrayBuffer(b64: string): ArrayBuffer {
	const binary = atob(b64)
	const len = binary.length
	const bytes = new Uint8Array(len)
	for (let i = 0; i < len; i++) {
		bytes[i] = binary.charCodeAt(i)
	}
	return bytes.buffer
}

export class DesktopTauriHttpClient implements IHttpClient {
	async fetch(url: string, options: HttpRequestOptions = {}): Promise<HttpResponse> {
		if (options.signal?.aborted) {
			throw createAbortError()
		}

		let bodyStr: string | undefined = undefined
		if (options.body) {
			bodyStr =
				typeof options.body === 'string'
					? options.body
					: JSON.stringify(options.body)
		}

		const requestId = `req_${Date.now()}_${requestSeq++}`
		let aborted = false
		let abortReject: ((reason?: any) => void) | null = null

		const onAbort = () => {
			aborted = true
			invoke('cancel_http_request', { requestId }).catch(() => {})
			if (abortReject) {
				abortReject(createAbortError())
				abortReject = null
			}
		}

		if (options.signal) {
			options.signal.addEventListener('abort', onAbort, { once: true })
		}

		const invokeWithAbort = (): Promise<NativeHttpResponse> => {
			return new Promise<NativeHttpResponse>((resolve, reject) => {
				if (aborted || options.signal?.aborted) {
					reject(createAbortError())
					return
				}
				abortReject = reject
				invoke<NativeHttpResponse>('native_http_request', {
					request: {
						url,
						method: options.method || 'GET',
						headers: options.headers || {},
						body: bodyStr,
						request_id: requestId,
						follow_redirects: options.followRedirects ?? true,
					},
				})
					.then((res) => {
						abortReject = null
						if (aborted || options.signal?.aborted) {
							reject(createAbortError())
						} else {
							resolve(res)
						}
					})
					.catch((err) => {
						abortReject = null
						reject(err)
					})
			})
		}

		const executeNative = async (attempt: number): Promise<NativeHttpResponse> => {
			try {
				return await invokeWithAbort()
			} catch (err: any) {
				if (aborted || err?.name === 'AbortError' || String(err).includes('AbortError')) {
					throw createAbortError()
				}
				if (attempt < 2) {
					logDebug(
						'DesktopHttpClient',
						`Native HTTP 请求首发异常，将在 300ms 后自动重试 (1/2): ${err?.message || err}`,
					)
					await new Promise((r) => setTimeout(r, 300))
					if (aborted || options.signal?.aborted) {
						throw createAbortError()
					}
					return await invokeWithAbort()
				}
				throw err
			}
		}

		try {
			const res = await executeNative(1)

			const headerMap = new Map<string, string>()
			for (const [key, val] of Object.entries(res.headers)) {
				headerMap.set(key.toLowerCase(), val)
			}
			const headers = {
				get: (name: string) => headerMap.get(name.toLowerCase()) ?? null,
				has: (name: string) => headerMap.has(name.toLowerCase()),
				entries: () => headerMap.entries(),
				forEach: (callback: any) => headerMap.forEach(callback),
			} as unknown as Headers

			return {
				ok: res.ok,
				status: res.status,
				statusText: res.status_text,
				headers,
				json: async () => JSON.parse(res.body),
				text: async () => res.body,
				arrayBuffer: async () =>
					res.body_base64
						? decodeBase64ToArrayBuffer(res.body_base64)
						: new TextEncoder().encode(res.body).buffer,
			}
		} catch (err: any) {
			if (err?.name === 'AbortError') {
				throw err
			}
			logError('DesktopHttpClient', `Native HTTP 请求彻底失败 [${url.substring(0, 100)}]`, err)
			throw new Error(`Native HTTP 请求失败: ${err?.message || err}`)
		} finally {
			if (options.signal) {
				options.signal.removeEventListener('abort', onAbort)
			}
		}
	}
}
