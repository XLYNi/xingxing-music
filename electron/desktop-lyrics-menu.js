// 桌面歌词设置菜单：独立浮窗里的四行主菜单 + 三个二级页。所有改动都写回主进程的桌面歌词偏好。
// 用块级作用域包住：这个脚本和歌词窗脚本一样是普通 <script>，避免 byId 之类的顶层名与其它脚本在类型检查里重名。
{
  const menuApi = window.lyricsMenuAPI
  /** @type {DesktopLyricsPrefs} */
  let prefs = { fontLevel: 0, scale: 1, layout: 'double', palette: 'dusk', pin: true, locked: false }
  /** @type {'main'|'color'|'style'|'actions'} */
  let page = 'main'
  let fitTimer = /** @type {ReturnType<typeof setTimeout> | null} */ (null)

  /** @param {string} id @returns {HTMLElement} */
  const byId = (id) => /** @type {HTMLElement} */ (document.getElementById(id))
  const fontDown = /** @type {HTMLButtonElement} */ (byId('fontDown'))
  const fontUp = /** @type {HTMLButtonElement} */ (byId('fontUp'))
  const scaleDown = /** @type {HTMLButtonElement} */ (byId('scaleDown'))
  const scaleUp = /** @type {HTMLButtonElement} */ (byId('scaleUp'))
  const scaleValue = byId('scaleValue')
  const pinRow = byId('pinRow')
  const lockRow = byId('lockRow')
  const closeLyrics = byId('closeLyrics')
  const card = byId('card')

  /** @param {number} n */
  function clampFont(n) {
    return Math.max(-2, Math.min(4, Math.round(n)))
  }

  /** @param {number} n */
  function clampScale(n) {
    return Math.round(Math.max(0.7, Math.min(2, n)) * 100) / 100
  }

  /** 尺寸由内容决定；主进程只挪菜单浮窗，不碰歌词窗。 */
  function fit() {
    if (fitTimer) clearTimeout(fitTimer)
    fitTimer = setTimeout(() => {
      fitTimer = null
      const w = Math.ceil(card.offsetWidth) + 16
      const h = Math.ceil(card.offsetHeight) + 16
      menuApi?.fit?.({ width: w, height: h })
    }, 0)
  }

  function render() {
    fontDown.disabled = Number(prefs.fontLevel) <= -2
    fontUp.disabled = Number(prefs.fontLevel) >= 4
    scaleValue.textContent = Math.round((Number(prefs.scale) || 1) * 100) + '%'
    scaleDown.disabled = Number(prefs.scale) <= 0.7
    scaleUp.disabled = Number(prefs.scale) >= 2
    for (const el of document.querySelectorAll('[data-palette]')) {
      el.setAttribute('aria-pressed', el.getAttribute('data-palette') === prefs.palette ? 'true' : 'false')
    }
    for (const el of document.querySelectorAll('[data-layout]')) {
      el.setAttribute('aria-pressed', el.getAttribute('data-layout') === prefs.layout ? 'true' : 'false')
    }
    pinRow.setAttribute('aria-pressed', prefs.pin === false ? 'false' : 'true')
    lockRow.setAttribute('aria-pressed', prefs.locked ? 'true' : 'false')
    fit()
  }

  /** @param {DesktopLyricsPrefs} patch */
  async function patch(patch) {
    try {
      const r = await menuApi?.setSettings?.(patch)
      if (r && r.ok !== false && r.lyrics) {
        prefs = { ...prefs, ...r.lyrics }
        render()
      }
    } catch {
      // 写设置失败时保持原状态，菜单不装成已生效
    }
  }

  /** @param {string} next */
  function showPage(next) {
    page = /** @type {'main'|'color'|'style'|'actions'} */ (next)
    for (const el of document.querySelectorAll('.page')) {
      ;/** @type {HTMLElement} */ (el).hidden = el.id !== 'page-' + page
    }
    fit()
    const first = /** @type {HTMLElement | null} */ (
      document.querySelector('#page-' + page + ' .back, #page-' + page + ' .row')
    )
    first?.focus()
  }

  fontDown.addEventListener('click', () => patch({ fontLevel: clampFont(Number(prefs.fontLevel) - 1) }))
  fontUp.addEventListener('click', () => patch({ fontLevel: clampFont(Number(prefs.fontLevel) + 1) }))
  scaleDown.addEventListener('click', () => patch({ scale: clampScale(Number(prefs.scale) - 0.05) }))
  scaleUp.addEventListener('click', () => patch({ scale: clampScale(Number(prefs.scale) + 0.05) }))

  for (const el of document.querySelectorAll('[data-page]')) {
    el.addEventListener('click', () => showPage(String(el.getAttribute('data-page'))))
  }
  for (const el of document.querySelectorAll('[data-back]')) {
    el.addEventListener('click', () => showPage('main'))
  }
  for (const el of document.querySelectorAll('[data-palette]')) {
    el.addEventListener('click', () => patch({ palette: String(el.getAttribute('data-palette')) }))
  }
  for (const el of document.querySelectorAll('[data-layout]')) {
    el.addEventListener('click', () => patch({ layout: String(el.getAttribute('data-layout')) }))
  }
  pinRow.addEventListener('click', () => patch({ pin: prefs.pin === false }))
  lockRow.addEventListener('click', async () => {
    await patch({ locked: true })
    menuApi?.close?.()
  })
  closeLyrics.addEventListener('click', () => menuApi?.closeLyrics?.())

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    if (page !== 'main') showPage('main')
    else menuApi?.close?.()
  })
  // 点卡片外的透明阴影区收起菜单。
  byId('wrap').addEventListener('pointerdown', (e) => {
    if (e.target === byId('wrap')) menuApi?.close?.()
  })

  new ResizeObserver(fit).observe(card)

  async function init() {
    try {
      const r = await menuApi?.getSettings?.()
      if (r && r.ok !== false && r.lyrics) prefs = { ...prefs, ...r.lyrics }
    } catch {
      // 预览环境没有主进程设置时用默认值
    }
    render()
  }
  menuApi?.onSettings?.((next) => {
    if (!next || typeof next !== 'object') return
    prefs = { ...prefs, ...next }
    render()
  })
  void init()
}
