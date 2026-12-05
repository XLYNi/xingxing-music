/*
 * 落雪聚合源。
 *
 * 一个逻辑源、四个平台（tx / wy / kw / kg）：单源搜索按选定平台查，全源搜索
 * 拆成四路各自上屏，避免落雪·网易那一路把酷我/酷狗拖住。
 * 取流只接受完整音频——即使主进程漏标 preview，这里也不把试听段交给播放器。
 */
/** @typedef {import('../../types/models').Track} Track */
/** @typedef {import('./index.js').SourceAdapter} SourceAdapter */

const PLATFORMS = ['tx', 'wy', 'kw', 'kg']

/** @type {SourceAdapter} */
export default {
  id: 'lx',
  label: '落雪聚合',
  timeoutMs: 15000,
  attemptLimit: 5,
  cacheAudio: true,
  canHandle: (track) => track?.source === 'lx',
  // 同一 mid 在不同平台可能指向不同歌曲，平台必须进缓存键。
  cacheId: (track) =>
    `${track?.platform || ''}|${String(
      track?.mid || track?.id || track?.key || `${track?.title || ''}|${track?.artist || ''}`,
    )}`,
  resolve: async (track, quality, { api }) => {
    const res = await api.lxPlayUrl(track, quality)
    if (!res?.ok || res.preview || !res.url) {
      throw new Error(res?.msg || '落雪聚合只接受完整音频，已跳过试听片段')
    }
    return { url: res.url, quality: res.quality || quality }
  },
  singleSearch: (ctx, api) =>
    api.lxSearch(ctx.kw, ctx.platform || '', ctx.pageSize, false, ctx.page, ctx.sessionId),
  globalSearches: (ctx, api) =>
    PLATFORMS.map((platform) => ({
      label: `落雪·${platform.toUpperCase()}`,
      bucket: platform,
      tag: 'lx',
      bucketOf: (item) => String(item.platform || platform),
      call: () => api.lxSearch(ctx.kw, platform, ctx.pageSize, false, ctx.page, ctx.sessionId),
    })),
  // 落雪曲目带 platform + musicInfo，交给主进程按平台取词（含酷我/酷狗兜底）。
  lyric: (track, api) =>
    api?.lxLyric?.({
      platform: track?.platform,
      mid: track?.mid,
      title: track?.title,
      artist: track?.artist,
      musicInfo: track?.musicInfo,
    }),
  candidateLyric: (cand, api) =>
    api?.lxLyric?.({
      platform: cand?.platform,
      mid: cand?.mid,
      title: cand?.title,
      artist: cand?.artist,
      musicInfo: cand?.musicInfo,
    }),
  lyricSearch: (kw, api) => api.lxSearch?.(kw, '', 10),
}
