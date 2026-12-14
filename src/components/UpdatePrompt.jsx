/**
 * 启动时的更新提醒
 *
 * 两个来源任一命中就弹一次：国内版本清单（Gitee，不依赖 GitHub）和 GitHub 检查结果。
 * 出口四选一：GitHub 下载、夸克网盘、蓝奏云优享版、稍后。同一版本只提醒一次——
 * 点稍后或任一网盘后把版本号记进 localStorage，装上新版后版本号自然变化。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import ModalMask from './ModalMask.jsx'
import useModalFocus from '../hooks/useModalFocus.js'
import { ElectronAPI } from '../lib/trackUtils.js'
import { errorText } from '../lib/errorText.js'

const DISMISS_KEY = 'xx-update-dismissed-version'

/** @typedef {{ version: string, notes: string }} Offer */
/** @typedef {{ state?: string, version?: string, message?: string, downloadProgress?: number, notes?: string }} UpdateState */

export default function UpdatePrompt() {
  const [offer, setOffer] = useState(/** @type {Offer | null} */ (null))
  const [update, setUpdate] = useState(/** @type {UpdateState | null} */ (null))
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState('')
  /** 开发模式没有安装包，GitHub 这条下载路径要明确挡掉，只留夸克/蓝奏云优享版手动。 */
  const [packaged, setPackaged] = useState(true)
  const panelRef = useRef(/** @type {HTMLDivElement | null} */ (null))

  useEffect(() => {
    Promise.resolve(ElectronAPI()?.getAppInfo?.())
      .then((r) => {
        if (r && r.ok !== false) setPackaged(r.packaged !== false)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    let alive = true
    /**
     * @param {string} version
     * @param {string} notes
     */
    const offerOnce = (version, notes) => {
      if (!alive || !version) return
      if (localStorage.getItem(DISMISS_KEY) === version) return
      // 先到先得：清单和 GitHub 同时报同一版本时只留一份
      setOffer((prev) => prev || { version, notes: notes || '' })
    }
    Promise.resolve(ElectronAPI()?.checkUpdateManifest?.())
      .then((r) => {
        if (r?.ok && r.hasUpdate && r.version) offerOnce(String(r.version), String(r.notes || ''))
      })
      .catch(() => {})
    /** @param {UpdateState | undefined | null} s */
    const onState = (s) => {
      if (!alive || !s) return
      setUpdate(s)
      if (s.state === 'available' && s.version) offerOnce(String(s.version), String(s.notes || ''))
    }
    Promise.resolve(ElectronAPI()?.getAppUpdateStatus?.())
      .then(onState)
      .catch(() => {})
    const off = ElectronAPI()?.onAppUpdateStatus?.(onState)
    return () => {
      alive = false
      off?.()
    }
  }, [])

  useModalFocus(!!offer, panelRef)

  const dismiss = useCallback(() => {
    setOffer((prev) => {
      if (prev) localStorage.setItem(DISMISS_KEY, prev.version)
      return null
    })
  }, [])

  // 弹层打开时拦住播放器快捷键，并让 Esc 只关这一层。
  useEffect(() => {
    if (!offer) return undefined
    /** @param {KeyboardEvent} e */
    const onKeyDown = (e) => {
      if (e.code === 'Space' || e.key === 'm' || e.key === 'M' || e.key.startsWith('Arrow')) {
        e.stopPropagation()
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        dismiss()
      }
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [offer, dismiss])

  // 清单说“有新版”但 GitHub 检查也失败时，按钮要给出可执行的下一步，而不是只报错。
  const startGithub = useCallback(async () => {
    if (busy) return
    if (!packaged) {
      setHint('开发模式没有安装包，请用夸克网盘或蓝奏云优享版下载正式版')
      return
    }
    setBusy(true)
    setHint('正在连接 GitHub…')
    try {
      const r = await ElectronAPI()?.checkAppUpdate?.()
      if (r?.state === 'available') {
        setHint('')
        await ElectronAPI()?.downloadAppUpdate?.()
      } else {
        setHint('连不上 GitHub，或者那边还没上传这个版本；请改用夸克网盘或蓝奏云优享版下载')
      }
    } catch (err) {
      setHint(errorText(err, '连不上 GitHub，请改用夸克网盘或蓝奏云优享版下载'))
    } finally {
      setBusy(false)
    }
  }, [busy, packaged])

  const openQuark = useCallback(async () => {
    try {
      const r = await ElectronAPI()?.openManualUpdate?.()
      if (r && r.ok === false) {
        setHint(r.msg || '打开夸克网盘失败')
        return
      }
      dismiss()
    } catch (err) {
      setHint(errorText(err, '打开夸克网盘失败'))
    }
  }, [dismiss])

  const openLanzou = useCallback(async () => {
    try {
      const r = await ElectronAPI()?.openLanzouUpdate?.()
      if (r && r.ok === false) {
        setHint(r.msg || '打开蓝奏云优享版失败')
        return
      }
      dismiss()
    } catch (err) {
      setHint(errorText(err, '打开蓝奏云优享版失败'))
    }
  }, [dismiss])

  if (!offer) return null

  const state = update?.state || ''
  const downloading = state === 'downloading'
  const downloaded = state === 'downloaded'
  const percent = Math.round(Number(update?.downloadProgress) || 0)

  return (
    <ModalMask className="modal-mask" onClose={dismiss}>
      <div
        ref={panelRef}
        className="login-modal confirm-modal update-modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="update-title"
        aria-describedby="update-message"
      >
        <h3 id="update-title" className="confirm-title">
          发现新版本 v{offer.version}
        </h3>
        <p id="update-message" className="confirm-message">
          {downloading
            ? `正在从 GitHub 下载更新 ${percent}%`
            : downloaded
              ? '更新已下载，重启应用即可安装'
              : '可以从 GitHub 直接下载安装，也可以去夸克网盘或蓝奏云优享版手动取安装包。'}
        </p>
        {offer.notes && !downloading && !downloaded ? <p className="update-notes">{offer.notes}</p> : null}
        {hint ? (
          <p className="update-hint" role="status" aria-live="polite">
            {hint}
          </p>
        ) : null}
        <div className="confirm-actions update-actions">
          {downloaded ? (
            <>
              <button type="button" className="soft-btn" onClick={dismiss}>
                稍后
              </button>
              <button
                type="button"
                className="soft-btn primary"
                data-autofocus
                onClick={() => {
                  dismiss()
                  void ElectronAPI()?.installAppUpdate?.()
                }}
              >
                重启安装
              </button>
            </>
          ) : downloading ? (
            <button type="button" className="soft-btn" disabled>
              下载中 {percent}%
            </button>
          ) : (
            <>
              <button type="button" className="soft-btn" onClick={dismiss}>
                稍后
              </button>
              <button type="button" className="soft-btn" onClick={() => void openQuark()}>
                夸克网盘
              </button>
              <button type="button" className="soft-btn" onClick={() => void openLanzou()}>
                蓝奏云
              </button>
              <button
                type="button"
                className="soft-btn primary"
                data-autofocus
                disabled={busy}
                onClick={() => void startGithub()}
              >
                {busy ? '连接中…' : 'GitHub'}
              </button>
            </>
          )}
        </div>
      </div>
    </ModalMask>
  )
}
