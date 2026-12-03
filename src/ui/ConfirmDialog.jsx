import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import ModalMask from '../components/ModalMask.jsx'
import useModalFocus from '../hooks/useModalFocus.js'

/*
 * 统一确认弹层。取代 window.confirm：原生弹窗不受主题、字体缩放和玻璃层控制，在 Electron 里还会阻塞渲染线程；这里用同一个 Promise 接口，调用方照旧 `if (!(await
 * confirm({...}))) return`。
 */
/** @typedef {{ title?: string, message?: string, confirmText?: string, cancelText?: string, danger?: boolean }} ConfirmOptions */
/** @typedef {(options: string | ConfirmOptions) => Promise<boolean>} ConfirmFn */
/** @typedef {{ title: string, message: string, confirmText: string, cancelText: string, danger: boolean }} ConfirmRequest */
/** @type {import('react').Context<ConfirmFn | null>} */
const ConfirmContext = createContext(/** @type {ConfirmFn | null} */ (null))

/** @param {{ children: import('react').ReactNode }} props */
export function ConfirmProvider({ children }) {
  const [request, setRequest] = useState(/** @type {ConfirmRequest | null} */ (null))
  const resolverRef = useRef(/** @type {((value: boolean) => void) | null} */ (null))
  /** @type {import('react').RefObject<HTMLDivElement | null>} */
  const panelRef = useRef(null)
  const previousFocusRef = useRef(/** @type {HTMLElement | null} */ (null))

  /** @type {(value: boolean) => void} */
  const close = useCallback((value) => {
    const resolve = resolverRef.current
    resolverRef.current = null
    setRequest(null)
    resolve?.(value)
    // 关闭后把焦点还给触发确认的按钮；若那一行已被删除则退回 body。
    requestAnimationFrame(() => {
      const el = previousFocusRef.current
      previousFocusRef.current = null
      if (el?.isConnected) el.focus()
    })
  }, [])

  // 确认框也是模态层：背景必须 inert，但焦点/ Tab 由本组件自己管。
  useModalFocus(!!request, panelRef, { manageFocus: false })

  /** @type {ConfirmFn} */
  const confirm = useCallback(
    (options) =>
      new Promise((resolve) => {
        // 连续触发时旧请求按“取消”收尾，避免两个 Promise 永远悬着。
        if (!resolverRef.current)
          previousFocusRef.current = /** @type {HTMLElement | null} */ (document.activeElement)
        resolverRef.current?.(false)
        resolverRef.current = resolve
        const opts = typeof options === 'string' ? { message: options } : options || {}
        setRequest({
          title: opts.title || '请确认',
          message: opts.message || '',
          confirmText: opts.confirmText || '确定',
          cancelText: opts.cancelText || '取消',
          danger: opts.danger === true,
        })
      }),
    [],
  )

  // Provider 被卸载（HMR/应用退出）时把悬挂的确认按“取消”收尾。
  useEffect(
    () => () => {
      resolverRef.current?.(false)
      resolverRef.current = null
    },
    [],
  )

  useEffect(() => {
    if (!request) return
    const panel = panelRef.current
    if (!panel) return
    const focusables = () =>
      /** @type {HTMLElement[]} */ ([
        ...panel.querySelectorAll(
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      ])
    // 危险操作默认聚焦“取消”，避免 Enter 直接删除；非危险操作仍默认“确定”。
    const first = /** @type {HTMLElement | null} */ (
      panel.querySelector('[data-confirm-default]') || focusables()[0] || null
    )
    first?.focus?.()

    /** @param {KeyboardEvent} e */
    const onKeyDown = (e) => {
      // 确认框打开时，播放器快捷键不得穿透到底层。
      if (
        e.code === 'Space' ||
        e.key === 'm' ||
        e.key === 'M' ||
        e.code === 'ArrowRight' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown'
      ) {
        e.stopPropagation()
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        // capture 阶段消费，避免同一个 Esc 继续关掉下层舞台/浮层。
        e.stopPropagation()
        close(false)
        return
      }
      if (e.key !== 'Tab') return
      const list = focusables()
      if (!list.length) return
      const at = list.indexOf(/** @type {HTMLElement} */ (document.activeElement))
      const last = list.length - 1
      if (e.shiftKey && (at <= 0 || at === -1)) {
        e.preventDefault()
        list[last].focus()
      } else if (!e.shiftKey && (at === last || at === -1)) {
        e.preventDefault()
        list[0].focus()
      }
    }
    // capture：焦点已逃出面板时也能拉回；同时抢在下层弹层的 keydown 之前处理 Esc。
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [request, close])

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {request && (
        <ModalMask className="modal-mask confirm-mask" onClose={() => close(false)}>
          <div
            ref={panelRef}
            className="login-modal confirm-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="confirm-title"
            aria-describedby={request.message ? 'confirm-message' : undefined}
          >
            <h3 id="confirm-title" className="confirm-title">
              {request.title}
            </h3>
            {request.message && (
              <p id="confirm-message" className="confirm-message">
                {request.message}
              </p>
            )}
            <div className="confirm-actions">
              <button
                type="button"
                className="soft-btn"
                data-confirm-default={request.danger ? true : undefined}
                onClick={() => close(false)}
              >
                {request.cancelText}
              </button>
              <button
                type="button"
                className={`soft-btn ${request.danger ? 'danger' : 'primary'}`}
                data-confirm-default={request.danger ? undefined : true}
                onClick={() => close(true)}
              >
                {request.confirmText}
              </button>
            </div>
          </div>
        </ModalMask>
      )}
    </ConfirmContext.Provider>
  )
}

export function useConfirm() {
  const confirm = useContext(ConfirmContext)
  if (!confirm) throw new Error('useConfirm 必须在 ConfirmProvider 内使用')
  return confirm
}
