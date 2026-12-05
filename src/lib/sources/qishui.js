/*
 * 汽水音乐官方源。
 *
 * 产品策略：当前接受上游 30/60 秒试听文件，不跨源补整首；VIP 后上游返回完整
 * 文件时同一条链路自然播放整首。`preview` 表示 url 本身是试听段，不能再按整首
 * 位置跳（会被 clamp 到文件末尾直接 ended），必须原样传给播放链路。
 */
/** @typedef {import('../../types/models').Track} Track */
/** @typedef {import('./index.js').SourceAdapter} SourceAdapter */

/** @type {SourceAdapter} */
export default {
  id: 'qishui',
  label: '汽水音乐',
  needsLogin: true,
  statusKey: 'qishui',
  timeoutMs: 10000,
  // 汽水车机 CDN 的坏边缘节点比例更高，多给两次重试。
  attemptLimit: 7,
  cacheAudio: true,
  canHandle: (track) => track?.source === 'qishui',
  cacheId: (track) =>
    String(track?.mid || track?.id || track?.key || `${track?.title || ''}|${track?.artist || ''}`),
  resolve: async (track, quality, { api }) => {
    // 汽水只区分 high / standard 两档，其余档位一律按 standard 取。
    const res = await api.qishuiPlayUrl(track, quality === 'high' ? 'high' : 'standard')
    if (!res?.ok || !res.url) throw new Error(res?.msg || '无法获取汽水播放地址')
    return {
      url: res.url,
      quality: res.quality || quality,
      clipStartMs: res.clipStartMs || 0,
      preview: Boolean(res.preview),
    }
  },
  singleSearch: (ctx, api) => api.qishuiSearch(ctx.kw, ctx.pageSize, ctx.offset, ctx.sessionId),
  globalSearches: (ctx, api) => [
    {
      label: '汽水',
      bucket: 'qishui',
      tag: 'qishui',
      call: () => api.qishuiSearch(ctx.kw, ctx.pageSize, ctx.offset, ctx.sessionId),
    },
  ],
  lyric: (track, api) => api?.qishuiLyric?.({ mid: track?.mid }),
}
