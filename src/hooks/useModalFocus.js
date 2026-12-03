import { useEffect } from 'react'

/*
 * 弹层的焦点三件事：打开时把焦点送进面板、Tab / Shift+Tab 在面板内循环、
 * 关闭时把焦点还回打开它的那颗按钮。为什么不是 autoFocus：四个弹层都是条件渲染，autoFocus 只会聚焦第一个可聚焦元素，而且关闭后焦点会落到 body，键盘用户要从头 Tab 一遍才能回到播放条。
 */

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

// 多个弹层叠加时，背景 inert 由各层共享；引用计数归零才真正解除。
const inertOwners = new Map()

/**
 * @param {boolean} open
 * @param {{ current: HTMLElement | null }} ref
 * @param {{ manageFocus?: boolean }} [options]
 */
export default function useModalFocus(open, ref, { manageFocus = true } = {}) {
  useEffect(() => {
    if (!open) return undefined
    const el = ref.current
    if (!el) return undefined

    const prev = document.activeElement
    // getClientRects 为空等于没渲染出来；但 visibility:hidden / opacity:0 仍可能有
    // 几何矩形，不能只靠它。这里统一剔除不可见、禁用和 fieldset 内的控件。
    /** @param {HTMLElement} n */
    const isUsable = (n) => {
      if (!n || !n.isConnected || /** @type {any} */ (n).disabled) return false
      if (n.closest('[hidden], fieldset[disabled], [inert]')) return false
      if (n.getAttribute('aria-hidden') === 'true') return false
      if (n.getClientRects().length === 0) return false
      const cs = getComputedStyle(n)
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false
      if (Number(cs.opacity) === 0) return false
      return true
    }
    /** @type {() => HTMLElement[]} */
    const items = () =>
      /** @type {HTMLElement[]} */ (Array.from(el.querySelectorAll(FOCUSABLE))).filter(isUsable)

    // 背景兄弟节点设为 inert：弹层打开时键盘/读屏不应再穿到底下的页面。
    // 只动"不包含弹层"的直接兄弟，弹层自己的容器和遮罩不碰。
    let root = el.closest('.app')
    if (!root) {
      // 确认框 Provider 在 App 外层：面板与 App 是同一容器的兄弟，必须取“包含面板的最外层宿主”的子级容器，不能直接退到 body
      // （body 的直接子级包含整个应用，会被 contains 判断整体跳过）。
      let top = el
      while (top.parentElement && top.parentElement !== document.body) top = top.parentElement
      root = top === el ? document.body : top
    }
    // 只有全屏播放页需要让播放条继续可点：其它弹层仍按普通 modal 处理。
    const keepLive = el.classList?.contains('stage-sheet')
    /** @type {Array<{ child: Element, hidden?: string | null, owned: boolean }>} */
    const changed = []
    for (const child of Array.from(root.children || [])) {
      if (child === el || child.contains?.(el)) continue
      // 播放设置的遮罩是面板的兄弟节点，不是面板内部；它必须保持可点击，否则“点空白关闭”会失效。其他弹层的 mask 通常已经包住面板，会走上面的 contains 分支。
      if (child.classList?.contains('modal-mask') || child.classList?.contains('ctx-mask')) continue
      // 全屏播放页打开时，播放条仍是唯一常驻控制面：不能 inert，否则看得见但点不动。
      if (keepLive && child.hasAttribute('data-modal-keep')) continue
      const owner = inertOwners.get(child)
      if (owner) {
        owner.count += 1
        changed.push({ child, owned: true })
        continue
      }
      if (child.hasAttribute('inert')) continue
      if (child.tagName === 'SCRIPT' || child.tagName === 'STYLE') continue
      changed.push({ child, owned: false, hidden: child.getAttribute('aria-hidden') })
      inertOwners.set(child, { count: 1, hidden: child.getAttribute('aria-hidden') })
      child.setAttribute('inert', '')
      child.setAttribute('aria-hidden', 'true')
    }

    const t = manageFocus
      ? setTimeout(() => {
          // 优先输入框或显式 data-autofocus，没有才退到第一个控件。
          // 不能无条件取 items[0]：弹层首项通常是右上角关闭键，一打开就会聚焦到「X」。
          const preferred =
            /** @type {HTMLElement | null} */ (el.querySelector('[data-autofocus]')) ||
            items().find((n) => !n.classList.contains('modal-close') && !n.classList.contains('icon-btn')) ||
            items()[0] ||
            el
          if (preferred && typeof preferred.focus === 'function') {
            if (preferred === el && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1')
            try {
              preferred.focus({ preventScroll: true })
            } catch (_) {}
          }
        }, 0)
      : 0

    /** @param {KeyboardEvent} e */
    const onKey = (e) => {
      if (e.key !== 'Tab') return
      const list = items()
      if (!list.length) {
        e.preventDefault()
        if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1')
        try {
          el.focus({ preventScroll: true })
        } catch (_) {}
        return
      }
      const head = list[0]
      const tail = list[list.length - 1]
      const active = document.activeElement
      // 焦点已经在面板外（例如代码主动 focus 了背景元素）时，Tab 必须拉回弹层，否则只判断 head/tail 会漏掉“从外部 Tab 进来又穿出去”的路径。
      if (!el.contains(active)) {
        e.preventDefault()
        try {
          head.focus({ preventScroll: true })
        } catch (_) {}
        return
      }
      if (e.shiftKey && (active === head || active === el)) {
        e.preventDefault()
        tail.focus({ preventScroll: true })
      } else if (!e.shiftKey && active === tail) {
        e.preventDefault()
        head.focus({ preventScroll: true })
      }
    }

    if (manageFocus) el.addEventListener('keydown', onKey)
    return () => {
      if (t) clearTimeout(t)
      if (manageFocus) el.removeEventListener('keydown', onKey)
      for (const { child, hidden, owned } of changed) {
        if (owned) {
          const rec = inertOwners.get(child)
          if (rec) {
            rec.count -= 1
            if (rec.count > 0) continue
          }
        }
        const rec = inertOwners.get(child)
        child.removeAttribute('inert')
        const prior = rec ? rec.hidden : hidden
        if (prior == null) child.removeAttribute('aria-hidden')
        else child.setAttribute('aria-hidden', prior)
        inertOwners.delete(child)
      }
      // 若另一个弹层已经接管焦点，旧弹层的 cleanup 不能把它抢回原触发点。
      const active = document.activeElement
      const anotherModalOpen = !!(
        active &&
        active !== document.body &&
        active.closest?.('[role="dialog"], [aria-modal="true"], .modal-panel, .stage-sheet')
      )
      const prevEl = /** @type {any} */ (prev)
      if (!anotherModalOpen && prev && typeof prevEl.focus === 'function' && prev.isConnected) {
        try {
          prevEl.focus({ preventScroll: true })
        } catch (_) {}
      }
    }
  }, [open, ref, manageFocus])
}
