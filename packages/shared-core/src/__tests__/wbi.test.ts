import test from 'node:test'
import assert from 'node:assert/strict'
import { encWbi, getMixinKey } from '../api/bilibili/wbi'
import { formatCoverUrl, formatDuration, stripHtmlTags } from '../utils/format'

test('WBI 签名生成 32 位合法字符重排密钥及编码参数', () => {
	const imgKey = '7cd084941338484aae1ad9425b84077c'
	const subKey = '4932caff0ff746eab6f01bf08b70ac45'
	const mixinKey = getMixinKey(imgKey + subKey)
	assert.equal(mixinKey.length, 32)
	assert.equal(mixinKey, 'ea1db124af3c7062474693fa704f4ff8')

	const params = { foo: '114', bar: "514!'()*", baz: '中文测试' }
	const signed = encWbi(params, imgKey, subKey)
	assert.match(signed, /&w_rid=[0-9a-f]{32}$/)
	assert.ok(!signed.includes("'"))
	assert.ok(!signed.includes('!'))
	assert.ok(signed.includes('wts='))
})

test('公共格式化工具正确解码 HTML 实体并规范化时长与封面链接', () => {
	assert.equal(
		stripHtmlTags('<em class="keyword">Rock</em> &amp; Roll &#39;Live&#39;'),
		"Rock & Roll 'Live'",
	)
	assert.equal(stripHtmlTags(null), '')

	assert.equal(formatDuration(0), '00:00')
	assert.equal(formatDuration(125), '02:05')
	assert.equal(formatDuration(3665), '1:01:05')
	assert.equal(formatDuration('03:20'), '03:20')

	assert.equal(
		formatCoverUrl('//i0.hdslb.com/bfs/archive/abc.jpg'),
		'https://i0.hdslb.com/bfs/archive/abc.jpg',
	)
	assert.equal(
		formatCoverUrl('http://i1.hdslb.com/bfs/archive/def.jpg'),
		'https://i1.hdslb.com/bfs/archive/def.jpg',
	)
})
