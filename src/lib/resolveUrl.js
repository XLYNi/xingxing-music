/* 统一播放地址解析：所有音源共用一条链路。拆分第 8 步，纯搬运。 */
import { ElectronAPI } from './trackUtils.js'

export async function resolveUrl(track) {
    const api = ElectronAPI()
    if (track.source === 'qq') {
      const res = await api.qqPlayUrl(track.mid)
      if (!res?.ok) throw new Error(res?.msg || '无法获取播放地址，可能需要登录或该歌曲无版权')
      return { url: res.url }
    }
    if (track.source === 'lx') {
      const res = await api.lxPlayUrl(track)
      if (!res?.ok) throw new Error(res?.msg || '无法获取播放地址')
      return { url: res.url }
    }
    if (track.source === 'qishui') {
      const res = await api.qishuiPlayUrl(track)
      if (!res?.ok) throw new Error(res?.msg || '无法获取汽水播放地址')
      // P0-08：透传试听片段起点，播放时定位到副歌而非前奏
      return { url: res.url, clipStartMs: res.clipStartMs || 0 }
    }
    if (track.source === 'netease') {
      const res = await api.neteasePlayUrl(track.mid)
      if (!res?.ok) throw new Error(res?.msg || '无法获取网易云播放地址，可能需要登录或歌曲无版权')
      return { url: res.url }
    }
    // P0-07 / P2-06 / P1-03：本地文件走自定义协议流式读取。
    // F-01：整条路径 encodeURIComponent，文件名含 %/#/?/空格 等字符才不会被误当 URL 转义；
    // 主进程 local-audio 协议解码后还原原始路径（含 UNC \\server\share）。
    if (track.path) return { url: 'local-audio:///' + encodeURIComponent(String(track.path)) }
    throw new Error('缺少文件路径')
  }
