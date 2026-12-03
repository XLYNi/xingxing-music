/*
 * 全局提示与错误上报。
 *
 * toast 负责 info/成功提示，playErr 只留给播放错误；window 上的未捕获异常
 * 和未处理 Promise 也在这里转成可见提示，避免事件回调里静默失败。
 */
import { useEffect, useState } from 'react'

const TOAST_MS = 6000

/** @param {any} err */
function messageOf(err) {
  const text = typeof err === 'string' ? err : err?.message || String(err || '')
  return text.slice(0, 160)
}

export default function useAppNotifications() {
  const [toast, setToast] = useState(
    /** @type {{ text: string, action?: { label: string, onClick: () => void } } | null} */ (null),
  ) // { text, action?:{label,onClick} }
  const [playErr, setPlayErr] = useState('')

  useEffect(() => {
    if (!toast) return
    const id = setTimeout(() => setToast(null), TOAST_MS)
    return () => clearTimeout(id)
  }, [toast])

  // ErrorBoundary 只能接渲染树里的异常；事件回调/异步 Promise 抛错会直接进 window。
  useEffect(() => {
    const onError = (/** @type {ErrorEvent} */ event) => {
      if (!event?.error) return
      console.error('[window.error]', event.error)
      setToast({ text: '操作出错：' + messageOf(event.error) })
    }
    const onRejection = (/** @type {PromiseRejectionEvent} */ event) => {
      console.error('[unhandledrejection]', event.reason)
      setToast({ text: '操作出错：' + messageOf(event.reason) })
    }
    window.addEventListener('error', onError)
    window.addEventListener('unhandledrejection', onRejection)
    return () => {
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onRejection)
    }
  }, [])

  return { toast, setToast, playErr, setPlayErr }
}
