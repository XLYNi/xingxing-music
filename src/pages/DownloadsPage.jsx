// 由 scripts/extract-pages.cjs 从 App.jsx 原样搬运（纯镜像，逻辑零改动）
// 页面依赖通过单个 props 对象注入，函数体内 destructure 还原成同名变量
import { useEffect, useMemo } from 'react'
import { ContentHead, Empty } from '../components/EntryCard.jsx'
import { ElectronAPI } from '../lib/trackUtils.js'
import Icon from '../ui/Icon.jsx'
import PlayAllButtons from '../components/PlayAllButtons.jsx'
import { toLocalTrack } from '../lib/trackParse.js'
export default function DownloadsPage(p) {
  const { contextListsRef, downloads, playAll, playFromList, refreshDownloads, selectNav, setToast, setView, shuffleAll } = p
      const dlTracks = useMemo(() => downloads.map((f) => toLocalTrack({ path: f.path, name: f.name })), [downloads])
      useEffect(() => { contextListsRef.current.downloads = dlTracks }, [dlTracks, contextListsRef])
      return (
        <>
          <ContentHead title="下载管理" sub={`${downloads.length} 个已下载文件 · 保存在应用数据目录`}>
            <button className="soft-btn" onClick={() => ElectronAPI()?.openDownloadsDir?.()}>⊞ 打开下载目录</button>
            <button className="soft-btn" onClick={refreshDownloads}>↻ 刷新</button>
            <PlayAllButtons tracks={dlTracks} onPlayAll={playAll} onShuffleAll={shuffleAll} />
          </ContentHead>
          {downloads.length === 0
            ? <Empty icon="⇣" text="还没有下载" hint="在在线歌曲右键菜单点「下载到本地」"
                action={<button className="soft-btn primary" onClick={() => selectNav('lx')}>⌕ 去搜索歌曲</button>} />
            : <div className="track-list">{downloads.map((f, i) => (
                <div className="track-row download-row" key={f.path} onClick={() => playFromList(dlTracks, i, { replaceQueue: true })}
                  role="button" tabIndex={0} aria-label={`播放 ${f.name}`}
                  onKeyDown={(e) => {
                    /* 行里还有两个真按钮：键盘事件会冒泡上来，只处理行自己收的键，
                       否则在"删除"上按 Enter 会同时播放 + 删除。 */
                    if (e.target !== e.currentTarget) return
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); playFromList(dlTracks, i, { replaceQueue: true }) }
                  }}
                  onDoubleClick={() => { playFromList(dlTracks, i, { replaceQueue: true }); setView('stage') }}>
                  <span className="row-index">{String(i + 1).padStart(2, '0')}</span>
                  <span className="row-cover row-cover-ph"><Icon name="download" size={18} /></span>
                  <span className="row-meta">
                    <span className="row-title">{f.name}</span>
                    <span className="row-artist">{Number.isFinite(f.size) ? (f.size / 1024 / 1024).toFixed(1) + ' MB · ' : ''}{new Date(f.mtime).toLocaleDateString()}</span>
                  </span>
                  <button className="row-remove" title="在文件夹中显示" aria-label="在文件夹中显示" onClick={(e) => { e.stopPropagation(); ElectronAPI()?.revealInFolder?.(f.path) }}>⊞</button>
                  <button className="row-remove" title="删除文件" aria-label="删除文件" onClick={async (e) => {
                    e.stopPropagation()
                    const r = await ElectronAPI()?.deleteDownload?.(f.path)
                    if (r?.ok) { setToast({ text: '已删除下载文件' }); refreshDownloads() }
                    else setToast({ text: '删除失败' })
                  }}>×</button>
                </div>
              ))}</div>}
        </>
      )
}
