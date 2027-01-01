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
	useExternalMusicStore,
} from '../stores/useExternalMusicStore'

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
