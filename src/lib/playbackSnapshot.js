/* 续播快照：把"播放现场"压成可序列化的精简对象，并给出脏检查指纹。
   拆分第 5 步：从 App.jsx 的 persistPlayback 里抽出的纯函数。 */

// N16-01：恢复现场后 audio 还没设 src / 元数据未就绪时，audio.currentTime 恒为 0，
// 若直接用它写盘会把刚从磁盘读回的断点清零（重启一次就丢）。此时改用内存里的
// restoreSeek，只有 audio 真正加载后才信它的 currentTime。
export function savedTime(audio, restoreSeek) {
  const ready = !!(audio && audio.src && audio.readyState >= 1)
  return ready ? audio.currentTime : restoreSeek
}

export function buildSnapshot({ playlist, currentIndex, currentTime, volume, muted, playMode, playbackRate, lyricOffset, ctx, bag }) {
  return {
    playlist,
    currentIndex,
    currentTime,
    volume, muted, playMode, playbackRate, lyricOffset,
    playContext: {
      list: ctx?.list || [], ctxId: ctx?.ctxId || '', id: ctx?.id || '',
      random: !!ctx?.random, bagKey: ctx?.bagKey || '',
    },
    shuffleBag: { key: bag.key, order: bag.order, pos: bag.pos },
  }
}

// 脏检查：除播放进度（按 10 秒粒度归一）外内容没变就不写盘。
// 原先这里是 JSON.stringify({ ...s, currentTime: 归一 }) —— 等于每 15 秒把整份快照
// （队列 100 首 + 上下文列表 100 首，实测现场 684KB）序列化一遍，只为了比一个字符串。
// 改成分段轻量指纹：曲目只取 id/mid/url 拼起来做 FNV-1a，100 首量级是几十微秒，
// 比 stringify 快两个数量级；队列"同长度但中间变了"也能判出来。
const trackKey = (t) => String(t?.id ?? t?.mid ?? t?.url ?? '')
const fnv1a = (str) => {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}
const hashList = (list) => fnv1a((list || []).map(trackKey).join('|'))

export const snapshotFingerprint = (s) => {
  const pl = s.playlist || []
  const cl = s.playContext?.list || []
  const bag = s.shuffleBag || {}
  return [
    Math.round((Number(s.currentTime) || 0) / 10),
    s.currentIndex,
    pl.length, hashList(pl),
    cl.length, hashList(cl),
    s.playContext?.ctxId || '', s.playContext?.id || '',
    s.playContext?.random ? 1 : 0, s.playContext?.bagKey || '',
    s.volume, s.muted ? 1 : 0, s.playMode, s.playbackRate, s.lyricOffset,
    bag.key || '', bag.pos, fnv1a((bag.order || []).join(',')),
  ].join('~')
}
