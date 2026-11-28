import test from 'node:test'
import assert from 'node:assert/strict'
import {
	extractDashTrackUrls,
	getBilibiliCdnPriority,
	selectPreferredBilibiliStreamUrls,
} from '../api/bilibili/cdn'

test('BV1RR8i6TEAP 场景：优先选择 upos 官方镜像节点并绕开第三方 PCDN', () => {
	const pcdnUrl = 'https://xy113x207x104x18xy.edge.mountaintoys.cn:8082/v1/resource/test.m4s'
	const standardCdnUrl = 'https://cn-zjjh-ct-04-05.bilivideo.com/upgcxcode/test.m4s'
	const uposUrl = 'https://upos-sz-mirrorbd.bilivideo.com/upgcxcode/test.m4s'

	const result = selectPreferredBilibiliStreamUrls(pcdnUrl, [
		standardCdnUrl,
		uposUrl,
	])

	assert.equal(result.url, uposUrl)
	assert.deepEqual(result.backupUrls, [standardCdnUrl, pcdnUrl])
})

test('CDN 优先级排序：mcdn 节点排在标准 bilivideo 之后、第三方非官方域名之前', () => {
	const pcdn = 'https://edge.mountaintoys.cn:8082/a.m4s'
	const mcdn = 'https://xy123.mcdn.bilivideo.cn:4483/v1/resource/a.m4s'
	const standard = 'https://cn-zjjh-ct-04-05.bilivideo.com/a.m4s'
	const upos = 'https://upos-sz-mirrorcos.bilivideo.com/a.m4s'

	assert.equal(getBilibiliCdnPriority(upos), 0)
	assert.equal(getBilibiliCdnPriority(standard), 1)
	assert.equal(getBilibiliCdnPriority(mcdn), 2)
	assert.equal(getBilibiliCdnPriority(pcdn), 3)

	const result = selectPreferredBilibiliStreamUrls(pcdn, [mcdn, standard])
	assert.equal(result.url, standard)
	assert.deepEqual(result.backupUrls, [mcdn, pcdn])
})

test('extractDashTrackUrls 兼容下划线字段并完成去重与过滤空值', () => {
	const track = {
		base_url: 'https://edge.szbdyd.com/test.m4s',
		backup_url: [
			'https://upos-sz-mirrorcos.bilivideo.com/test.m4s',
			'https://upos-sz-mirrorcos.bilivideo.com/test.m4s',
			'',
		],
		backupUrl: ['https://cn-sh-fx-01.bilivideo.com/test.m4s'],
	}

	const result = extractDashTrackUrls(track)
	assert.equal(result.url, 'https://upos-sz-mirrorcos.bilivideo.com/test.m4s')
	assert.deepEqual(result.backupUrls, [
		'https://cn-sh-fx-01.bilivideo.com/test.m4s',
		'https://edge.szbdyd.com/test.m4s',
	])
})
