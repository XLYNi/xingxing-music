/* 弹层内只有一个命名输入框：打开即聚焦是刻意行为，不是页面级自动抢焦点。 */
/* eslint-disable jsx-a11y/no-autofocus */
import ModalMask from './ModalMask.jsx'
import SegLiquid from '../ui/SegLiquid.jsx'
import { DEFAULT_SHORTCUTS, SHORTCUT_ITEMS, shortcutLabel } from '../lib/shortcutKeys.js'

/* 轻量弹层集合：结构、类名与 aria 保持统一，依赖显式列为 props。
   播放设置弹层与播放条的 ref、几何测量绑定，单独实现。 */

/** @typedef {import('../types/models').Playlist} Playlist */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').LyricCandidate} LyricCandidate */
/** @typedef {import('../types/models').LiveProject} LiveProject */
/** @typedef {{ stage?: string, projects?: LiveProject[] | null, msg?: string, unsupported?: number }} LiveDialogState */
/** @typedef {{ current: HTMLDivElement | null }} DivRef */
/** @typedef {{
 *   title: import('react').ReactNode,
 *   onClose: () => void,
 *   closeLabel?: string,
 *   back?: import('react').ReactNode,
 *   closeDisabled?: boolean,
 * }} ModalHeadProps */
/** @typedef {{
 *   loginRef: DivRef,
 *   closeLogin: () => void,
 *   loginPlatform: string,
 *   qrimg: string | null,
 *   qrStatus: string,
 *   qrMsg: string,
 *   startLogin: (platform: string, force?: string) => void,
 *   platforms: Record<string, { name: string, scanApp: string }> | undefined,
 * }} LoginDialogProps */
/** @typedef {{ shortcutsRef: DivRef, onClose: () => void, shortcuts: Record<string, string> | undefined }} ShortcutsDialogProps */
/** @typedef {{
 *   lyricDialogRef: DivRef,
 *   onClose: () => void,
 *   lyricSearchKw: string,
 *   setLyricSearchKw: (value: string) => void,
 *   searchLyricCandidates: () => void,
 *   lyricSearching: boolean,
 *   loadLocalLyric: () => void,
 *   lyricMsg: string,
 *   lyricCandidates: LyricCandidate[],
 *   applyLyricCandidate: (candidate: LyricCandidate) => void,
 *   sourceName?: Record<string, string>,
 *   lyricOverride: object | null,
 *   resetLyricOverride: () => void,
 * }} LyricDialogProps */
/** @typedef {{
 *   playlistDialog: { mode: string },
 *   playlistDialogRef: DivRef,
 *   onClose: () => void,
 *   playlistName: string,
 *   setPlaylistName: (value: string) => void,
 *   onSubmit: () => void,
 * }} PlaylistDialogProps */
/** @typedef {{
 *   addToPlaylistFor: Track[],
 *   addPlaylistRef: DivRef,
 *   onClose: () => void,
 *   myPlaylists: Playlist[],
 *   addTracksToPlaylist: (id: string, tracks: Track[]) => void,
 *   onCreatePlaylist: () => void,
 * }} AddPlaylistDialogProps */
/** @typedef {{
 *   liveDialogRef: DivRef,
 *   liveDialog: LiveDialogState,
 *   liveBusy: boolean,
 *   onClose: () => void,
 *   onPickLocal: () => void,
 *   onScanWe: (scan: boolean) => void,
 *   onPickFolder: () => void,
 *   onApply: (project: LiveProject) => void,
 *   currentLive: LiveProject | null,
 * }} LiveWallDialogProps */

/* 六个弹层头逐字重复，标题层级、关闭键位置和 aria 各写一遍。收成一个组件后，标题行/返回键/关闭键只维护一处；返回键只在需要时传。 */
/** @param {ModalHeadProps} props */
function ModalHead({ title, onClose, closeLabel = '关闭', back = null, closeDisabled = false }) {
  return (
    <div className="modal-head">
      <div className="modal-title-row">
        {back}
        <h3>{title}</h3>
      </div>
      <button
        type="button"
        className="modal-close"
        onClick={onClose}
        disabled={closeDisabled}
        aria-label={closeLabel}
      >
        ×
      </button>
    </div>
  )
}

/** @param {LoginDialogProps} props */
export function LoginDialog({
  loginRef,
  closeLogin,
  loginPlatform,
  qrimg,
  qrStatus,
  qrMsg,
  startLogin,
  platforms,
}) {
  // 登录平台表来自运行时配置，配置缺项时不能直接 [loginPlatform].name 崩掉整个弹层
  const pf = platforms?.[loginPlatform] || { name: '音乐平台', scanApp: 'App' }
  return (
    <ModalMask onClose={closeLogin}>
      <div
        ref={loginRef}
        className="login-modal"
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="扫码登录"
      >
        <ModalHead title={`扫码登录 ${pf.name}`} onClose={closeLogin} closeLabel="关闭登录窗口" />
        <div className="qr-area">
          {qrimg ? (
            <img src={qrimg} alt="登录二维码" className="qr-img" />
          ) : (
            <div className="qr-placeholder">{qrStatus === 'loading' ? '获取中…' : '—'}</div>
          )}
          {(qrStatus === 'expired' || qrStatus === 'error') && (
            <div className="qr-overlay">
              <span>{qrMsg}</span>
              <button
                type="button"
                onClick={() => startLogin(loginPlatform, loginPlatform === 'qq' ? 'qq' : undefined)}
              >
                重新获取
              </button>
            </div>
          )}
          {qrStatus === 'success' && (
            <div className="qr-overlay success">
              <span>✓ 登录成功</span>
            </div>
          )}
        </div>
        <div className={`qr-hint ${qrStatus}`} role="status" aria-live="polite" aria-atomic="true">
          <span className="qr-status-dot" aria-hidden="true" />
          {qrStatus === 'scanned'
            ? '已扫码，请在手机上确认'
            : qrStatus === 'success'
              ? '登录成功'
              : qrStatus === 'expired' || qrStatus === 'error'
                ? qrMsg
                : // 一行到底：弹层内宽 259，这句在"特大"字号下也放得下
                  `${pf.scanApp} 扫码，手机上确认登录`}
        </div>
        <div className="login-switch">
          <span className="login-switch-label">切换平台</span>
          <SegLiquid
            value={loginPlatform}
            onChange={(p) => {
              if (p !== loginPlatform) startLogin(p)
            }}
            items={[
              ['qq', platforms?.qq?.name || 'QQ 音乐'],
              ['netease', platforms?.netease?.name || '网易云音乐'],
              ['qishui', platforms?.qishui?.name || '汽水音乐'],
            ]}
          />
        </div>
      </div>
    </ModalMask>
  )
}

/** @param {ShortcutsDialogProps} props */
export function ShortcutsDialog({ shortcutsRef, onClose, shortcuts }) {
  /** @type {Record<string, string>} */
  const keys = { ...DEFAULT_SHORTCUTS, ...(shortcuts || {}) }
  const rows = SHORTCUT_ITEMS.map((item) => [shortcutLabel(keys[item.id]), item.label])
  rows.push(['1–9', '跳到 10%–90% 进度'])
  rows.push(['Esc', '关闭当前浮层（菜单 / 弹窗）'])
  return (
    <ModalMask onClose={onClose}>
      <div
        ref={shortcutsRef}
        className="login-modal shortcuts-modal"
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="快捷键说明"
      >
        <ModalHead title="快捷键说明" onClose={onClose} closeLabel="关闭快捷键说明" />
        <div className="shortcuts-list">
          {rows.map(([key, desc]) => (
            <div className="shortcut-row" key={`${key}-${desc}`}>
              <kbd>{key}</kbd>
              <span>{desc}</span>
            </div>
          ))}
        </div>
        <p className="shortcuts-foot">
          输入框聚焦时快捷键不生效；Esc 始终可关浮层。键位可在设置 →
          系统中修改。键盘媒体键与系统「正在播放」浮层同样支持播放控制。
        </p>
      </div>
    </ModalMask>
  )
}

/** @param {LyricDialogProps} props */
export function LyricDialog({
  lyricDialogRef,
  onClose,
  lyricSearchKw,
  setLyricSearchKw,
  searchLyricCandidates,
  lyricSearching,
  loadLocalLyric,
  lyricMsg,
  lyricCandidates,
  applyLyricCandidate,
  sourceName = {},
  lyricOverride,
  resetLyricOverride,
}) {
  return (
    <ModalMask onClose={onClose}>
      <div
        ref={lyricDialogRef}
        className="login-modal lyric-modal"
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="换歌词"
      >
        <ModalHead title="换歌词" onClose={onClose} closeLabel="关闭换歌词" />
        <div className="lyric-search-row">
          <input
            className="pl-name-input"
            value={lyricSearchKw}
            onChange={(e) => setLyricSearchKw(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent?.isComposing) searchLyricCandidates()
            }}
            placeholder="歌名 / 歌手"
            aria-label="搜索歌词"
          />
          <button
            type="button"
            className="soft-btn primary"
            onClick={searchLyricCandidates}
            disabled={lyricSearching}
          >
            {lyricSearching ? '搜索中…' : '搜索'}
          </button>
        </div>
        <button type="button" className="soft-btn lyric-local-btn" onClick={loadLocalLyric}>
          ⇪ 加载本地 .lrc 文件
        </button>
        {lyricMsg && <p className="lyric-msg">{lyricMsg}</p>}
        {lyricCandidates.length > 0 && (
          <div className="lyric-cand-list">
            {lyricCandidates.map((c, i) => (
              <button
                type="button"
                key={(c.mid || c.key || i) + (c.__source || '')}
                className="lyric-cand"
                onClick={() => applyLyricCandidate(c)}
              >
                <span className="lyric-cand-title">{c.title}</span>
                <span className="lyric-cand-sub">
                  {c.artist || '未知歌手'} · {sourceName[c.__source || ''] || c.__source}
                </span>
              </button>
            ))}
          </div>
        )}
        {lyricOverride && (
          <button type="button" className="soft-btn lyric-reset" onClick={resetLyricOverride}>
            ↺ 恢复自动匹配歌词
          </button>
        )}
      </div>
    </ModalMask>
  )
}

/** @param {PlaylistDialogProps} props */
export function PlaylistDialog({
  playlistDialog,
  playlistDialogRef,
  onClose,
  playlistName,
  setPlaylistName,
  onSubmit,
}) {
  return (
    <ModalMask onClose={onClose}>
      <div
        ref={playlistDialogRef}
        className="login-modal pl-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={playlistDialog.mode === 'create' ? '新建歌单' : '歌单改名'}
      >
        <ModalHead title={playlistDialog.mode === 'create' ? '新建歌单' : '歌单改名'} onClose={onClose} />
        <div className="pl-dialog-body">
          {/* 歌单命名只有一个输入框，焦点直接落上去比落在关闭按钮更顺手 */}
          <input
            className="pl-name-input"
            autoFocus
            data-autofocus
            maxLength={40}
            placeholder="给歌单起个名字"
            aria-label="歌单名称"
            value={playlistName}
            onChange={(e) => setPlaylistName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent?.isComposing) onSubmit()
            }}
          />
          <div className="pl-dialog-actions">
            <button type="button" className="soft-btn" onClick={onClose}>
              取消
            </button>
            <button type="button" className="soft-btn primary" onClick={onSubmit}>
              确定
            </button>
          </div>
        </div>
      </div>
    </ModalMask>
  )
}

/** @param {AddPlaylistDialogProps} props */
export function AddPlaylistDialog({
  addToPlaylistFor,
  addPlaylistRef,
  onClose,
  myPlaylists,
  addTracksToPlaylist,
  onCreatePlaylist,
}) {
  return (
    <ModalMask onClose={onClose}>
      <div
        ref={addPlaylistRef}
        className="login-modal pl-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="加入歌单"
      >
        <ModalHead title="加入歌单" onClose={onClose} />
        <div className="pl-dialog-body">
          {myPlaylists.length === 0 ? (
            <div className="pl-empty">还没有歌单，请先新建一个</div>
          ) : (
            <div className="pl-pick-list">
              {myPlaylists.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  className="pl-pick"
                  onClick={() => {
                    addTracksToPlaylist(p.id, addToPlaylistFor)
                    onClose()
                  }}
                >
                  <span>{p.name}</span>
                  <span className="pl-pick-count">{p.tracks.length} 首</span>
                </button>
              ))}
            </div>
          )}
          <div className="pl-dialog-actions">
            <button type="button" className="soft-btn" onClick={onClose}>
              取消
            </button>
            <button type="button" className="soft-btn primary" onClick={onCreatePlaylist}>
              ＋ 新建歌单
            </button>
          </div>
        </div>
      </div>
    </ModalMask>
  )
}

/* 动态壁纸入口：本地视频/实况图，以及 Wallpaper Engine 工程列表。WE 的 Scene 没有独立运行时，只能显示原因并引导录制；Video/Web 才给“应用”。 */
/** @param {LiveWallDialogProps} props */
export function LiveWallDialog({
  liveDialogRef,
  liveDialog,
  liveBusy,
  onClose,
  onPickLocal,
  onScanWe,
  onPickFolder,
  onApply,
  currentLive,
}) {
  const isWe = liveDialog?.stage === 'we'
  const projects = Array.isArray(liveDialog?.projects) ? liveDialog.projects : []
  const typeLabel = /** @type {Record<string, string>} */ ({ video: '视频', web: 'Web', scene: 'Scene' })
  return (
    <ModalMask onClose={liveBusy ? undefined : onClose}>
      <div
        ref={liveDialogRef}
        className="login-modal live-wall-modal"
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="动态壁纸"
      >
        <ModalHead
          title={isWe ? 'Wallpaper Engine' : '动态壁纸'}
          onClose={onClose}
          closeLabel="关闭动态壁纸"
          closeDisabled={liveBusy}
          back={
            isWe ? (
              <button
                type="button"
                className="modal-back"
                onClick={() => onScanWe(false)}
                disabled={liveBusy}
                aria-label="返回动态壁纸"
              >
                ←
              </button>
            ) : null
          }
        />

        {!isWe ? (
          <div className="live-wall-menu">
            {currentLive?.title && (
              <div className="live-wall-current">
                <span className="live-wall-current-label">当前</span>
                <span className="live-wall-current-title">{currentLive.title}</span>
              </div>
            )}
            <button type="button" className="live-wall-choice" onClick={onPickLocal} disabled={liveBusy}>
              <span className="live-wall-choice-icon" aria-hidden="true">
                ▶
              </span>
              <span className="live-wall-choice-text">
                <strong>本地视频 / 实况图</strong>
                <em>视频、Live Photo（照片 + 视频）或 .livp 包</em>
              </span>
            </button>
            <button
              type="button"
              className="live-wall-choice"
              onClick={() => onScanWe(true)}
              disabled={liveBusy}
            >
              <span className="live-wall-choice-icon" aria-hidden="true">
                ◫
              </span>
              <span className="live-wall-choice-text">
                <strong>Wallpaper Engine 工程</strong>
                <em>读取 Steam 工坊与 WE 工程目录</em>
              </span>
            </button>
            {liveDialog?.msg && (
              <p className="live-wall-msg" role="status" aria-live="polite">
                {liveDialog.msg}
              </p>
            )}
          </div>
        ) : (
          <div className="live-wall-we">
            <div className="live-wall-we-actions">
              <button type="button" className="soft-btn" onClick={() => onScanWe(true)} disabled={liveBusy}>
                重新扫描
              </button>
              <button type="button" className="soft-btn" onClick={onPickFolder} disabled={liveBusy}>
                选择工程文件夹
              </button>
            </div>
            {liveBusy && projects.length === 0 ? (
              <div className="live-wall-empty">正在扫描 Wallpaper Engine…</div>
            ) : projects.length === 0 ? (
              <div className="live-wall-empty">
                <strong>没有可直接应用的工程</strong>
                <span>{liveDialog?.msg || '本机没找到 Wallpaper Engine；也可以手动选择工程文件夹。'}</span>
                {!!liveDialog?.unsupported && (
                  <span>另有 {liveDialog.unsupported} 个 Scene / Application 工程不能直接内嵌。</span>
                )}
              </div>
            ) : (
              <>
                <div className="live-wall-list">
                  {projects.map((p) => (
                    <div className="live-wall-row" key={p.id || p.entryUrl}>
                      <div className="live-wall-thumb">
                        {p.previewUrl ? (
                          <img src={p.previewUrl} alt="" loading="lazy" draggable="false" />
                        ) : (
                          <span aria-hidden="true">{typeLabel[p.type || 'unknown'] || '壁纸'}</span>
                        )}
                      </div>
                      <div className="live-wall-row-main">
                        <div className="live-wall-row-title">{p.title}</div>
                        <div className="live-wall-row-sub">
                          <span className={'live-wall-chip is-' + (p.type || 'unknown')}>
                            {typeLabel[p.type || 'unknown'] || p.type}
                          </span>
                          <span>
                            {p.supported
                              ? p.type === 'web'
                                ? '受限页面，不联网'
                                : '循环播放'
                              : '不可直接内嵌'}
                          </span>
                        </div>
                        {!p.supported && <div className="live-wall-row-reason">{p.reason}</div>}
                      </div>
                      <button
                        type="button"
                        className="soft-btn primary live-wall-apply"
                        onClick={() => onApply(p)}
                        disabled={!p.supported || liveBusy}
                      >
                        {p.supported ? '应用' : '不支持'}
                      </button>
                    </div>
                  ))}
                </div>
                {liveDialog?.msg && (
                  <p className="live-wall-msg" role="status" aria-live="polite">
                    {liveDialog.msg}
                  </p>
                )}
                {!!liveDialog?.unsupported && (
                  <p className="live-wall-foot">
                    还有 {liveDialog.unsupported} 个 Scene / Application 工程被跳过。
                  </p>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </ModalMask>
  )
}
