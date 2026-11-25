import { useEffect } from 'react'

/* 弹层的焦点三件事：打开时把焦点送进面板、Tab / Shift+Tab 在面板内循环、
   关闭时把焦点还回打开它的那颗按钮。

   为什么不是 autoFocus：四个弹层都是条件渲染，autoFocus 只会聚焦第一个可聚焦元素，
   而且关闭后焦点会落到 body，键盘用户要从头 Tab 一遍才能回到播放条。 */

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

export default function useModalFocus(open, ref) {
  useEffect(() => {
    if (!open) return undefined
    const el = ref.current
    if (!el) return undefined

    const prev = document.activeElement
    // getClientRects 为空等于没渲染出来（playback 的面板入场时会先裁成一条边）
    const items = () => Array.from(el.querySelectorAll(FOCUSABLE))
      .filter((n) => n.getClientRects().length > 0)

    const t = setTimeout(() => {
      const first = items()[0] || el
      first.focus({ preventScroll: true })
    }, 0)

    const onKey = (e) => {
      if (e.key !== 'Tab') return
      const list = items()
      if (!list.length) { e.preventDefault(); el.focus({ preventScroll: true }); return }
      const head = list[0]
      const tail = list[list.length - 1]
      const active = document.activeElement
      if (e.shiftKey && (active === head || active === el)) { e.preventDefault(); tail.focus({ preventScroll: true }) }
      else if (!e.shiftKey && active === tail) { e.preventDefault(); head.focus({ preventScroll: true }) }
    }

    el.addEventListener('keydown', onKey)
    return () => {
      clearTimeout(t)
      el.removeEventListener('keydown', onKey)
      if (prev && typeof prev.focus === 'function' && prev.isConnected) prev.focus({ preventScroll: true })
    }
  }, [open, ref])
}
