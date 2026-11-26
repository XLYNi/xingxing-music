import ModalMask from './ModalMask.jsx'
import SegLiquid from '../ui/SegLiquid.jsx'

/* 五个轻量弹层从 App.jsx 搬出来：结构、类名、aria 原样不动，只是把依赖显式列成 props。
   播放设置弹层（PS 液滴形变）仍在 App 里，因为它和播放条的 ref / 几何测量绑在一起。 */

export function LoginDialog({
  loginRef, closeLogin, loginPlatform, qrimg, qrStatus, qrMsg, startLogin, platforms,
}) {
  return (
    <ModalMask onClose={closeLogin}>
      <div ref={loginRef} className="login-modal" tabIndex={-1} role="dialog" aria-modal="true" aria-label="扫码登录">
        <div className="modal-head">
          <h3>扫码登录 {platforms[loginPlatform].name}</h3>
          <button className="modal-close" onClick={closeLogin} aria-label="关闭登录窗口">×</button>
        </div>
        <div className="qr-area">
          {qrimg ? <img src={qrimg} alt="登录二维码" className="qr-img" /> : <div className="qr-placeholder">{qrStatus === 'loading' ? '获取中…' : '—'}</div>}
          {(qrStatus === 'expired' || qrStatus === 'error') && (
            <div className="qr-overlay">
              <span>{qrMsg}</span>
              <button onClick={() => startLogin(loginPlatform, loginPlatform === 'qq' ? 'qq' : undefined)}>重新获取</button>
            </div>
          )}
          {qrStatus === 'success' && <div className="qr-overlay success"><span>✓ 登录成功</span></div>}
        </div>
        <div className={`qr-hint ${qrStatus}`}>
          <span className="qr-status-dot" />
          {qrStatus === 'scanned' ? '已扫码，请在手机上确认' :
           qrStatus === 'success' ? '登录成功' :
           qrStatus === 'expired' || qrStatus === 'error' ? qrMsg :
           // 一行到底：弹层内宽 259，这句在"特大"字号下也放得下
           `${platforms[loginPlatform].scanApp} 扫码，手机上确认登录`}
        </div>
        <div className="login-switch">
          <span className="login-switch-label">切换平台</span>
          <SegLiquid
            value={loginPlatform}
            onChange={(p) => { if (p !== loginPlatform) startLogin(p) }}
            items={[['qq', platforms.qq.name], ['netease', platforms.netease.name], ['qishui', platforms.qishui.name]]}
          />
        </div>
      </div>
    </ModalMask>
  )
}

export function ShortcutsDialog({ shortcutsRef, onClose }) {
  return (
    <ModalMask onClose={onClose}>
      <div ref={shortcutsRef} className="login-modal shortcuts-modal" tabIndex={-1} role="dialog" aria-modal="true" aria-label="快捷键说明">
        <div className="modal-head">
          <h3>快捷键说明</h3>
          <button className="modal-close" onClick={onClose} aria-label="关闭快捷键说明">×</button>
        </div>
        <div className="shortcuts-list">
          {[
            ['空格', '播放 / 暂停'],
            ['←', '上一曲'],
            ['→', '下一曲'],
            ['↑', '音量 +5%（自动解除静音）'],
            ['↓', '音量 −5%'],
            ['M', '静音 / 取消静音'],
            ['Shift + ←/→', '快退 / 快进 5 秒'],
            ['1–9', '跳到 10%–90% 进度'],
            ['/', '聚焦搜索框'],
            ['Ctrl + F', '聚焦搜索框（同 /）'],
            ['Ctrl + ,', '打开设置'],
            ['?', '打开 / 关闭这份说明'],
            ['Esc', '关闭当前浮层（菜单 / 弹窗）'],
          ].map(([key, desc]) => (
            <div className="shortcut-row" key={key}>
              <kbd>{key}</kbd><span>{desc}</span>
            </div>
          ))}
        </div>
        <p className="shortcuts-foot">输入框聚焦时快捷键不生效；Esc 始终可关浮层。键盘媒体键与系统「正在播放」浮层同样支持播放控制。</p>
      </div>
    </ModalMask>
  )
}

export function LyricDialog({
  lyricDialogRef, onClose, lyricSearchKw, setLyricSearchKw, searchLyricCandidates,
  lyricSearching, loadLocalLyric, lyricMsg, lyricCandidates, applyLyricCandidate,
  sourceName, lyricOverride, resetLyricOverride,
}) {
  return (
    <ModalMask onClose={onClose}>
      <div ref={lyricDialogRef} className="login-modal lyric-modal" tabIndex={-1} role="dialog" aria-modal="true" aria-label="换歌词">
        <div className="modal-head">
          <h3>换歌词</h3>
          <button className="modal-close" onClick={onClose} aria-label="关闭换歌词">×</button>
        </div>
        <div className="lyric-search-row">
          <input className="pl-name-input" value={lyricSearchKw} onChange={(e) => setLyricSearchKw(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') searchLyricCandidates() }} placeholder="歌名 / 歌手" aria-label="搜索歌词" />
          <button className="soft-btn primary" onClick={searchLyricCandidates} disabled={lyricSearching}>{lyricSearching ? '搜索中…' : '搜索'}</button>
        </div>
        <button className="soft-btn lyric-local-btn" onClick={loadLocalLyric}>⇪ 加载本地 .lrc 文件</button>
        {lyricMsg && <p className="lyric-msg">{lyricMsg}</p>}
        {lyricCandidates.length > 0 && (
          <div className="lyric-cand-list">
            {lyricCandidates.map((c, i) => (
              <button key={(c.mid || c.key || i) + c.__source} className="lyric-cand" onClick={() => applyLyricCandidate(c)}>
                <span className="lyric-cand-title">{c.title}</span>
                <span className="lyric-cand-sub">{c.artist || '未知歌手'} · {sourceName[c.__source] || c.__source}</span>
              </button>
            ))}
          </div>
        )}
        {lyricOverride && <button className="soft-btn lyric-reset" onClick={resetLyricOverride}>↺ 恢复自动匹配歌词</button>}
      </div>
    </ModalMask>
  )
}

export function PlaylistDialog({
  playlistDialog, playlistDialogRef, onClose, playlistName, setPlaylistName, onSubmit,
}) {
  return (
    <ModalMask onClose={onClose}>
      <div ref={playlistDialogRef} className="login-modal pl-dialog" role="dialog" aria-modal="true"
        aria-label={playlistDialog.mode === 'create' ? '新建歌单' : '歌单改名'}>
        <div className="modal-head">
          <h3>{playlistDialog.mode === 'create' ? '新建歌单' : '歌单改名'}</h3>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="pl-dialog-body">
          {/* 歌单命名只有一个输入框，焦点直接落上去比落在关闭按钮更顺手 */}
          {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
          <input className="pl-name-input" autoFocus maxLength={40} placeholder="给歌单起个名字"
            value={playlistName} onChange={(e) => setPlaylistName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') onSubmit()
            }} />
          <div className="pl-dialog-actions">
            <button className="soft-btn" onClick={onClose}>取消</button>
            <button className="soft-btn primary" onClick={onSubmit}>确定</button>
          </div>
        </div>
      </div>
    </ModalMask>
  )
}

export function AddPlaylistDialog({
  addToPlaylistFor, addPlaylistRef, onClose, myPlaylists, addTracksToPlaylist,
  onCreatePlaylist,
}) {
  return (
    <ModalMask onClose={onClose}>
      <div ref={addPlaylistRef} className="login-modal pl-dialog" role="dialog" aria-modal="true" aria-label="加入歌单">
        <div className="modal-head">
          <h3>加入歌单</h3>
          <button className="modal-close" onClick={onClose}>×</button>
        </div>
        <div className="pl-dialog-body">
          {myPlaylists.length === 0
            ? <div className="pl-empty">还没有歌单，请先到「我的歌单」新建一个</div>
            : <div className="pl-pick-list">{myPlaylists.map((p) => (
                <button key={p.id} className="pl-pick" onClick={() => {
                  addTracksToPlaylist(p.id, addToPlaylistFor)
                  onClose()
                }}>
                  <span>{p.name}</span><span className="pl-pick-count">{p.tracks.length} 首</span>
                </button>
              ))}</div>}
          <div className="pl-dialog-actions">
            <button className="soft-btn" onClick={onClose}>取消</button>
            <button className="soft-btn primary" onClick={onCreatePlaylist}>＋ 新建歌单</button>
          </div>
        </div>
      </div>
    </ModalMask>
  )
}
