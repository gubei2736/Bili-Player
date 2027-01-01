import test from 'node:test'
import assert from 'node:assert/strict'
import {
	mergeCookieStrings,
	normalizeExternalImageUrl,
	parseSetCookiePairs,
} from '../api/netease/auth'
import {
	computeHash33,
	computeQQGtk,
	parsePtuiCB,
} from '../api/qqmusic/auth'
import {
	buildBilibiliTrackFromExternal,
	formatExternalTrackSearchKeyword,
	useExternalBindingsStore,
	useExternalMusicStore,
} from '../stores/useExternalMusicStore'
import { useAuthStore } from '../stores/useAuthStore'
import {
	setSecureCredentialStorage,
	type SecureCredentialStorage,
} from '../stores/storage'

test('parseSetCookiePairs 正确解析含日期逗号与换行分隔的 Set-Cookie', () => {
	const raw = [
		'MUSIC_U=abc123token; Expires=Thu, 01 Jan 2028 00:00:00 GMT; Path=/; HttpOnly',
		'__csrf=csrf999; Max-Age=1296000; Domain=.music.163.com; Path=/',
	].join('\n')

	const parsed = parseSetCookiePairs(raw)
	assert.equal(parsed.MUSIC_U, 'abc123token')
	assert.equal(parsed.__csrf, 'csrf999')
	assert.equal(parsed.Expires, undefined)
	assert.equal(parsed.Path, undefined)

	const merged = mergeCookieStrings('os=pc; appver=2.9.7', parsed)
	assert.ok(merged.includes('MUSIC_U=abc123token'))
	assert.ok(merged.includes('__csrf=csrf999'))
	assert.ok(merged.includes('os=pc'))
})

test('QQ 音乐 hash33 / g_tk / ptuiCB 解析与封面 HTTPS 归一化正确', () => {
	// (((0*33 + 97)*33 + 98)*33 + 99) = 108966
	assert.equal(computeHash33('abc'), 108966)
	// (((5381*33 + 97)*33 + 98)*33 + 99) & 0x7fffffff = 193414437 (先用 'a' 验证: 5381*33 + 97 = 177670)
	assert.equal(computeQQGtk('a'), 177670)

	const cb = parsePtuiCB(
		"ptuiCB('0','0','https://ptlogin2.graph.qq.com/check_sig?a=1','0','登录成功！','测试昵称')",
	)
	assert.equal(cb[0], '0')
	assert.equal(cb[2], 'https://ptlogin2.graph.qq.com/check_sig?a=1')
	assert.equal(cb[5], '测试昵称')

	assert.equal(
		normalizeExternalImageUrl('http://p1.music.126.net/a.jpg'),
		'https://p1.music.126.net/a.jpg',
	)
	assert.equal(
		normalizeExternalImageUrl('//y.gtimg.cn/music/cover.jpg'),
		'https://y.gtimg.cn/music/cover.jpg',
	)
})

test('formatExternalTrackSearchKeyword 统一输出 曲名-歌手 搜索关键词', () => {
	assert.equal(
		formatExternalTrackSearchKeyword({
			title: '晴天',
			artist: '周杰伦',
			artists: ['周杰伦'],
		}),
		'晴天-周杰伦',
	)
	assert.equal(
		formatExternalTrackSearchKeyword({
			title: '  珊瑚海 ',
			artist: '周杰伦 / 梁心颐',
			artists: ['周杰伦', '梁心颐'],
		}),
		'珊瑚海-周杰伦',
	)
	assert.equal(
		formatExternalTrackSearchKeyword({
			title: '夜曲',
			artist: '未知歌手',
			artists: [],
		}),
		'夜曲',
	)
	assert.equal(
		formatExternalTrackSearchKeyword({
			title: '稻香',
			artist: '',
			artists: [],
		}),
		'稻香',
	)
})

test('useExternalMusicStore 刷新歌单与退出重登均完整保留音源绑定，并支持改绑与解绑', () => {
	const store = useExternalMusicStore.getState()
	const sourceKey = 'netease:186016'

	// 1. 写入初始歌单与曲目
	store.setPlaylists('netease', [
		{
			id: 'pl1',
			platform: 'netease',
			name: '我喜欢的音乐',
			trackCount: 1,
			isFavorite: true,
		},
	])
	store.setPlaylistTracks('netease', 'pl1', [
		{
			sourceKey,
			platform: 'netease',
			remoteId: '186016',
			title: '晴天',
			artist: '周杰伦',
			artists: ['周杰伦'],
			duration: 269,
		},
	])

	// 2. 首次绑定 B 站目标音源
	store.setBinding(sourceKey, {
		sourceKey,
		bvid: 'BV1xx411c7mD',
		cid: 1001,
		pageIndex: 2,
		pagePart: '晴天 Hi-Res',
		isMultiPage: true,
		biliTitle: '[P2] 晴天 Hi-Res · 周杰伦精选',
		biliAuthor: '音乐UP',
		biliDuration: 270,
		boundAt: 1000,
	})

	// 3. 刷新歌单与曲目后，原有绑定完好无损
	store.setPlaylists('netease', [
		{
			id: 'pl1',
			platform: 'netease',
			name: '我喜欢的音乐（已更新）',
			trackCount: 2,
			isFavorite: true,
		},
	])
	store.setPlaylistTracks('netease', 'pl1', [
		{
			sourceKey,
			platform: 'netease',
			remoteId: '186016',
			title: '晴天',
			artist: '周杰伦',
			artists: ['周杰伦'],
			duration: 269,
		},
	])

	const retained = useExternalMusicStore.getState().getBinding(sourceKey)
	assert.equal(retained?.bvid, 'BV1xx411c7mD')
	assert.equal(retained?.pageIndex, 2)

	// 4. 修改目标歌曲
	store.setBinding(sourceKey, {
		sourceKey,
		bvid: 'BV1999999999',
		cid: null,
		biliTitle: '晴天 现场版',
		biliAuthor: 'LiveUP',
		biliDuration: 275,
		boundAt: 2000,
	})
	const modified = useExternalMusicStore.getState().getBinding(sourceKey)
	assert.equal(modified?.bvid, 'BV1999999999')

	// 5. 构建可播放 BilibiliTrack 时保留 externalSourceKey 与原曲标题
	const built = buildBilibiliTrackFromExternal(
		{
			sourceKey,
			platform: 'netease',
			remoteId: '186016',
			title: '晴天',
			artist: '周杰伦',
			artists: ['周杰伦'],
			duration: 269,
		},
		modified!,
	)
	assert.equal(built.title, '晴天')
	assert.equal(built.bilibiliMetadata.bvid, 'BV1999999999')
	assert.equal(built.bilibiliMetadata.externalSourceKey, sourceKey)

	// 6. 退出账号时仍保留绑定，解除绑定后才删除
	store.logoutPlatform('netease')
	assert.equal(useExternalMusicStore.getState().getBinding(sourceKey)?.bvid, 'BV1999999999')
	store.removeBinding(sourceKey)
	assert.equal(useExternalMusicStore.getState().getBinding(sourceKey), undefined)
})

test('markBindingInvalid 与重新绑定状态恢复正确，且独立存于 useExternalBindingsStore', () => {
	const key = 'qqmusic:0039MnYb0qxYhV'
	useExternalBindingsStore.getState().setBinding(key, {
		sourceKey: key,
		bvid: 'BV1deadbeef1',
		cid: 2026,
		biliTitle: '失效测试稿件',
		biliAuthor: '测试UP',
		biliDuration: 200,
		boundAt: 3000,
	})

	useExternalMusicStore.getState().markBindingInvalid(key, '稿件不可见 (-404)')
	const invalidBinding = useExternalBindingsStore.getState().getBinding(key)
	assert.equal(invalidBinding?.invalid, true)
	assert.equal(invalidBinding?.invalidReason, '稿件不可见 (-404)')

	const builtInvalid = buildBilibiliTrackFromExternal(
		{
			sourceKey: key,
			platform: 'qqmusic',
			remoteId: '0039MnYb0qxYhV',
			title: '晴天',
			artist: '周杰伦',
			artists: ['周杰伦'],
			duration: 269,
		},
		invalidBinding!,
	)
	assert.equal(builtInvalid.bilibiliMetadata.videoIsValid, false)

	// 重新绑定后自动清除失效状态
	useExternalBindingsStore.getState().setBinding(key, {
		sourceKey: key,
		bvid: 'BV1newvalid22',
		cid: 9999,
		biliTitle: '晴天 无损版',
		biliAuthor: '官方UP',
		biliDuration: 269,
		boundAt: 4000,
	})
	const restored = useExternalBindingsStore.getState().getBinding(key)
	assert.equal(restored?.invalid, false)
	assert.equal(restored?.invalidReason, undefined)

	useExternalBindingsStore.getState().removeBinding(key)
})

test('启用 SecureCredentialStorage 后登录态 Cookie 写入安全凭据库并在退出时清除', async () => {
	const vault = new Map<string, string>()
	const mockSecureStorage: SecureCredentialStorage = {
		getSecret: async (k) => vault.get(k) ?? null,
		setSecret: async (k, v) => {
			vault.set(k, v)
		},
		deleteSecret: async (k) => {
			vault.delete(k)
		},
	}

	setSecureCredentialStorage(mockSecureStorage)
	try {
		useAuthStore.getState().setCookie({
			SESSDATA: 'secret_sessdata_value',
			bili_jct: 'secret_csrf_value',
		})
		await new Promise((r) => setTimeout(r, 10))
		assert.ok(vault.get('bilibili_auth_cookie')?.includes('secret_sessdata_value'))

		useExternalMusicStore.getState().setAccount('netease', {
			platform: 'netease',
			uid: '9527',
			nickname: '测试用户',
			cookie: 'MUSIC_U=secret_netease_token',
			updatedAt: Date.now(),
		})
		await new Promise((r) => setTimeout(r, 10))
		assert.ok(vault.get('external_cookie_netease')?.includes('secret_netease_token'))

		useAuthStore.getState().logout()
		useExternalMusicStore.getState().logoutPlatform('netease')
		await new Promise((r) => setTimeout(r, 10))
		assert.equal(vault.has('bilibili_auth_cookie'), false)
		assert.equal(vault.has('external_cookie_netease'), false)
	} finally {
		setSecureCredentialStorage(null)
	}
})
