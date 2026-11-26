/* 自定义整窗背景：存在 localStorage，Wall / 设置页共用同一份状态。
   存的是压过的 dataURL（长边 ≤ 2048、JPEG 0.86），一般 200~600KB。
   另外存一个平均亮度 lum，用来在浅色主题下自动配一层白雾 ——
   深色照片压在浅色主题里，正文（深灰）会直接沉进背景，必须提雾才读得清。 */

const K_SRC = 'xx-wall-src'
const K_LUM = 'xx-wall-lum'
const K_VEIL_L = 'xx-wall-veil-light'
const K_VEIL_D = 'xx-wall-veil-dark'
const K_INK = 'xx-wall-ink'
const MAX_SIDE = 2048
export const MAX_VEIL = 0.72

let state = null
const subs = new Set()

const clampVeil = (v) => {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.min(MAX_VEIL, Math.max(0, n))
}

/* 浅色主题的默认雾量：按图平均亮度算，暗图多提、亮图不提。
   目标是壁纸亮度落在 ~0.56，再叠面板自身 22% 的膜，正文才压得住。 */
export function autoVeil(lum) {
  const L = Math.min(1, Math.max(0, Number(lum) || 0))
  return Math.round(clampVeil((0.56 - L) / Math.max(0.35, 1 - L) * 1.25) * 100) / 100
}

function read() {
  let src = null
  let lum = 0.5
  let veilLight = 0
  let veilDark = 0.5
  let ink = 'auto' // auto | light | dark：'auto' 按亮度自己判，另两个是手动强制
  try {
    // 历史遗留：早期用 CSS 遮罩压暗时留下的键，现在全部收进着色器了，启动清一次
    localStorage.removeItem('xx-wall-dim')
    src = localStorage.getItem(K_SRC) || null
    // Number(null) === 0，直接 Number(getItem(...)) 会把"键不存在"误判成 0（纯黑），
    // 所以先判 null 再转数字，键缺失时老老实实用 0.5 的默认值。
    const raw = localStorage.getItem(K_LUM)
    const l = raw == null ? NaN : Number(raw)
    if (Number.isFinite(l) && l >= 0 && l <= 1) lum = l
    const vl = localStorage.getItem(K_VEIL_L)
    const vd = localStorage.getItem(K_VEIL_D)
    if (vl != null) veilLight = clampVeil(vl)
    if (vd != null) veilDark = clampVeil(vd)
    if (vl == null && src) veilLight = autoVeil(lum)
    const inkPref = localStorage.getItem(K_INK)
    if (inkPref === 'light' || inkPref === 'dark') ink = inkPref
  } catch (_) {}
  return { src, lum, veilLight, veilDark, ink }
}

export function getWall() {
  if (!state) state = read()
  return state
}

function commit(next) {
  state = next
  subs.forEach((fn) => {
    try { fn(state) } catch (_) {}
  })
}

/* 0 表示恢复内置壁纸 */
export function setWallSrc(src, lum = 0.5) {
  try {
    if (src) {
      localStorage.setItem(K_SRC, src)
      localStorage.setItem(K_LUM, String(lum))
      localStorage.setItem(K_VEIL_L, String(autoVeil(lum)))
      localStorage.setItem(K_VEIL_D, '0.5')
    } else {
      const staleKeys = [K_SRC, K_LUM, K_VEIL_L, K_VEIL_D, K_INK]
      staleKeys.forEach((k) => localStorage.removeItem(k))
    }
  } catch (e) {
    // 配额炸了：整条退回内置，别留半截脏数据
    try { [K_SRC, K_LUM, K_VEIL_L, K_VEIL_D, K_INK].forEach((k) => localStorage.removeItem(k)) } catch (_) {}
    throw e
  }
  const next = src ? read() : { src: null, lum: 0.5, veilLight: 0, veilDark: 0.5, ink: 'auto' }
  commit(next)
  return next
}

export function setWallInk(mode) {
  const m = mode === 'light' || mode === 'dark' ? mode : 'auto'
  try {
    if (m === 'auto') localStorage.removeItem(K_INK)
    else localStorage.setItem(K_INK, m)
  } catch (_) {}
  const next = { ...getWall(), ink: m }
  commit(next)
  return next
}

export function setWallVeil(darkTheme, v) {
  const veil = clampVeil(v)
  try { localStorage.setItem(darkTheme ? K_VEIL_D : K_VEIL_L, String(veil)) } catch (_) {}
  const next = darkTheme ? { ...getWall(), veilDark: veil } : { ...getWall(), veilLight: veil }
  commit(next)
  return next
}

export function subscribeWall(fn) {
  subs.add(fn)
  return () => { subs.delete(fn) }
}

/* 正文该用深字还是浅字（"反色"）。
   判断的不是壁纸本身，而是"字真正压在哪一层"：
   壁纸 → 色罩 → 面板自身的膜。浅色主题那层膜是 22% 白，
   所以面板亮度 P = 0.78·Le + 0.22。P 掉到 0.46 以下时深字已经糊了，
   这时候把整套 token 翻成深色版（浅字 + 暗面板），比硬加雾更省图。 */
export function inkFor(state, dark) {
  if (dark) return 'light'
  if (!state?.src) return 'dark'
  if (state.ink === 'light' || state.ink === 'dark') return state.ink
  const L = Math.min(1, Math.max(0, state.lum))
  const veil = state.veilLight
  const le = L * (1 - veil) + veil
  const panel = le * 0.78 + 0.22
  return panel < 0.46 ? 'light' : 'dark'
}

/* 读文件 → 等比缩到长边 2048 → JPEG，同时算平均亮度。
   走 createImageBitmap({imageOrientation:'from-image'}) 是为了吃 EXIF 方向：
   手机竖拍的照片带 Orientation 标签，不解析的话会横躺着进壁纸。 */
export function fileToWallDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) { reject(new Error('不是图片')); return }

    const finish = (img, dispose) => {
      try {
        if (!img.width || !img.height) { reject(new Error('图片读不出来')); return }
        const draw = (maxSide, quality) => {
          const scale = Math.min(1, maxSide / Math.max(img.width, img.height))
          const w = Math.max(1, Math.round(img.width * scale))
          const h = Math.max(1, Math.round(img.height * scale))
          const c = document.createElement('canvas')
          c.width = w
          c.height = h
          const ctx = c.getContext('2d')
          ctx.drawImage(img, 0, 0, w, h)
          return { c, ctx, data: c.toDataURL('image/jpeg', quality) }
        }
        let out = draw(MAX_SIDE, 0.86)
        if (out.data.length > 3_200_000) out = draw(MAX_SIDE, 0.74)
        if (out.data.length > 3_200_000) out = draw(1280, 0.72)
        // 平均亮度：缩到 64 宽的缩略图上取，别在 2048 图上来回扫
        const t = document.createElement('canvas')
        t.width = 64
        t.height = Math.max(1, Math.round(64 * img.height / img.width))
        const tc = t.getContext('2d')
        tc.drawImage(out.c, 0, 0, t.width, t.height)
        const px = tc.getImageData(0, 0, t.width, t.height).data
        let sum = 0
        for (let i = 0; i < px.length; i += 4) {
          sum += (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]) / 255
        }
        resolve({ dataUrl: out.data, lum: sum / (px.length / 4) })
      } catch (e) {
        reject(e)
      } finally {
        /* 必须在 drawImage 之后才释放：ImageBitmap 被 close() 后再画会抛
           "image source is detached"（旧代码把 revoke 放在绘制前，等于每条自定义壁纸都先失败一次再回落）。 */
        try { dispose?.() } catch { /* 释放失败不影响结果 */ }
      }
    }

    const legacy = () => {
      const url = URL.createObjectURL(file)
      const img = new Image()
      img.onload = () => finish(img, () => URL.revokeObjectURL(url))
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片读不出来')) }
      img.src = url
    }

    if (typeof createImageBitmap === 'function') {
      createImageBitmap(file, { imageOrientation: 'from-image' })
        .then((bmp) => finish(bmp, () => bmp.close?.()))
        .catch(legacy)   // 老的 JPEG/HEIC 之类解不了就退回最普通的 <img>
    } else {
      legacy()
    }
  })
}
