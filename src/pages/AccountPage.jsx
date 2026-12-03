// 账号页（原 renderContent 末尾的兜底分支）
import { useState } from 'react'
import { ContentHead } from '../components/EntryCard.jsx'
import AccountCard from '../components/AccountCard.jsx'
import { useLibrary, useAppActions, useAccount } from '../ui/AppContexts.jsx'
import { ElectronAPI } from '../lib/trackUtils.js'
import { toOnlineTrack } from '../lib/trackParse.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {(limit?: number, start?: number) => Promise<import('../types/models').FeedResult>} FavoritePageFn */

const SYNC_PLATFORMS = [
  { id: 'qq', label: 'QQ 音乐', method: 'qqFavorite', page: true },
  { id: 'netease', label: '网易云音乐', method: 'neteaseFavorite' },
  { id: 'qishui', label: '汽水音乐', method: 'qishuiLiked' },
]
// 单个平台一次最多同步的曲目：与网易云主进程的 20000 上限保持一致。
const MAX_SYNC_TRACKS = 20000
const SYNC_PAGE_SIZE = 500

export default function AccountPage() {
  const { statuses, startLogin, doLogout } = useAccount()
  const { setToast } = useAppActions()
  const { importPlaylist } = useLibrary()
  const [syncing, setSyncing] = useState('')
  // 退出失败（含平台返回 ok:false）必须给可见反馈，不能点了没反应。
  /** @param {string} platform */
  const logout = async (platform) => {
    try {
      const res = await doLogout(platform)
      if (res?.ok === false) setToast({ text: res.msg || '退出登录失败，请重试' })
    } catch (e) {
      setToast({ text: '退出登录失败：' + (e instanceof Error ? e.message : String(e)) })
    }
  }
  // QQ 收藏支持 start/limit：逐页取到 total 或 20000 首上限，避免固定 500 条静默截断。
  /** @param {FavoritePageFn} fn */
  const fetchQqFavorite = async (fn) => {
    /** @type {Track[]} */
    const all = []
    const seen = new Set()
    let total = 0
    let start = 0
    while (all.length < MAX_SYNC_TRACKS) {
      const res = await fn(SYNC_PAGE_SIZE, start)
      if (!res?.ok) return res || { ok: false }
      total = Number(res.total) || total
      const page = Array.isArray(res.list) ? res.list : []
      for (const track of page) {
        const id = String(track?.mid || track?.id || '')
        if (id && seen.has(id)) continue
        if (id) seen.add(id)
        all.push(track)
      }
      if (page.length < SYNC_PAGE_SIZE) break
      if (total && all.length >= total) break
      start += SYNC_PAGE_SIZE
    }
    return { ok: true, list: all.slice(0, MAX_SYNC_TRACKS), total: total || all.length }
  }
  /** @param {typeof SYNC_PLATFORMS[number]} platform */
  const syncFavorite = async (platform) => {
    if (syncing) return
    const api = ElectronAPI()
    if (!api) {
      setToast({ text: '当前版本不支持同步该平台歌单' })
      return
    }
    setSyncing(platform.id)
    try {
      const res =
        platform.id === 'qq'
          ? await fetchQqFavorite(api.qqFavorite)
          : platform.id === 'netease'
            ? await api.neteaseFavorite(MAX_SYNC_TRACKS)
            : await api.qishuiLiked()
      if (!res?.ok) {
        setToast({ text: res?.msg || (res?.needLogin ? '请先登录该平台' : '同步失败，请稍后重试') })
        return
      }
      const tracks = (Array.isArray(res.list) ? res.list : [])
        .map((/** @type {Track} */ track) => toOnlineTrack(track, platform.id))
        .filter(Boolean)
      if (!tracks.length) {
        setToast({ text: `${platform.label}「我喜欢」里没有可同步的歌曲` })
        return
      }
      const total = Math.max(Number(res.total) || 0, tracks.length)
      if (total > tracks.length) {
        setToast({
          text: `已同步 ${tracks.length}/${total} 首；单次上限 ${MAX_SYNC_TRACKS} 首，其余可稍后分批同步`,
          duration: 6000,
        })
      } else {
        setToast({ text: `已同步 ${tracks.length} 首到新歌单` })
      }
      importPlaylist({
        version: 1,
        name: `${platform.label} · 我喜欢`,
        cover: tracks[0]?.image || '',
        tracks,
      })
    } catch (e) {
      setToast({ text: '同步失败：' + (e instanceof Error ? e.message : String(e)) })
    } finally {
      setSyncing('')
    }
  }
  /** @param {'qq' | 'netease' | 'qishui'} platform */
  const card = (platform) => (
    <AccountCard
      key={platform}
      platform={platform}
      status={statuses?.[platform] || {}}
      onLogin={startLogin}
      onLogout={logout}
    />
  )
  return (
    <>
      <ContentHead title="账号" sub="各音源平台的登录状态" />
      <div className="account-list">
        {card('qq')}
        {card('netease')}
        {card('qishui')}
      </div>
      <div className="note-box">落雪聚合音源无需登录即可使用。</div>
      <section className="account-sync">
        <div className="account-sync-title">平台歌单同步</div>
        <div className="account-sync-desc">
          把平台「我喜欢的音乐」复制成一份本地歌单，不会修改或删除平台数据；重复同步会生成新歌单。
        </div>
        <div className="account-sync-actions">
          {SYNC_PLATFORMS.map((platform) => (
            <button
              key={platform.id}
              type="button"
              className="soft-btn"
              disabled={!!syncing}
              onClick={() => syncFavorite(platform)}
            >
              {syncing === platform.id ? '同步中…' : `同步${platform.label}`}
            </button>
          ))}
        </div>
      </section>
    </>
  )
}
