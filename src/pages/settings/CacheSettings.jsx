/**
 * 设置 · 音乐缓存
 *
 * 缓存是播放旁路：在线曲目确认起播后才后台落盘，下次优先读本地。
 * 这里只管偏好、占用统计与清理，不参与播放状态机。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import SegLiquid from '../../ui/SegLiquid.jsx'
import { ElectronAPI } from '../../lib/trackUtils.js'
import { CACHE_LIMIT_GB, DEFAULT_CACHE_PREFS, normalizeCachePrefs } from '../../lib/settingsNormalize.js'
import { useAppActions } from '../../ui/AppContexts.jsx'
import { useConfirm } from '../../ui/ConfirmDialog.jsx'
import SettingsGroup from './SettingsGroup.jsx'
import SetSwitch from './SetSwitch.jsx'
import { errorText } from '../../lib/errorText.js'

const SOURCE_LABEL = { qq: 'QQ', netease: '网易云', qishui: '汽水', lx: '落雪' }

/** @typedef {import('../../types/electronApi').CacheItem} CacheItem */
/** @typedef {import('../../types/electronApi').AudioCacheInfo} CacheInfo */

/** @param {number | undefined} bytes */
function formatBytes(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return '0 B'
  if (n < 1024) return `${Math.round(n)} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export default function CacheSettings() {
  const { setToast } = useAppActions()
  const confirm = useConfirm()
  const api = ElectronAPI()
  const [prefs, setPrefs] = useState(DEFAULT_CACHE_PREFS)
  const [info, setInfo] = useState(/** @type {CacheInfo | null} */ (null))
  const [items, setItems] = useState(/** @type {CacheItem[]} */ ([]))
  const [busy, setBusy] = useState('')
  // 已缓存曲目默认收起：缓存多了以后列表能铺满整屏，把下面的设置全挤下去。
  const [listOpen, setListOpen] = useState(false)
  const refreshSeqRef = useRef(0)

  /** @returns {Promise<CacheInfo | null>} */
  const refreshInfo = useCallback(async () => {
    try {
      const r = await ElectronAPI()?.getAudioCacheInfo?.()
      return r?.ok ? r : null
    } catch (_) {
      return null
    }
  }, [])

  /** @returns {Promise<CacheItem[] | null>} */
  const refreshList = useCallback(async () => {
    try {
      const r = await ElectronAPI()?.listAudioCache?.(200)
      return r?.ok && Array.isArray(r.items) ? r.items : null
    } catch (_) {
      return null
    }
  }, [])

  // 轮询与事件可能同时触发刷新：只接受最新一轮结果，并在这里统一吃掉 IPC 异常，
  // 避免 unhandled rejection。
  const refreshAll = useCallback(async () => {
    const seq = ++refreshSeqRef.current
    const [nextInfo, nextItems] = await Promise.all([refreshInfo(), refreshList()])
    if (seq !== refreshSeqRef.current) return
    if (nextInfo) setInfo(nextInfo)
    if (nextItems) setItems(nextItems)
  }, [refreshInfo, refreshList])

  useEffect(() => {
    let alive = true
    api
      ?.getUISettings?.()
      .then((s) => {
        if (alive) setPrefs(normalizeCachePrefs(s?.cache))
      })
      .catch(() => {})
    refreshAll()
    const off = api?.onAudioCacheChanged?.(() => {
      refreshAll()
    })
    return () => {
      alive = false
      off?.()
    }
  }, [api, refreshAll])

  // 有正在缓存/排队的曲目时轻量轮询，让“正在缓存 N 首”和进度条实时走动；
  // 空闲后自动停止，不在设置页常驻定时器。
  useEffect(() => {
    if (!info?.active && !info?.queued) return undefined
    let cancelled = false
    let timer = 0
    const tick = async () => {
      await refreshAll()
      if (!cancelled) timer = setTimeout(tick, 900)
    }
    timer = setTimeout(tick, 900)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [info?.active, info?.queued, refreshAll])

  /** @param {Partial<import('../../types/settings').CachePrefs>} patch */
  async function savePrefs(patch) {
    const prev = prefs
    const next = normalizeCachePrefs({ ...prefs, ...patch })
    setPrefs(next)
    try {
      const r = await api?.setUISettings?.({ cache: next })
      if (r && r.ok === false) throw new Error(r.msg || '缓存设置保存失败')
      refreshAll()
    } catch (err) {
      setPrefs(prev)
      setToast({ text: errorText(err, '缓存设置保存失败') })
    }
  }

  async function clearCache() {
    if (busy) return
    if (
      !(await confirm({
        title: '清空音乐缓存？',
        message: `将删除 ${info?.count || 0} 首缓存（${formatBytes(info?.usedBytes)}），正在缓存与排队中的任务也会取消。歌单、下载文件和本地曲库不受影响。`,
        confirmText: '清空缓存',
        danger: true,
      }))
    )
      return
    setBusy('clear')
    try {
      const r = await api?.clearAudioCache?.()
      if (!r?.ok) throw new Error(r?.msg || '清空缓存失败')
      setToast({ text: r.removed ? `已清空 ${r.removed} 首缓存` : '缓存已经是空的' })
      refreshAll()
    } catch (err) {
      setToast({ text: errorText(err, '清空缓存失败') })
    } finally {
      setBusy('')
    }
  }

  /** @param {CacheItem} item */
  async function removeOne(item) {
    if (busy) return
    setBusy(item.key)
    try {
      const r = await api?.removeCachedAudio?.(item.key)
      if (!r?.ok) throw new Error(r?.msg || '删除缓存失败')
      setToast({ text: '已删除这首缓存' })
      refreshAll()
    } catch (err) {
      setToast({ text: errorText(err, '删除缓存失败') })
    } finally {
      setBusy('')
    }
  }

  async function openCacheDir() {
    const r = await api?.openAudioCacheDir?.()
    if (r && r.ok === false) setToast({ text: r.msg || '打开缓存目录失败' })
  }

  async function chooseCacheDir() {
    if (busy) return
    const r = await api?.chooseAudioCacheDir?.()
    if (!r || r.canceled) return
    if (!r.ok) {
      setToast({ text: r.msg || '更改缓存目录失败' })
      return
    }
    setPrefs((prev) => ({ ...prev, dir: r.dir || '' }))
    if (!r.restartRequired) {
      setToast({ text: '缓存目录未变化' })
      refreshAll()
      return
    }
    const restart = await confirm({
      title: '缓存目录已更改',
      message: '重启后会把旧缓存迁移到新目录；下载文件、歌单和本地曲库不受影响。现在重启吗？',
      confirmText: '立即重启',
    })
    if (restart) await ElectronAPI()?.relaunch?.()
    else setToast({ text: '已保存，下次启动时迁移缓存' })
  }

  async function resetCacheDir() {
    if (busy) return
    if (
      !(await confirm({
        title: '恢复默认缓存目录？',
        message: '重启后会把自定义目录里的缓存迁回应用数据目录；歌单、下载文件和本地曲库不受影响。',
        confirmText: '恢复并重启',
      }))
    )
      return
    setBusy('reset-dir')
    try {
      const r = await api?.resetAudioCacheDir?.()
      if (!r?.ok) throw new Error(r?.msg || '恢复默认缓存目录失败')
      setPrefs((prev) => ({ ...prev, dir: '' }))
      await ElectronAPI()?.relaunch?.()
    } catch (err) {
      setToast({ text: errorText(err, '恢复默认缓存目录失败') })
    } finally {
      setBusy('')
    }
  }

  const usedText = info
    ? `${formatBytes(info.usedBytes)} / ${formatBytes(info.limitBytes)} · ${info.count} 首`
    : '统计中…'
  const dirText = info?.dir || '应用数据目录/cache/audio'
  const count = info?.count ?? 0
  const queued = info?.queued ?? 0
  const active = info?.activeTrack
  const activeTotal = active?.total ?? 0
  const activeReceived = active?.received ?? 0
  const activePct =
    activeTotal > 0 ? Math.max(0, Math.min(100, Math.round((activeReceived / activeTotal) * 100))) : 0

  return (
    <SettingsGroup id="cache" title="音乐缓存">
      <div className="set-row">
        <div className="set-label">
          <span>边听边缓存</span>
          <em>
            在线曲目确认起播后，后台保存完整音频；再次播放优先读本地。试听片段、本地文件和失败地址不缓存
          </em>
        </div>
        <SetSwitch
          checked={prefs.enabled}
          onChange={(/** @type {boolean} */ enabled) => savePrefs({ enabled })}
          label="启用音乐缓存"
        />
      </div>
      <div className="set-row set-row-stack">
        <div className="set-label">
          <span>缓存上限</span>
          <em>超出后按最久未使用自动淘汰；只影响音乐缓存，不动已下载文件和曲库</em>
        </div>
        <SegLiquid
          value={String(prefs.limitGb)}
          onChange={(v) => savePrefs({ limitGb: Number(v) })}
          disabled={!prefs.enabled}
          items={CACHE_LIMIT_GB.map((gb) => [String(gb), `${gb} GB`])}
        />
      </div>
      <div className="set-row set-row-stack">
        <div className="set-label">
          <span>已用空间</span>
          <em>{usedText}</em>
        </div>
        <div className="set-path-line">
          <code className="set-path" title={dirText}>
            {dirText}
          </code>
        </div>
        <div className="set-inline-controls">
          <button type="button" className="set-mini-btn" onClick={openCacheDir}>
            打开缓存目录
          </button>
          <button type="button" className="set-mini-btn" onClick={chooseCacheDir} disabled={!!busy}>
            更改目录
          </button>
          {prefs.dir ? (
            <button type="button" className="set-mini-btn" onClick={resetCacheDir} disabled={!!busy}>
              恢复默认
            </button>
          ) : null}
          <button
            type="button"
            className="set-mini-btn"
            onClick={clearCache}
            disabled={busy === 'clear' || (!count && !info?.active && !queued)}
          >
            {busy === 'clear' ? '清空中…' : '清空缓存'}
          </button>
        </div>
      </div>
      {active || queued > 0 ? (
        <div className="cache-active" role="status" aria-live="polite">
          <div className="cache-active-head">
            <span>
              {active
                ? `正在缓存：${active.title || '未命名曲目'}${active.artist ? ` · ${active.artist}` : ''}`
                : '正在准备缓存…'}
            </span>
            <em>
              {activeTotal > 0
                ? `${activePct}% · ${formatBytes(activeReceived)} / ${formatBytes(activeTotal)}`
                : '准备中'}
              {queued > 0 ? ` · 另有 ${queued} 首排队` : ''}
            </em>
          </div>
          <span className="cache-active-bar" aria-hidden="true">
            <i style={{ width: `${activePct}%` }} />
          </span>
        </div>
      ) : null}
      {items.length > 0 ? (
        <div className={'cache-list' + (listOpen ? ' is-open' : '')} role="region" aria-label="已缓存曲目">
          {/* 91 首缓存铺开能占满整屏，默认收起只留标题行；要看明细再展开，展开后列表自己也限高滚动。 */}
          <button
            type="button"
            className="cache-list-head"
            aria-expanded={listOpen}
            onClick={() => setListOpen((v) => !v)}
          >
            <span>已缓存曲目</span>
            <em>{count > items.length ? `显示最近 ${items.length} / ${count} 首` : `${items.length} 首`}</em>
            <span className="cache-list-chevron" aria-hidden="true">
              ⌄
            </span>
          </button>
          {listOpen ? (
            <div className="cache-list-body">
              {items.map((/** @type {CacheItem} */ item) => (
                <div className="cache-row" key={item.key}>
                  <span className="cache-row-main">
                    <span className="cache-row-title" title={item.title || item.key}>
                      {item.title || '未记录标题'}
                    </span>
                    <span className="cache-row-sub">
                      {[item.artist, item.album].filter(Boolean).join(' · ') || '未知歌手'}
                      {item.source
                        ? ` · ${/** @type {Record<string, string>} */ (SOURCE_LABEL)[item.source] || item.source}`
                        : ''}
                      {item.quality ? ` · ${item.quality}` : ''}
                    </span>
                  </span>
                  <span className="cache-row-size">{formatBytes(item.size)}</span>
                  <button
                    type="button"
                    className="set-mini-btn"
                    disabled={!!busy}
                    onClick={() => removeOne(item)}
                    title="删除这首缓存"
                  >
                    {busy === item.key ? '删除中…' : '删除'}
                  </button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : count > 0 ? (
        <p className="settings-group-note">缓存列表读取中…</p>
      ) : null}
    </SettingsGroup>
  )
}
