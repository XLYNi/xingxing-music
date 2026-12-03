/*
 * 侧栏与选中胶囊的指针高光
 *
 * 只写 CSS 变量，不新加元素、不加第二层玻璃：
 * - 胶囊高光跟指针，指针离开胶囊矩形就回中心，避免高光停在旧位置；
 * - 侧栏面光是同一张背景上的第二组高光变量，默认不亮，指针落在侧栏内才点亮，
 *   坐标做 24px 内缩，亮斑不压到 1.5px 的 .glass-rim 上。
 */

/** @param {HTMLElement} face @param {PointerEvent} e */
export function applyFaceLight(face, e) {
  const r = face.getBoundingClientRect()
  const x = e.clientX - r.left
  const y = e.clientY - r.top
  if (x < 0 || y < 0 || x > r.width || y > r.height) {
    face.style.setProperty('--pill-hx', '50%')
    face.style.setProperty('--pill-hy', '50%')
    return
  }
  face.style.setProperty('--pill-hx', ((x / r.width) * 100).toFixed(1) + '%')
  face.style.setProperty('--pill-hy', ((y / r.height) * 100).toFixed(1) + '%')
}

/** @param {HTMLElement} nav @param {PointerEvent} e */
export function applyNavLight(nav, e) {
  const r = nav.getBoundingClientRect()
  const x = e.clientX - r.left
  const y = e.clientY - r.top
  const inside = x >= 0 && y >= 0 && x <= r.width && y <= r.height
  nav.classList.toggle('is-face-lit', inside)
  if (!inside) {
    nav.style.setProperty('--side-hx', '50%')
    nav.style.setProperty('--side-hy', '0%')
    return
  }
  const pad = 24
  const lx = Math.min(Math.max(x, pad), Math.max(pad, r.width - pad))
  const ly = Math.min(Math.max(y, pad), Math.max(pad, r.height - pad))
  nav.style.setProperty('--side-hx', lx.toFixed(1) + 'px')
  nav.style.setProperty('--side-hy', ly.toFixed(1) + 'px')
}
