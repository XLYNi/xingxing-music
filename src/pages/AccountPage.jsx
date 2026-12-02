// 账号页（原 renderContent 末尾的兜底分支）
import { useState } from 'react'
import { ContentHead } from '../components/EntryCard.jsx'
import { useLibrary, useUI } from '../ui/AppContexts.jsx'
import { ElectronAPI } from '../lib/trackUtils.js'
import { toOnlineTrack } from '../lib/trackParse.js'

const SYNC_PLATFORMS = [
  { id: 'qq', label: 'QQ 音乐', method: 'qqFavorite', args: [500, 0] },
  { id: 'netease', label: '网易云音乐', method: 'neteaseFavorite', args: [500] },
  { id: 'qishui', label: '汽水音乐', method: 'qishuiLiked', args: [] },
]

export default function AccountPage() {
  const { AccountCard, statuses, startLogin, doLogout, setToast } = useUI()
  const { importPlaylist } = useLibrary()
  const [syncing, setSyncing] = useState('')
  // 退出失败（含平台返回 ok:false）必须给可见反馈，不能点了没反应。
  const logout = async (platform) => {
    const res = await doLogout(platform)
    if (res?.ok === false) setToast({ text: res.msg || '退出登录失败，请重试' })
  }
  const syncFavorite = async (platform) => {
    if (syncing) return
    const api = ElectronAPI()
    const fn = api?.[platform.method]
    if (typeof fn !== 'function') {
      setToast({ text: '当前版本不支持同步该平台歌单' })
      return
    }
    setSyncing(platform.id)
    try {
      const res = await fn(...platform.args)
      if (!res?.ok) {
        setToast({ text: res?.msg || (res?.needLogin ? '请先登录该平台' : '同步失败，请稍后重试') })
        return
      }
      const tracks = (Array.isArray(res.list) ? res.list : [])
        .map((track) => toOnlineTrack(track, platform.id))
        .filter(Boolean)
      if (!tracks.length) {
        setToast({ text: `${platform.label}「我喜欢」里没有可同步的歌曲` })
        return
      }
      importPlaylist({
        version: 1,
        name: `${platform.label} · 我喜欢`,
        cover: tracks[0]?.image || '',
        tracks,
      })
    } catch (e) {
      setToast({ text: '同步失败：' + (e?.message || e) })
    } finally {
      setSyncing('')
    }
  }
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
