/*
 * 音源适配器表：渲染层的唯一音源注册处。
 *
 * 每个源一个文件，声明「怎么取流 / 怎么搜 / 怎么取词 / 怎么算缓存键」。
 * resolveUrl 只保留缓存、档位回退、超时与在途合并；useSearch / useLyrics
 * 只按 id 取适配器，不再写 `source === 'x'` 分支。新增音源=加一个文件 + 在这里注册一行。
 */
import qq from './qq.js'
import netease from './netease.js'
import qishui from './qishui.js'
import lx from './lx.js'
import local from './local.js'

/** @typedef {import('../../types/models').Track} Track */
/** @typedef {import('../../types/models').SearchTrack} SearchTrack */
/** @typedef {import('../../types/models').FeedResult} FeedResult */
/** @typedef {import('../../types/electronApi').ElectronFlatApi} ElectronApi */
/** @typedef {import('../../types/electronApi').LyricResult} LyricResult */
/** @typedef {import('../../types/models').LyricCandidate} LyricCandidate */

/**
 * @typedef {Object} ResolvedUrl
 * @property {string} url
 * @property {string} [quality]
 * @property {number} [clipStartMs]
 * @property {boolean} [preview]
 * @property {boolean} [cached]
 */

/**
 * 一次搜索的上下文。`page` 从 1 开始，`offset` 是按页换算好的条数偏移：
 * QQ 官方接口按页取，网易/汽水按 offset 取，适配器各取所需。
 * @typedef {Object} SearchContext
 * @property {string} kw
 * @property {number} page
 * @property {number} pageSize
 * @property {number} offset
 * @property {string} sessionId
 * @property {string} [platform]
 */

/**
 * 全源搜索里的一路请求。落雪会一次展开成四个平台，所以这里是数组而不是单条。
 * @typedef {Object} GlobalSearchPlan
 * @property {string} label 失败时提示用的名字（如「落雪·TX」）
 * @property {string} bucket 合并分桶的键
 * @property {string} tag 写进结果条目的 `__source`
 * @property {() => Promise<FeedResult>} call
 * @property {(item: SearchTrack) => string} [bucketOf] 分桶键随条目变化的源（落雪按 platform）用它
 */

/**
 * @typedef {Object} SourceAdapter
 * @property {string} id
 * @property {string} label 展示名
 * @property {(track: Track | null | undefined) => boolean} canHandle
 * @property {number} [timeoutMs] 取流超时，缺省 10000
 * @property {number} [attemptLimit] 起播最多尝试几次，缺省 5
 * @property {boolean} [cacheAudio] 取流结果可落磁盘音频缓存
 * @property {boolean} [needsLogin] 全源搜索要求已确认登录
 * @property {string} [statusKey] 登录态在 statuses 里的键
 * @property {boolean} [isDefaultSearch] 未知 src 时的兜底搜索源
 * @property {(track: Track) => string} [cacheId] 缓存键里的曲目标识部分
 * @property {(track: Track, quality: string, ctx: { api: ElectronApi, attempt: number }) => Promise<ResolvedUrl>} [resolve]
 * @property {(ctx: SearchContext, api: ElectronApi) => Promise<FeedResult>} [singleSearch]
 * @property {(ctx: SearchContext, api: ElectronApi) => GlobalSearchPlan[]} [globalSearches]
 * @property {(track: Track, api: ElectronApi) => Promise<LyricResult> | null} [lyric]
 * @property {(cand: LyricCandidate, api: ElectronApi) => Promise<LyricResult> | null} [candidateLyric]
 * @property {(kw: string, api: ElectronApi) => Promise<FeedResult> | undefined} [lyricSearch]
 */

/** @type {SourceAdapter[]} */
const SOURCES = [qq, netease, qishui, lx, local]
const BY_ID = new Map(SOURCES.map((source) => [source.id, source]))

/** 严格按 id 取；未知 id 返回 undefined，调用方自己决定要不要兜底。 */
/** @param {string | undefined | null} id @returns {SourceAdapter | undefined} */
export function getSource(id) {
  return BY_ID.get(String(id || ''))
}

/** 按曲目判断归属，认不出来的一律当本地（与取流的兜底语义一致）。 */
/** @param {Track | null | undefined} track @returns {SourceAdapter} */
export function sourceOf(track) {
  return SOURCES.find((source) => source.canHandle(track)) || /** @type {SourceAdapter} */ (local)
}

/** 全源探测顺序：QQ / 网易 / 汽水 / 落雪 / 本地。 */
/** @returns {SourceAdapter[]} */
export function listSources() {
  return SOURCES
}

/** 未知 src 时回落到默认搜索源（历史上是 QQ）。 */
/** @returns {SourceAdapter | undefined} */
export function defaultSearchSource() {
  return SOURCES.find((source) => source.isDefaultSearch)
}

/** 可落音频缓存的源集合：只由适配器的 cacheAudio 声明决定。 */
export const AUDIO_CACHE_SOURCES = new Set(
  SOURCES.filter((source) => source.cacheAudio).map((source) => source.id),
)
