import React, { useState, useEffect, useRef, useMemo } from 'react'
import { createPortal } from 'react-dom'
import {
	X,
	FileAudio,
	CheckCircle2,
	AlertCircle,
	Loader2,
	FolderOpen,
	Sparkles,
	Layers,
	Search,
} from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import { desktopDir, downloadDir, join } from '@tauri-apps/api/path'
import {
	bilibiliApi,
	type Track,
	type BilibiliTrack,
	type BilibiliVideoPart,
} from '@bbplayer/shared-core'
import { pageListCache } from '../../audio/playTrackHelper'
import { lyricService } from '../../services/lyricService'

export interface ExportTrackModalProps {
	isOpen: boolean
	onClose: () => void
	track: Track | null
}

function formatPartDuration(seconds: number): string {
	if (!seconds || isNaN(seconds)) return '00:00'
	const mins = Math.floor(seconds / 60)
	const secs = Math.floor(seconds % 60)
	return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
}

function sanitizeFilename(name: string): string {
	return name.replace(/[\\/:*?"<>|]/g, '_')
}

function extractParentDir(filePath: string): string | undefined {
	if (!filePath) return undefined
	const lastSlash = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'))
	return lastSlash > 0 ? filePath.substring(0, lastSlash) : undefined
}

async function resolveDefaultExportPath(
	fileName: string,
	preferredDir?: string,
): Promise<string> {
	const savedDir = localStorage.getItem('bili_player_export_dir')?.trim()
	const targetDir = preferredDir?.trim() || savedDir
	if (targetDir) {
		try {
			return await join(targetDir, fileName)
		} catch {
			return `${targetDir}\\${fileName}`
		}
	}
	try {
		const baseDir = await desktopDir().catch(() => downloadDir())
		return baseDir ? await join(baseDir, fileName) : fileName
	} catch {
		return fileName
	}
}

export const ExportTrackModal: React.FC<ExportTrackModalProps> = ({
	isOpen,
	onClose,
	track,
}) => {
	const [cachedPath, setCachedPath] = useState<string | null>(null)
	const [isExporting, setIsExporting] = useState(false)
	const [exportSuccess, setExportSuccess] = useState(false)
	const [outputPath, setOutputPath] = useState('')
	const [error, setError] = useState<string | null>(null)
	const [resolvedSpec, setResolvedSpec] = useState<{
		label: string
		ext: 'flac' | 'm4a'
		color: string
	} | null>(null)

	const [parts, setParts] = useState<BilibiliVideoPart[]>([])
	const [loadingParts, setLoadingParts] = useState(false)
	const [selectedPart, setSelectedPart] = useState<BilibiliVideoPart | null>(null)
	const [partKeyword, setPartKeyword] = useState('')

	const outputPathRef = useRef(outputPath)
	outputPathRef.current = outputPath

	const isMultiPart = parts.length > 1
	const mainVideoTitle =
		track?.source === 'bilibili'
			? (track as BilibiliTrack).bilibiliMetadata.mainTrackTitle || track.title
			: track?.title || ''

	const effectiveTitle =
		isMultiPart && selectedPart
			? selectedPart.part?.trim() || `${mainVideoTitle} - P${selectedPart.page}`
			: track?.title || ''

	const effectiveCid =
		track?.source === 'bilibili'
			? selectedPart?.cid || (track as BilibiliTrack).bilibiliMetadata.cid || 0
			: 0

	const filteredParts = useMemo(() => {
		const kw = partKeyword.trim().toLowerCase()
		if (!kw) return parts
		return parts.filter(
			(p) =>
				p.part.toLowerCase().includes(kw) ||
				`p${p.page}`.includes(kw) ||
				String(p.page) === kw,
		)
	}, [parts, partKeyword])

	const handleBrowsePath = async () => {
		if (!track) return
		const ext = resolvedSpec?.ext || 'm4a'
		const defaultName = sanitizeFilename(
			`${effectiveTitle} - ${track.artist?.name || '未知歌手'}.${ext}`,
		)
		const defaultDirStr = extractParentDir(outputPath)

		try {
			const selected = await invoke<string | null>('pick_export_path', {
				defaultFilename: defaultName,
				defaultDir: defaultDirStr,
			})
			if (selected) {
				setOutputPath(selected)
				const newDir = extractParentDir(selected)
				if (newDir) {
					localStorage.setItem('bili_player_export_dir', newDir)
					window.dispatchEvent(
						new CustomEvent('bbplayer:export-dir-change', { detail: newDir }),
					)
				}
			}
		} catch (err) {
			console.error('Failed to pick export path:', err)
		}
	}

	const handleOpenFolder = async () => {
		if (!outputPath) return
		try {
			await invoke('open_folder_in_explorer', { folderPath: outputPath })
		} catch (e) {
			console.error('Failed to open folder:', e)
		}
	}

	const handleOpenBatchExport = () => {
		if (!track || track.source !== 'bilibili' || parts.length === 0) return
		const bili = track as BilibiliTrack
		const bvid = bili.bilibiliMetadata.bvid
		const allTracks: BilibiliTrack[] = parts.map((p) => {
			const partTitle = p.part?.trim() || `第${p.page}部分`
			return {
				...bili,
				id: Date.now() + p.page,
				uniqueKey: `bilibili_${bvid}_${p.page}`,
				title: partTitle,
				duration: p.duration || bili.duration,
				bilibiliMetadata: {
					...bili.bilibiliMetadata,
					cid: p.cid,
					isMultiPage: parts.length > 1,
					mainTrackTitle: mainVideoTitle,
					pageIndex: p.page,
					pagePart: partTitle,
					pages: parts,
				},
			}
		})
		window.dispatchEvent(
			new CustomEvent('bbplayer:open-batch-export', {
				detail: { title: mainVideoTitle, tracks: allTracks },
			}),
		)
		onClose()
	}

	// Effect 1: 解析或获取 B 站视频全部分 P 列表，并自动定位默认分 P
	useEffect(() => {
		setPartKeyword('')
		if (!isOpen || !track || track.source !== 'bilibili') {
			setParts([])
			setSelectedPart(null)
			setLoadingParts(false)
			return
		}

		const bili = track as BilibiliTrack
		const bvid = bili.bilibiliMetadata.bvid
		const pickDefaultPart = (list: BilibiliVideoPart[]): BilibiliVideoPart | null => {
			if (list.length === 0) return null
			if (bili.bilibiliMetadata.cid) {
				const byCid = list.find(
					(p) => Number(p.cid) === Number(bili.bilibiliMetadata.cid),
				)
				if (byCid) return byCid
			}
			if (bili.bilibiliMetadata.pageIndex) {
				const byPage = list.find(
					(p) => Number(p.page) === Number(bili.bilibiliMetadata.pageIndex),
				)
				if (byPage) return byPage
			}
			return list[0] ?? null
		}

		if (bili.bilibiliMetadata.pages && bili.bilibiliMetadata.pages.length > 0) {
			const list = bili.bilibiliMetadata.pages
			setParts(list)
			setSelectedPart(pickDefaultPart(list))
			setLoadingParts(false)
			return
		}

		const cachedList = pageListCache.get(bvid)
		if (cachedList && cachedList.length > 0) {
			const mapped: BilibiliVideoPart[] = cachedList.map((p: any) => ({
				cid: p.cid,
				page: p.page,
				part: p.part || `第${p.page}部分`,
				duration: p.duration,
			}))
			setParts(mapped)
			setSelectedPart(pickDefaultPart(mapped))
			setLoadingParts(false)
			return
		}

		let cancelled = false
		setLoadingParts(true)
		setParts([])
		setSelectedPart(null)

		Promise.resolve(bilibiliApi.getPageList({ bvid }))
			.then((res) => {
				if (cancelled) return
				if (res.isOk() && res.value.length > 0) {
					pageListCache.set(bvid, res.value)
					const mapped: BilibiliVideoPart[] = res.value.map((p) => ({
						cid: p.cid,
						page: p.page,
						part: p.part || `第${p.page}部分`,
						duration: p.duration,
					}))
					setParts(mapped)
					setSelectedPart(pickDefaultPart(mapped))
				}
			})
			.catch(() => {})
			.finally(() => {
				if (!cancelled) {
					setLoadingParts(false)
				}
			})

		return () => {
			cancelled = true
		}
	}, [isOpen, track])

	// Effect 2: 联动更新导出路径、当前分 P 音质规格与本地缓存命中状态
	useEffect(() => {
		if (!isOpen || !track) return

		let cancelled = false
		setExportSuccess(false)
		setError(null)
		setResolvedSpec(null)
		setCachedPath(null)

		const artistName = track.artist?.name || '未知歌手'
		const preferredDir = extractParentDir(outputPathRef.current)
		const fallbackFileName = sanitizeFilename(`${effectiveTitle} - ${artistName}.m4a`)

		resolveDefaultExportPath(fallbackFileName, preferredDir).then((fullPath) => {
			if (!cancelled) {
				setOutputPath(fullPath)
			}
		})

		if (track.source !== 'bilibili') {
			return () => {
				cancelled = true
			}
		}

		if (loadingParts && !effectiveCid) {
			return () => {
				cancelled = true
			}
		}

		const bili = track as BilibiliTrack
		const bvid = bili.bilibiliMetadata.bvid
		const cid = effectiveCid

		if (!cid) {
			return () => {
				cancelled = true
			}
		}

		Promise.resolve(
			bilibiliApi.getAudioStream({
				bvid,
				cid,
				audioQuality: 30280,
				enableDolby: true,
				enableHiRes: true,
			}),
		)
			.then((res) => {
				if (cancelled || !res.isOk()) return
				const q = res.value.quality
				const isFlac = q === 30251 || res.value.codecs?.toLowerCase().includes('flac')
				const isDolby = q === 30250 || res.value.codecs?.toLowerCase().includes('ec-3')
				let specInfo: {
					label: string
					ext: 'flac' | 'm4a'
					color: string
				} = {
					label: '标准 AAC 音质',
					ext: 'm4a',
					color: 'bg-sky-500/15 text-sky-400 border-sky-500/20',
				}
				if (isFlac) {
					specInfo = {
						label: '大会员 Hi-Res 无损音质 (FLAC)',
						ext: 'flac',
						color: 'bg-amber-500/20 text-amber-300 border-amber-500/30 font-semibold',
					}
				} else if (isDolby) {
					specInfo = {
						label: '大会员 杜比全景声 (Dolby Atmos)',
						ext: 'm4a',
						color: 'bg-purple-500/20 text-purple-300 border-purple-500/30 font-semibold',
					}
				} else if (q === 30280) {
					specInfo = {
						label: '高规格 320K (AAC)',
						ext: 'm4a',
						color: 'bg-[#00AEEC]/15 text-[#00AEEC] border-[#00AEEC]/30',
					}
				}
				setResolvedSpec(specInfo)

				if (q) {
					invoke<string | null>('get_cached_track_path', {
						bvid,
						cid,
						quality: q,
					})
						.then((path) => {
							if (!cancelled) {
								setCachedPath(path)
							}
						})
						.catch(() => {
							if (!cancelled) {
								setCachedPath(null)
							}
						})
				}

				const currentName = sanitizeFilename(
					`${effectiveTitle} - ${artistName}.${specInfo.ext}`,
				)
				resolveDefaultExportPath(currentName, preferredDir).then((fullPath) => {
					if (!cancelled) {
						setOutputPath(fullPath)
					}
				})
			})
			.catch(() => {})

		return () => {
			cancelled = true
		}
	}, [isOpen, track, effectiveCid, effectiveTitle, loadingParts])

	if (!isOpen || !track) return null

	const handleExport = async () => {
		if (!outputPath || !track) return
		setIsExporting(true)
		setError(null)

		try {
			let streamUrl: string | null = null
			let backupUrls: string[] = []
			let finalCachedPath = cachedPath
			let effectiveTrack: Track = track

			if (track.source === 'bilibili') {
				const bili = track as BilibiliTrack
				const bvid = bili.bilibiliMetadata.bvid
				let cid = effectiveCid

				// 如果仍未拿到 CID，动态拉取分 P 列表兜底获取
				if (!cid) {
					const pageListRes = await bilibiliApi.getPageList({ bvid })
					if (pageListRes.isOk() && pageListRes.value.length > 0) {
						const explicitPageIndex =
							selectedPart?.page || bili.bilibiliMetadata.pageIndex
						const matched = explicitPageIndex
							? pageListRes.value.find((p) => p.page === explicitPageIndex)
							: pageListRes.value[0]
						cid = matched?.cid || pageListRes.value[0]!.cid
					}
				}

				if (!cid) {
					throw new Error('未能获取该歌曲的音频流分 P 标识 (CID)')
				}

				if (selectedPart) {
					effectiveTrack = {
						...bili,
						title: effectiveTitle,
						bilibiliMetadata: {
							...bili.bilibiliMetadata,
							cid,
							isMultiPage: parts.length > 1,
							mainTrackTitle: mainVideoTitle,
							pageIndex: selectedPart.page,
							pagePart: selectedPart.part,
							pages: parts.length > 0 ? parts : bili.bilibiliMetadata.pages,
						},
					}
				}

				// 先以最高规格（Hi-Res / 杜比 / 320K AAC）拉取目标音质 ID
				const streamRes = await bilibiliApi.getAudioStream({
					bvid,
					cid,
					audioQuality: 30280,
					enableDolby: true,
					enableHiRes: true,
				})

				if (streamRes.isErr()) {
					throw new Error(`获取音频流失败: ${streamRes.error.message}`)
				}
				const targetQuality = streamRes.value.quality

				// 仅当本地存在同 quality 缓存时才复用，避免误将低码率缓存作为高规格/FLAC 导出
				try {
					finalCachedPath = await invoke<string | null>('get_cached_track_path', {
						bvid,
						cid,
						quality: targetQuality,
					})
				} catch {
					finalCachedPath = null
				}

				if (!finalCachedPath) {
					streamUrl = streamRes.value.url
					backupUrls = streamRes.value.backupUrls ?? []
				}
			}

			// 获取与所选分 P 匹配的歌词元数据用于内嵌
			let lyricsText: string | null = null
			try {
				const lrc = await lyricService.fetchLyricForTrack(effectiveTrack)
				if (lrc?.splContent) {
					lyricsText = lrc.splContent
				}
			} catch {}

			await invoke('export_track_audio', {
				params: {
					cached_file_path: finalCachedPath,
					stream_url: streamUrl,
					backup_urls: backupUrls,
					cache_save_path: null,
					output_path: outputPath,
					title: effectiveTitle,
					artist: track.artist?.name || '未知歌手',
					album: isMultiPart ? mainVideoTitle : 'Bili Player',
					cover_url: track.coverUrl,
					lyrics: lyricsText,
				},
			})

			setIsExporting(false)
			setExportSuccess(true)
		} catch (err: any) {
			setIsExporting(false)
			setError(err?.message || String(err))
		}
	}

	return createPortal(
		<div className="fixed inset-0 z-[1005] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm select-none">
			<div className="w-full max-w-md max-h-[90vh] flex flex-col rounded-2xl bg-background/95 border border-white/10 shadow-2xl overflow-hidden p-6 space-y-4">
				{/* Header */}
				<div className="flex items-center justify-between pb-3 border-b border-white/5 flex-shrink-0">
					<div className="flex items-center gap-2">
						<div className="w-6 h-6 rounded-lg bg-primary/20 flex items-center justify-center text-primary">
							<FileAudio className="w-3.5 h-3.5" />
						</div>
						<h3 className="text-sm font-bold text-foreground">
							导出高规格音频
						</h3>
					</div>
					<button
						onClick={onClose}
						className="p-1 rounded-md text-muted-foreground hover:text-foreground transition-colors"
					>
						<X className="w-4 h-4" />
					</button>
				</div>

				{exportSuccess ? (
					<div className="space-y-4 py-3">
						<div className="flex items-center gap-3 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs">
							<CheckCircle2 className="w-5 h-5 flex-shrink-0" />
							<div className="overflow-hidden space-y-0.5">
								<p className="font-semibold">音频导出成功！</p>
								<p className="text-[11px] text-emerald-300/80 truncate" title={outputPath}>
									已保存至: {outputPath}
								</p>
							</div>
						</div>
						<div className="flex justify-end gap-2 pt-2">
							<button
								onClick={handleOpenFolder}
								className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-foreground flex items-center gap-1.5 transition-colors"
							>
								<FolderOpen className="w-3.5 h-3.5 text-primary" />
								<span>打开所在文件夹</span>
							</button>
							<button
								onClick={onClose}
								className="px-4 py-2 rounded-xl text-xs font-semibold bg-primary text-white hover:bg-primary/90 transition-colors"
							>
								完成
							</button>
						</div>
					</div>
				) : (
					<div className="space-y-3.5 overflow-y-auto no-scrollbar pr-0.5">
						<div className="space-y-1">
							<p className="text-xs font-semibold text-foreground truncate" title={effectiveTitle}>
								{effectiveTitle}
							</p>
							<p className="text-[11px] text-muted-foreground truncate">
								{track.artist?.name || '未知歌手'}
								{isMultiPart && mainVideoTitle ? ` · ${mainVideoTitle}` : ''}
							</p>
						</div>

						{loadingParts && (
							<div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white/[0.03] border border-white/5 text-[11px] text-muted-foreground">
								<Loader2 className="w-3.5 h-3.5 animate-spin text-[#00AEEC]" />
								<span>正在获取视频分 P 列表...</span>
							</div>
						)}

						{isMultiPart && (
							<div className="rounded-xl bg-white/[0.03] border border-white/10 p-2.5 space-y-2">
								<div className="flex items-center justify-between text-[11px]">
									<span className="flex items-center gap-1.5 font-semibold text-[#00AEEC]">
										<Layers className="w-3.5 h-3.5" />
										<span>
											选择导出分 P (当前 P{selectedPart?.page ?? 1} / 共 {parts.length} 集)
										</span>
									</span>
									<button
										type="button"
										onClick={handleOpenBatchExport}
										disabled={isExporting}
										className="text-[11px] font-medium text-primary hover:text-primary/80 disabled:opacity-50 transition-colors"
									>
										多选批量下载
									</button>
								</div>

								{parts.length > 6 && (
									<div className="relative flex items-center">
										<Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 pointer-events-none" />
										<input
											type="text"
											value={partKeyword}
											onChange={(e) => setPartKeyword(e.target.value)}
											disabled={isExporting}
											placeholder="搜索分 P 标题或编号 (如 12 / P12)"
											className="w-full h-7 pl-8 pr-2.5 text-[11px] rounded-lg bg-black/30 border border-white/10 focus:border-[#00AEEC]/50 text-foreground outline-none transition-colors"
										/>
									</div>
								)}

								<div className="max-h-36 overflow-y-auto no-scrollbar space-y-1 pr-0.5">
									{filteredParts.length === 0 ? (
										<p className="py-4 text-center text-[11px] text-muted-foreground">
											未找到匹配的分 P
										</p>
									) : (
										filteredParts.map((p) => {
											const isSelected =
												selectedPart &&
												(Number(selectedPart.cid) === Number(p.cid) ||
													Number(selectedPart.page) === Number(p.page))
											return (
												<button
													key={p.cid || p.page}
													type="button"
													disabled={isExporting}
													onClick={() => setSelectedPart(p)}
													className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg border text-left text-[11px] transition-colors disabled:opacity-60 ${
														isSelected
															? 'bg-[#00AEEC]/15 border-[#00AEEC]/40 text-[#00AEEC]'
															: 'bg-white/[0.02] border-white/5 hover:bg-white/5 text-foreground'
													}`}
												>
													<div className="flex items-center gap-2 min-w-0 flex-1 mr-2">
														<span
															className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded flex-shrink-0 ${
																isSelected
																	? 'bg-[#00AEEC] text-white'
																	: 'bg-white/10 text-muted-foreground'
															}`}
														>
															P{p.page}
														</span>
														<span className="truncate" title={p.part}>
															{p.part}
														</span>
													</div>
													<span className="text-[10px] font-mono text-muted-foreground flex-shrink-0">
														{formatPartDuration(p.duration)}
													</span>
												</button>
											)
										})
									)}
								</div>
							</div>
						)}

						{/* Audio Quality Spec Badge */}
						{resolvedSpec && (
							<div className="flex items-center justify-between p-2.5 rounded-xl bg-white/[0.03] border border-white/5 text-xs">
								<span className="text-[11px] text-muted-foreground flex items-center gap-1">
									<Sparkles className="w-3.5 h-3.5 text-amber-400" />
									<span>当前导出音频规格</span>
								</span>
								<span className={`text-[10px] px-2 py-0.5 rounded-md border ${resolvedSpec.color}`}>
									{resolvedSpec.label}
								</span>
							</div>
						)}

						<div className="space-y-3">
							<div className="flex items-center justify-between">
								<label className="text-[11px] font-semibold text-foreground/80">
									导出目标路径
								</label>
								{cachedPath ? (
									<span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/15 text-emerald-400 border border-emerald-500/20">
										本地已就绪 (秒速导出)
									</span>
								) : (
									<span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-sky-500/15 text-sky-400 border border-sky-500/20">
										在线提取 (自动按账号最高规格拉取)
									</span>
								)}
							</div>
							<div className="relative flex items-center">
								<input
									type="text"
									value={outputPath}
									onClick={handleBrowsePath}
									onChange={(e) => setOutputPath(e.target.value)}
									className="w-full h-8 pl-3 pr-20 text-xs rounded-xl bg-white/5 border border-white/10 hover:border-white/20 text-foreground outline-none font-mono cursor-pointer transition-colors"
									placeholder="点击选择或输入保存路径"
								/>
								<button
									type="button"
									onClick={handleBrowsePath}
									className="absolute right-1 px-2.5 py-1 text-[11px] font-medium rounded-lg bg-white/10 hover:bg-white/20 text-foreground flex items-center gap-1 transition-colors"
									title="选择导出目录与文件名"
								>
									<FolderOpen className="w-3.5 h-3.5 text-primary" />
									<span>浏览</span>
								</button>
							</div>
							<p className="text-[10px] text-muted-foreground leading-relaxed">
								将自动按当前账号权限最高规格拉取并保存（Hi-Res 无损 FLAC / 杜比全景声 / 320K AAC），内嵌高清封面、歌词与元数据标签。
							</p>
						</div>

						{error && (
							<div className="flex items-center gap-2 p-2 rounded-xl bg-red-500/10 text-xs text-red-400">
								<AlertCircle className="w-4 h-4 flex-shrink-0" />
								<span>{error}</span>
							</div>
						)}

						<div className="flex justify-end gap-2 pt-2">
							<button
								onClick={onClose}
								className="px-4 py-2 rounded-xl text-xs text-muted-foreground hover:bg-white/5 transition-colors"
							>
								取消
							</button>
							<button
								onClick={handleExport}
								disabled={!outputPath || isExporting}
								className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-primary text-white hover:bg-primary/90 disabled:opacity-50 shadow-md transition-colors"
							>
								{isExporting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
								<span>{isExporting ? '正在导出...' : '立即导出'}</span>
							</button>
						</div>
					</div>
				)}
			</div>
		</div>,
		document.body,
	)
}
