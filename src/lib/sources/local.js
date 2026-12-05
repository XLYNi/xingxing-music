/*
 * 本地文件源。
 *
 * 走自定义协议流式读取，不联网。整条路径 encodeURIComponent，文件名含
 * %/#/?/空格 等字符才不会被误当 URL 转义；主进程 local-audio 协议解码后还原
 * 原始路径。仅接受盘符绝对路径（UNC 会被协议层拒绝，避免把网络共享当本地文件）。
 */
/** @typedef {import('../../types/models').Track} Track */
/** @typedef {import('./index.js').SourceAdapter} SourceAdapter */

/** @type {SourceAdapter} */
export default {
  id: 'local',
  label: '本地音乐',
  // 本地文件读不到时重试没有意义，留一次即时重来应对偶发占用。
  attemptLimit: 2,
  canHandle: (track) => track?.source === 'local' || (!track?.source && Boolean(track?.path)),
  cacheId: (track) => String(track?.path || ''),
  resolve: async (track) => {
    if (track.path) return { url: 'local-audio:///' + encodeURIComponent(String(track.path)) }
    throw new Error('缺少文件路径')
  },
}
