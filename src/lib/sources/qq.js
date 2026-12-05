/*
 * QQ 音乐官方源。
 *
 * 取流只认官方 playUrl；搜索按页（page 从 1 开始）；歌词按 mid。
 * 档位回退、缓存、超时都在 resolveUrl 外层，这里只做一次网络取流。
 */
/** @typedef {import('../../types/models').Track} Track */
/** @typedef {import('./index.js').SourceAdapter} SourceAdapter */

/** @type {SourceAdapter} */
export default {
  id: 'qq',
  label: 'QQ 音乐',
  needsLogin: true,
  statusKey: 'qq',
  isDefaultSearch: true,
  timeoutMs: 10000,
  attemptLimit: 5,
  cacheAudio: true,
  canHandle: (track) => track?.source === 'qq',
  cacheId: (track) =>
    String(track?.mid || track?.id || track?.key || `${track?.title || ''}|${track?.artist || ''}`),
  resolve: async (track, quality, { api }) => {
    const res = await api.qqPlayUrl(track.mid, quality)
    if (!res?.ok || !res.url) {
      throw new Error(res?.msg || '无法获取播放地址，可能需要登录或该歌曲无版权')
    }
    return { url: res.url, quality: res.quality || quality }
  },
  singleSearch: (ctx, api) => api.qqSearch(ctx.kw, ctx.page, ctx.pageSize, ctx.sessionId),
  globalSearches: (ctx, api) => [
    {
      label: 'QQ 音乐',
      bucket: 'qq',
      tag: 'qq',
      call: () => api.qqSearch(ctx.kw, ctx.page, ctx.pageSize, ctx.sessionId),
    },
  ],
  // 没有 mid 就没有可取的歌词；保持和旧链路一样返回 null，由调用方清空歌词。
  lyric: (track, api) => (track?.mid ? api?.qqLyric?.(track.mid) : null),
  candidateLyric: (cand, api) => (cand?.mid ? api?.qqLyric?.(cand.mid) : null),
  lyricSearch: (kw, api) => api.qqSearch?.(kw, 1, 10),
}
