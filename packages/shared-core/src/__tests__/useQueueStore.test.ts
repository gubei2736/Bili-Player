import test from 'node:test'
import assert from 'node:assert/strict'
import { MemoryStateStorage, setDefaultStateStorage } from '../stores/storage'
import { useQueueStore } from '../stores/useQueueStore'
import type { Track } from '../types/media'

setDefaultStateStorage(new MemoryStateStorage())

function makeTrack(idx: number): Track {
	return {
		id: idx,
		uniqueKey: `bilibili_BV1TEST0000${idx}_0`,
		title: `Track ${idx}`,
		artist: {
			id: idx,
			name: `Artist ${idx}`,
			source: 'bilibili',
			createdAt: new Date(0),
			updatedAt: new Date(0),
		},
		coverUrl: 'https://i0.hdslb.com/bfs/archive/test.jpg',
		duration: 180 + idx,
		source: 'bilibili',
		createdAt: new Date(0),
		updatedAt: new Date(0),
		bilibiliMetadata: {
			bvid: `BV1TEST0000${idx}`,
			cid: 100 + idx,
			isMultiPage: false,
			videoIsValid: true,
		},
	}
}

test('useQueueStore 队列管理、索引维护与多播放模式切歌状态机', () => {
	const store = useQueueStore.getState()
	store.clearQueue()

	const tracks = [makeTrack(1), makeTrack(2), makeTrack(3)]
	store.setQueue(tracks, 1)
	assert.equal(useQueueStore.getState().currentIndex, 1)
	assert.equal(useQueueStore.getState().currentTrack?.uniqueKey, tracks[1]!.uniqueKey)

	// 插入下一首
	const extra = makeTrack(4)
	useQueueStore.getState().addTrack(extra, true)
	assert.equal(useQueueStore.getState().queue.length, 4)
	assert.equal(useQueueStore.getState().queue[2]?.uniqueKey, extra.uniqueKey)

	// 删除当前歌曲前的条目时，currentIndex 应左移 1
	useQueueStore.getState().removeTrack(0)
	assert.equal(useQueueStore.getState().currentIndex, 0)
	assert.equal(useQueueStore.getState().currentTrack?.uniqueKey, tracks[1]!.uniqueKey)

	// 顺序播放末尾停止
	useQueueStore.getState().setPlayMode('sequential')
	useQueueStore.getState().setCurrentIndex(2)
	assert.equal(useQueueStore.getState().next(false), null)
	// 手动强制下一曲应循环到队首
	assert.equal(useQueueStore.getState().next(true)?.uniqueKey, tracks[1]!.uniqueKey)

	// 单曲循环：自然播完返回当前首；主动切歌返回下一首
	useQueueStore.getState().setPlayMode('repeat_one')
	useQueueStore.getState().setCurrentIndex(0)
	assert.equal(useQueueStore.getState().next(false)?.uniqueKey, tracks[1]!.uniqueKey)
	assert.equal(useQueueStore.getState().next(true)?.uniqueKey, extra.uniqueKey)

	// 随机播放：洗牌序列包含全部曲目索引
	useQueueStore.getState().setPlayMode('shuffle')
	const shuffled = useQueueStore.getState().shuffledIndices
	assert.equal(shuffled.length, 3)
	assert.deepEqual([...shuffled].sort((a, b) => a - b), [0, 1, 2])
})
