import test from 'node:test'
import assert from 'node:assert/strict'
import {
	cleanString,
	gaussian,
	lcsScore,
	parseDurationString,
	selectBestMatchVideo,
} from '../api/matcher/matching'
import type { BilibiliSearchVideo } from '../types/bilibili'
import type { GenericTrack } from '../types/playlist'

test('matching 工具函数正确清洗字符串并计算时长与高斯得分', () => {
	assert.equal(cleanString('《Lemon》 (Live版) - 米津玄師!'), 'lemonlive版米津玄師')
	assert.equal(parseDurationString('04:15'), 255)
	assert.equal(parseDurationString('1:02:03'), 3723)
	assert.equal(parseDurationString('invalid'), 0)

	assert.equal(gaussian(0, 15), 1)
	assert.ok(gaussian(15, 15) < 0.7 && gaussian(15, 15) > 0.5)
	assert.equal(lcsScore('lemon', 'lemon'), 1)
	assert.equal(lcsScore('', 'lemon'), 0)
})

test('selectBestMatchVideo 过滤黑名单与无关视频并选中最佳匹配', () => {
	const target: GenericTrack = {
		title: '打上花火',
		artists: ['DAOKO', '米津玄师'],
		album: '打上花火',
		duration: 289_000,
		coverUrl: '',
	}

	const candidates: BilibiliSearchVideo[] = [
		{
			type: 'video',
			aid: 1,
			bvid: 'BV1000000001',
			title: '打上花火（黑名单鬼畜分区视频）',
			pic: '',
			author: 'DAOKO',
			duration: '04:49',
			senddate: 0,
			mid: 1,
			typeid: 26, // 黑名单分区
		},
		{
			type: 'video',
			aid: 2,
			bvid: 'BV1000000002',
			title: '今天做了一道红烧肉真好吃',
			pic: '',
			author: '美食UP',
			duration: '04:49', // 时长刚好接近但标题完全无关
			senddate: 0,
			mid: 2,
			typeid: 193,
		},
		{
			type: 'video',
			aid: 3,
			bvid: 'BV1000000003',
			title: '【超清】打上花火 - DAOKO / 米津玄师 完整版',
			pic: '',
			author: '音乐搬运',
			duration: '04:50',
			senddate: 0,
			mid: 3,
			typeid: 193,
		},
	]

	const best = selectBestMatchVideo(candidates, target)
	assert.equal(best?.bvid, 'BV1000000003')

	// 全是无关或超时长候选时必须返回 null
	const unmatched = selectBestMatchVideo([candidates[0]!, candidates[1]!], target)
	assert.equal(unmatched, null)
})
