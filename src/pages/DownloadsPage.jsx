import { useEffect, useMemo, useState } from 'react'
import { ContentHead, Empty } from '../components/EntryCard.jsx'
import VirtualTrackList from '../components/VirtualTrackList.jsx'
import { ElectronAPI } from '../lib/trackUtils.js'
import { errorText } from '../lib/errorText.js'
import Icon from '../ui/Icon.jsx'
import PlayAllButtons from '../components/PlayAllButtons.jsx'
import {
  usePlayerActions,
  useLibrary,
  useDownload,
  useNavigation,
  useAppActions,
} from '../ui/AppContexts.jsx'
import { useConfirm } from '../ui/ConfirmDialog.jsx'

/**
 * @typedef {Object} DownloadFile
 * @property {string} path
 * @property {string} name
 * @property {number} [size]
 * @property {number} [mtime]
 */

export default function DownloadsPage() {
  const { playAll, playFromList, shuffleAll } = usePlayerActions()
  const { downloads, downloadsLoading, downloadTasks, cancelDownload, downloadsTracks, refreshDownloads } =
    useDownload()
  const { removeLocalTracksByKeys } = useLibrary()
  const { selectNav, setView } = useNavigation()
  const { setToast } = useAppActions()
  const confirm = useConfirm()
  const dlTracks = downloadsTracks
  const activeTasks = useMemo(() => [...(downloadTasks?.values?.() || [])], [downloadTasks])
  const totalSize = useMemo(
    () =>
      downloads.reduce(
        (/** @type {number} */ sum, /** @type {DownloadFile} */ f) =>
          sum + (typeof f.size === 'number' && Number.isFinite(f.size) ? f.size : 0),
        0,
      ),
    [downloads],
  )
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState(() => new Set())
  // 只按当前仍存在的下载文件判断全选：selected 里可能残留已删除/刷新的 path。
  const allSelected =
    downloads.length > 0 && downloads.every((/** @type {DownloadFile} */ f) => selected.has(f.path))
  // 下载刷新可能带走已删除文件；选择集只保留仍存在的 path，计数与批量删除保持同源。
  useEffect(() => {
    const alive = new Set(downloads.map((/** @type {DownloadFile} */ f) => f.path))
    setSelected((cur) => {
      if (!cur.size) return cur
      const next = new Set([...cur].filter((p) => alive.has(p)))
      return next.size === cur.size ? cur : next
    })
  }, [downloads])
  /** @param {string} path */
  const toggleOne = (path) => {
    setSelected((cur) => {
      const next = new Set(cur)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }
  const toggleAll = () => {
    setSelected(allSelected ? new Set() : new Set(downloads.map((/** @type {DownloadFile} */ f) => f.path)))
  }
  const deleteSelected = async () => {
    const targets = downloads.filter((/** @type {DownloadFile} */ f) => selected.has(f.path))
    if (!targets.length) return
    const bytes = targets.reduce(
      (/** @type {number} */ sum, /** @type {DownloadFile} */ f) => sum + (Number(f.size) || 0),
      0,
    )
    if (
      !(await confirm({
        title: `删除 ${targets.length} 个下载文件？`,
        message: `将从磁盘删除 ${targets.length} 个文件（${(bytes / 1024 / 1024).toFixed(1)} MB），本地曲库与队列里的同路径记录也会一并移除。`,
        confirmText: '删除所选',
        danger: true,
      }))
    )
      return
    let removed = 0
    let failed = 0
    const removedPaths = []
    for (const f of targets) {
      try {
        const r = await ElectronAPI()?.deleteDownload?.(f.path)
        if (!r?.ok) {
          failed += 1
          continue
        }
        removed += 1
        removedPaths.push(f.path)
      } catch (_) {
        failed += 1
      }
    }
    // 所有文件删完后一次批量清曲库与队列；循环里逐条调用会拿着同一个旧闭包，
    // 第二次开始索引漂移，删错别的歌。
    if (removedPaths.length) removeLocalTracksByKeys(removedPaths.map((p) => 'local:' + p))
    setSelected(new Set())
    setSelectMode(false)
    refreshDownloads()
    setToast({
      text: failed ? `已删除 ${removed} 个，${failed} 个删除失败` : `已删除 ${removed} 个下载文件`,
    })
  }
  return (
    <>
      <ContentHead
        title="下载管理"
        sub={
          downloadsLoading
            ? '正在读取下载记录…'
            : `${downloads.length} 个已下载文件${totalSize ? ` · ${(totalSize / 1024 / 1024).toFixed(1)} MB` : ''} · 保存在应用数据目录`
        }
      >
        <button type="button" className="soft-btn" onClick={() => ElectronAPI()?.openDownloadsDir?.()}>
          ⊞ 打开下载目录
        </button>
        <button type="button" className="soft-btn" onClick={refreshDownloads}>
          ↻ 刷新
        </button>
        {downloads.length > 0 ? (
          <button
            type="button"
            className="soft-btn"
            onClick={() => {
              setSelectMode((v) => !v)
              setSelected(new Set())
            }}
          >
            {selectMode ? '退出批量' : '批量管理'}
          </button>
        ) : null}
        {selectMode ? (
          <>
            <button type="button" className="soft-btn" onClick={toggleAll}>
              {allSelected ? '取消全选' : '全选'}
            </button>
            <button
              type="button"
              className="soft-btn is-danger"
              disabled={!selected.size}
              onClick={deleteSelected}
            >
              删除所选（{selected.size}）
            </button>
          </>
        ) : null}
        <PlayAllButtons tracks={dlTracks} onPlayAll={playAll} onShuffleAll={shuffleAll} />
      </ContentHead>
      {activeTasks.length > 0 && (
        <div className="download-tasks" role="region" aria-label="进行中的下载">
          {activeTasks.map((task) => {
            const pct = Math.max(0, Math.min(100, Number(task.progress) || 0))
            const stateText =
              task.state === 'queued'
                ? '排队中'
                : task.state === 'cancelling'
                  ? '正在取消'
                  : pct > 0
                    ? `${pct}%`
                    : '准备中'
            return (
              <div className="download-task" key={task.id}>
                <span
                  className="download-task-name"
                  title={[task.title, task.artist].filter(Boolean).join(' · ')}
                >
                  {task.title || '下载任务'}
                </span>
                <span className="download-task-state">{stateText}</span>
                <span className="download-task-bar" aria-hidden="true">
                  <i style={{ width: `${pct}%` }} />
                </span>
                <button
                  type="button"
                  className="soft-btn"
                  disabled={task.state === 'cancelling'}
                  onClick={() => cancelDownload?.(task.id)}
                >
                  取消
                </button>
              </div>
            )
          })}
        </div>
      )}
      {downloadsLoading ? (
        <Empty icon="↻" text="正在读取下载记录" hint="稍等，磁盘里的文件马上列出来" />
      ) : downloads.length === 0 ? (
        <Empty
          icon="⇣"
          text="还没有下载"
          hint="在在线歌曲右键菜单点「下载到本地」"
          action={
            <button type="button" className="soft-btn primary" onClick={() => selectNav('lx')}>
              ⌕ 去搜索歌曲
            </button>
          }
        />
      ) : (
        <VirtualTrackList
          tracks={downloads}
          className="downloads-track-list"
          renderRow={(
            /** @type {DownloadFile} */ f,
            /** @type {number} */ i,
            /** @type {import('../types/models').TrackRowExtra} */ extra,
          ) => (
            <div
              className="track-row download-row"
              key={f.path}
              data-track-index={i}
              data-index={i}
              ref={extra?.rowRef}
              aria-posinset={i + 1}
              aria-setsize={extra?.setSize || -1}
              role="listitem"
            >
              {/*
               * 整行命中层：点击/键盘语义由原生按钮承担，下载行的勾选与两个文件操作
               * 按钮都是它的兄弟，压在命中层上方，不会互相嵌套。
               */}
              <button
                type="button"
                className="track-row-hit"
                tabIndex={extra ? extra.tabIndex : i === 0 ? 0 : -1}
                aria-label={`播放 ${f.name}`}
                onMouseDown={(e) => {
                  // 与 TrackRow 一致：右键不抢焦点，菜单打开时不该顺带点亮行内控件。
                  if (e.button !== 0) e.preventDefault()
                }}
                onFocus={(e) => {
                  // 和 TrackRow 同一套 roving：只在列表容器内重置，焦点行进入 Tab 序。
                  const btn = e.currentTarget
                  const list = btn.closest('.track-list') || btn.closest('[role="list"]')
                  if (list) {
                    for (const el of list.querySelectorAll(
                      ':scope > [role="listitem"] > .track-row-hit[tabindex]',
                    )) {
                      if (el !== btn && el instanceof HTMLElement) el.tabIndex = -1
                    }
                  }
                  btn.tabIndex = 0
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
                    e.preventDefault()
                    if (extra?.onNavigate) {
                      extra.onNavigate(
                        e.key === 'ArrowDown'
                          ? i + 1
                          : e.key === 'ArrowUp'
                            ? i - 1
                            : e.key === 'Home'
                              ? 'start'
                              : 'end',
                      )
                      return
                    }
                    const list =
                      e.currentTarget.closest('.track-list') || e.currentTarget.closest('[role="list"]')
                    const rows = list
                      ? [...list.querySelectorAll(':scope > [role="listitem"] > .track-row-hit[tabindex]')]
                      : []
                    if (!rows?.length) return
                    let at = Array.prototype.indexOf.call(rows, e.currentTarget)
                    if (e.key === 'ArrowDown') at += 1
                    else if (e.key === 'ArrowUp') at -= 1
                    else if (e.key === 'Home') at = 0
                    else at = rows.length - 1
                    at = Math.max(0, Math.min(rows.length - 1, at))
                    const targetRow = rows[at]
                    if (targetRow instanceof HTMLElement) targetRow.focus()
                  }
                }}
                onClick={(e) => {
                  if (e.detail > 1) return
                  if (selectMode) {
                    toggleOne(f.path)
                    return
                  }
                  playFromList(dlTracks, i, { replaceQueue: true })
                }}
                onDoubleClick={() => {
                  if (selectMode) return
                  // 只进播放页；第二次 click 已被上面的 detail 守卫拦住，不会二次起播
                  setView('stage')
                }}
              />
              {selectMode ? (
                <input
                  type="checkbox"
                  className="row-check"
                  checked={selected.has(f.path)}
                  onChange={() => toggleOne(f.path)}
                  onClick={(e) => e.stopPropagation()}
                  aria-label={`选择 ${f.name}`}
                />
              ) : null}
              <span className="row-index">{String(i + 1).padStart(2, '0')}</span>
              <span className="row-cover row-cover-ph">
                <Icon name="download" size={18} />
              </span>
              <span className="row-meta">
                <span className="row-title">{f.name}</span>
                <span className="row-artist">
                  {typeof f.size === 'number' && Number.isFinite(f.size)
                    ? (f.size / 1024 / 1024).toFixed(1) + ' MB · '
                    : ''}
                  {typeof f.mtime === 'number' && Number.isFinite(f.mtime)
                    ? new Date(f.mtime).toLocaleDateString()
                    : '时间未知'}
                </span>
              </span>
              <button
                type="button"
                className="row-remove"
                title="在文件夹中显示"
                aria-label="在文件夹中显示"
                onClick={(e) => {
                  e.stopPropagation()
                  ElectronAPI()?.revealInFolder?.(f.path)
                }}
              >
                ⊞
              </button>
              <button
                type="button"
                className="row-remove"
                title="删除文件"
                aria-label="删除文件"
                onClick={async (e) => {
                  e.stopPropagation()
                  if (
                    !(await confirm({
                      title: '删除下载文件？',
                      message: `「${f.name}」将从磁盘删除，本地曲库与队列里的同一路径记录也会一并移除。`,
                      confirmText: '删除',
                      danger: true,
                    }))
                  )
                    return
                  try {
                    const r = await ElectronAPI()?.deleteDownload?.(f.path)
                    if (r?.ok) {
                      // 文件已删除：按路径一次清掉曲库与队列里的同路径记录。
                      // 确认/删除期间曲库可能已变，批量入口内部按最新 ref 处理。
                      removeLocalTracksByKeys(['local:' + f.path])
                      setToast({ text: '已删除下载文件' })
                      refreshDownloads()
                    } else setToast({ text: r?.msg || '删除失败，文件可能被占用' })
                  } catch (e) {
                    setToast({ text: '删除失败：' + errorText(e) })
                  }
                }}
              >
                ×
              </button>
            </div>
          )}
        />
      )}
    </>
  )
}
