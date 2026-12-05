/*
 * 网易云音乐官方源。
 *
 * 取流先走官方接口；官方回「暂无可播放音源」（版权/下架）时，用同一个网易
 * songId 走一次落雪·网易兜底——不跨平台、不猜歌，避免「明明有这首歌却必失败」。
 * 这条兜底是源特有逻辑，必须留在适配器里，不能抽成公共流程。
 */
import { errorText } from '../errorText.js'

/** @typedef {import('../../types/models').Track} Track */
/** @typedef {import('./index.js').SourceAdapter} SourceAdapter */

/** @type {SourceAdapter} */
export default {
  id: 'netease',
  label: '网易云音乐',
  needsLogin: true,
  statusKey: 'netease',
  // 官方无源时会再走一次同 songId 的落雪 WY 兜底（星海冷启动约 6s）。
  timeoutMs: 15000,
  attemptLimit: 5,
  cacheAudio: true,
  canHandle: (track) => track?.source === 'netease',
  cacheId: (track) =>
    String(track?.mid || track?.id || track?.key || `${track?.title || ''}|${track?.artist || ''}`),
  resolve: async (track, quality, { api }) => {
    /** @type {import('../../types/electronApi').PlayUrlResult | null} */
    let res = null
    try {
      res = await api.neteasePlayUrl(track.mid, quality)
    } catch (err) {
      res = { ok: false, msg: errorText(err) }
    }
    if (res?.ok && res.url) return { url: res.url, quality: res.quality || quality }
    if (track.mid) {
      try {
        const lx = await api.lxPlayUrl(
          {
            source: 'lx',
            platform: 'wy',
            mid: track.mid,
            title: track.title,
            artist: track.artist,
            duration: track.duration,
            musicInfo: { platform: 'wy', mid: track.mid, songmid: track.mid },
          },
          quality === 'lossless' ? 'lossless' : 'standard',
        )
        if (lx?.ok && lx.url) return { url: lx.url, quality: lx.quality || quality }
      } catch {
        /* 兜底失败时保留官方错误信息 */
      }
    }
    throw new Error(res?.msg || '无法获取网易云播放地址，可能需要登录或歌曲无版权')
  },
  singleSearch: (ctx, api) => api.neteaseSearch(ctx.kw, ctx.pageSize, ctx.offset, ctx.sessionId),
  globalSearches: (ctx, api) => [
    {
      label: '网易云',
      bucket: 'netease',
      tag: 'netease',
      call: () => api.neteaseSearch(ctx.kw, ctx.pageSize, ctx.offset, ctx.sessionId),
    },
  ],
  // 网易没有逐字轴，yrc 由 useLyrics 借 QQ QRC 的行内节奏补，不在适配器里做。
  lyric: (track, api) => api?.neteaseLyric?.(track?.mid),
  candidateLyric: (cand, api) => (cand?.mid ? api?.neteaseLyric?.(cand.mid) : null),
  lyricSearch: (kw, api) => api.neteaseSearch?.(kw, 10),
}
