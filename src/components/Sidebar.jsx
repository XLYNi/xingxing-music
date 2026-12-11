import { useEffect } from 'react'
import Icon from '../ui/Icon.jsx'
import Glass from '../ui/Glass.jsx'
import NavLiquid from '../ui/NavLiquid.jsx'
import HeaderSearch from './HeaderSearch.jsx'

/* 侧栏：导航分组、拖拽落点、搜索框与登录状态。
   App 只传入状态与动作，平台登录点的重复逻辑收敛在组件内部。 */
export const NAV_GROUPS = [
  {
    label: '我的音乐',
    items: [
      ['library', 'music', '本地曲库'],
      ['playlist', 'heart', '我的喜欢'],
      ['queue', 'list', '播放队列'],
      ['history', 'clock', '最近播放'],
      ['downloads', 'download', '下载管理'],
    ],
  },
  {
    label: '在线音源',
    items: [
      ['lx', 'snow', '落雪聚合'],
      ['qq', 'music', 'QQ 音乐'],
      ['netease', 'cloud', '网易云'],
      ['qishui', 'disc', '汽水音乐'],
    ],
  },
  {
    label: '',
    items: [
      ['account', 'user', '账号'],
      ['settings', 'gear', '设置'],
    ],
  },
]

const LOGIN_DOT_KEYS = new Set(['qq', 'netease', 'qishui'])

/**
 * @typedef {import('../types/models').Track} Track
 * @typedef {import('../types/models').Playlist} Playlist
 * @typedef {import('../types/settings').ToastMessage} ToastMessage
 */

/**
 * @typedef {Object} SidebarProps
 * @property {boolean} [navLift]
 * @property {string} keyword
 * @property {(value: string) => void} setKeyword
 * @property {() => void} handleGlobalSearch
 * @property {() => void} clearGlobalSearch
 * @property {boolean} [searching]
 * @property {import('react').RefObject<HTMLInputElement | null>} [searchInputRef]
 * @property {string} nav
 * @property {string} view
 * @property {(key: string) => void} selectNav
 * @property {{ current: Track | null }} dragTrackRef
 * @property {() => number} [dropOnQueue]
 * @property {import('react').Dispatch<import('react').SetStateAction<ToastMessage | null>>} setToast
 * @property {{ current: number | null }} dragIndexRef
 * @property {Playlist[]} myPlaylists
 * @property {(tracks: Track[]) => void} setAddToPlaylistFor
 * @property {Record<string, { loggedIn?: boolean, unknown?: boolean }>} [statuses]
 * @property {ToastMessage | null} [toast]
 * @property {string} [playErr]
 * @property {() => void} [retryPlay]
 * @property {string} [downloadErr]
 * @property {() => void} [retryDownload]
 */

/** @param {SidebarProps} props */
export default function Sidebar({
  navLift,
  keyword,
  setKeyword,
  handleGlobalSearch,
  clearGlobalSearch,
  searching,
  searchInputRef,
  nav,
  view,
  selectNav,
  dragTrackRef,
  dropOnQueue,
  setToast,
  dragIndexRef,
  myPlaylists,
  setAddToPlaylistFor,
  statuses,
  toast,
  playErr,
  retryPlay,
  downloadErr,
  retryDownload,
}) {
  // 拖拽被取消/拖出窗口时，nav 上的 drop-on 不会自动消失，统一在全局 dragend 清掉。
  useEffect(() => {
    const clearDropState = () => {
      document.querySelectorAll('.nav-item.drop-on').forEach((el) => el.classList.remove('drop-on'))
    }
    window.addEventListener('dragend', clearDropState)
    window.addEventListener('blur', clearDropState)
    return () => {
      window.removeEventListener('dragend', clearDropState)
      window.removeEventListener('blur', clearDropState)
    }
  }, [])
  return (
    <nav className={`side-nav${navLift ? ' is-lifted' : ''}`}>
      {/* 侧栏是功能层：按五层材质做 1.2px 扩散 + 边缘折射 + 1.5px 指针高光；
          边框高光只在指针移入侧栏时显示，形状由 CSS squircle 与 SDF 共用，
          阴影只在贴边处保留极轻一层。 */}
      <Glass diffuse={1.2} rim rimOnHover />
      <NavLiquid />
      {/* HIG：搜索作为栏里的一个条目，而不是横跨全页的一条 */}
      <HeaderSearch
        value={keyword}
        setKeyword={setKeyword}
        onSearch={handleGlobalSearch}
        onClear={clearGlobalSearch}
        searching={searching}
        inputRef={searchInputRef}
        active={nav === 'all' && view === 'browse'}
      />
      {NAV_GROUPS.map((group) => (
        <div
          className="nav-group"
          key={group.label || 'misc'}
          role="group"
          aria-label={group.label || '账号与设置'}
        >
          {group.label && (
            <span className="nav-group-label" aria-hidden="true">
              {group.label}
            </span>
          )}
          {group.items.map(([key, icon, label]) => {
            /*
             * 浮层（正在播放）是从某一页点开来的，那一步不该把那一页的选中态抹掉 ——
             * 否则侧栏的实心图标会退回线框、胶囊也跟着没选中项（看起来就是"点封面就没了"）。view 是 'stage' 时仍按 nav 保留这一项
             */
            const on = nav === key && (view === 'browse' || view === 'stage')
            return (
              <button
                key={key}
                type="button"
                className={`nav-item ${on ? 'active' : ''}`}
                onClick={() => selectNav(key)}
                title={label}
                aria-label={
                  LOGIN_DOT_KEYS.has(key)
                    ? statuses?.[key]?.loggedIn
                      ? `${label}（已登录）`
                      : statuses?.[key]?.unknown
                        ? `${label}（登录态未知）`
                        : label
                    : label
                }
                aria-current={on ? 'page' : undefined}
                /* 触摸拖拽靠 data-drop 找落点（指针事件没有 dragover）：两个复制落点标出来即可 */
                data-drop={key === 'queue' ? 'queue' : key === 'playlist' ? 'playlist' : undefined}
                /* 侧栏两处落点。「播放队列」= 直接入队；「我的歌单」= 松手弹出歌单选择器（不猜用户要加进哪一个）。其余导航项不接拖拽：拖错了只当一次普通点击，不会把歌塞进看不见的地方。 */
                {...(key === 'queue'
                  ? {
                      onDragEnter: (e) => {
                        if (dragTrackRef.current) e.currentTarget.classList.add('drop-on')
                      },
                      onDragOver: (e) => {
                        if (!dragTrackRef.current) return
                        e.preventDefault()
                        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
                      },
                      onDragLeave: (e) => {
                        // 指针移进按钮内部子元素也会触发 dragleave；只有真正离开卡片才清态。
                        if (!e.currentTarget.contains(/** @type {Node | null} */ (e.relatedTarget))) {
                          e.currentTarget.classList.remove('drop-on')
                        }
                      },
                      onDrop: (e) => {
                        e.preventDefault()
                        const el = e.currentTarget
                        el.classList.remove('drop-on')
                        const added = dropOnQueue?.() || 0
                        // 一次拖放只能消费一次；不清引用，后续 drop 会拿旧曲目再次入队。
                        dragTrackRef.current = null
                        dragIndexRef.current = null
                        if (added) setToast({ text: `已加入队列 ${added} 首` })
                      },
                    }
                  : key === 'playlist'
                    ? {
                        onDragEnter: (e) => {
                          if (dragTrackRef.current) e.currentTarget.classList.add('drop-on')
                        },
                        onDragOver: (e) => {
                          if (!dragTrackRef.current) return
                          e.preventDefault()
                          if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
                        },
                        onDragLeave: (e) => {
                          if (!e.currentTarget.contains(/** @type {Node | null} */ (e.relatedTarget))) {
                            e.currentTarget.classList.remove('drop-on')
                          }
                        },
                        onDrop: (e) => {
                          e.preventDefault()
                          e.currentTarget.classList.remove('drop-on')
                          const tr = dragTrackRef.current
                          dragTrackRef.current = null
                          dragIndexRef.current = null
                          // 还没有歌单时别弹空选择器：直接引导去建一个
                          if (tr) {
                            if (myPlaylists.length) setAddToPlaylistFor([tr])
                            else setToast({ text: '还没有歌单，先到「我的喜欢」新建一个' })
                          }
                        },
                      }
                    : key === 'library'
                      ? {
                          // 「本地曲库」是磁盘上真实文件的镜像，不接歌曲对象：与其静默当点击，
                          // 不如明确告诉用户为什么进不去。
                          onDragOver: (e) => {
                            if (!dragTrackRef.current) return
                            e.preventDefault()
                            if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
                          },
                          onDrop: (e) => {
                            if (!dragTrackRef.current) return
                            e.preventDefault()
                            const tr = dragTrackRef.current
                            dragTrackRef.current = null
                            dragIndexRef.current = null
                            setToast({
                              text:
                                tr?.source === 'local'
                                  ? '这首本来就在本地曲库里'
                                  : '本地曲库只收磁盘文件：先下载，它才会出现在这里',
                            })
                          },
                        }
                      : {})}
              >
                <span className="nav-icon">
                  <Icon name={icon} size={18} filled={on} />
                </span>
                <span className="nav-label">{label}</span>
                {LOGIN_DOT_KEYS.has(key) && statuses?.[key]?.loggedIn && (
                  <span className="nav-dot" aria-hidden="true" />
                )}
              </button>
            )
          })}
        </div>
      ))}
      {/* 状态区只在有 toast / 播放或下载错误时出现；快捷键说明留在「快捷键」页，不再常驻占高 */}
      {(toast || playErr || downloadErr) && (
        <div className="nav-foot">
          {/* toast 与错误各自独立，提示成功时不能把仍在失败的播放/下载状态吞掉。 */}
          {toast && (
            <span className="nav-toast" role="status" aria-live="polite">
              {toast.text}
              {toast.action && (
                <button type="button" className="nav-toast-act" onClick={toast.action.onClick}>
                  {toast.action.label}
                </button>
              )}
            </span>
          )}
          {playErr && (
            <span className="nav-err" role="alert">
              {playErr}
              <button type="button" className="nav-retry" onClick={retryPlay}>
                重试
              </button>
            </span>
          )}
          {downloadErr && (
            <span className="nav-err" role="alert">
              {downloadErr}
              <button type="button" className="nav-retry" onClick={retryDownload}>
                重试下载
              </button>
            </span>
          )}
        </div>
      )}
    </nav>
  )
}
