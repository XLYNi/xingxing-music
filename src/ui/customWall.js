/*
 * 整窗壁纸：内置星野 / 星轨 / 星图，或用户自选图片，也支持动态壁纸：
 * 本地视频、Live Photo（照片 + 视频）或 Wallpaper Engine 工程。
 *
 * 状态存 localStorage；视频与工程文件由主进程持有，这里只存
 * wall-asset / wall-project URL。自定义图保存为压缩 dataURL
 * （长边 ≤ 2048、JPEG 0.86，通常 200–600KB），并记录平均亮度 lum，
 * 用于浅色主题下自动叠加白雾，保证正文可读。内置壁纸共用同一套状态：
 * preset 记录当前选择，src 仅在用户使用自定义图时存在。
 */

import { DEFAULT_WALL_PRESET, wallPresetById } from './wallPresets.js'

const K_SRC = 'xx-wall-src'
const K_LUM = 'xx-wall-lum'
const K_PRESET = 'xx-wall-preset'
const K_VEIL_L = 'xx-wall-veil-light'
const K_VEIL_D = 'xx-wall-veil-dark'
const K_LIVE = 'xx-wall-live'
const MAX_SIDE = 2048
export const MAX_VEIL = 0.72

/** @typedef {'web' | 'live' | 'video'} WallLiveKind */
/** @typedef {{ kind: WallLiveKind, url: string, poster: string | null, title: string, source: 'we' | 'local', lum: number }} WallLive */
/** @typedef {{ src: string | null, preset: string, lum: number, veilLight: number, veilDark: number, live: WallLive | null }} WallState */
/** @typedef {{ img: ImageBitmap | HTMLImageElement, dispose: () => void }} WallImage */

/** @type {WallState | null} */
let state = null
/** @type {Set<(state: WallState) => void>} */
const subs = new Set()

/** @param {unknown} v */
const clampVeil = (v) => {
  const n = Number(v)
  if (!Number.isFinite(n)) return 0
  return Math.min(MAX_VEIL, Math.max(0, n))
}

/* 只接受主进程产出的两种 URL；hostname 必须是 16 位 sha1 token。旧 localStorage 被手改也不会让渲染层去拉外网，结构不对的直接丢弃。 */
const WALL_LIVE_URL = /^wall-(asset|project):\/\/[a-f0-9]{16}\//
/** @param {unknown} v @returns {v is string} */
const isWallLiveUrl = (v) => typeof v === 'string' && WALL_LIVE_URL.test(v)

/** @param {unknown} raw @returns {WallLive | null} */
function sanitizeLive(raw) {
  if (!raw || typeof raw !== 'object') return null
  const value = /** @type {Record<string, unknown>} */ (raw)
  const kind = /** @type {WallLiveKind | null} */ (
    value.kind === 'web' ? 'web' : value.kind === 'live' ? 'live' : value.kind === 'video' ? 'video' : null
  )
  if (!kind || !isWallLiveUrl(value.url)) return null
  const lum = Number(value.lum)
  return {
    kind,
    url: value.url,
    poster: isWallLiveUrl(value.poster) ? value.poster : null,
    title: String(value.title || '动态壁纸').slice(0, 120),
    source: value.source === 'we' ? 'we' : 'local',
    lum: Number.isFinite(lum) ? Math.min(1, Math.max(0, lum)) : 0.4,
  }
}

/* 浅色主题的默认雾量：按图平均亮度算，暗图多提、亮图不提。目标是壁纸亮度落在 ~0.56，再叠面板自身 22% 的膜，正文才压得住。 */
/** @param {number} lum */
export function autoVeil(lum) {
  const L = Math.min(1, Math.max(0, Number(lum) || 0))
  return Math.round(clampVeil(((0.56 - L) / Math.max(0.35, 1 - L)) * 1.25) * 100) / 100
}

/** @returns {WallState} */
function read() {
  let src = null
  let preset = DEFAULT_WALL_PRESET
  let lum = 0.5
  let veilLight = 0
  let veilDark = 0.5
  /** @type {WallLive | null} */
  let live = null
  try {
    // 历史遗留：早期用 CSS 遮罩压暗时留下的键，现在全部收进着色器了，启动清一次
    localStorage.removeItem('xx-wall-dim')
    const savedPreset = localStorage.getItem(K_PRESET)
    preset = wallPresetById(savedPreset || DEFAULT_WALL_PRESET).id
    const presetInfo = wallPresetById(preset)
    lum = presetInfo.lum ?? 0.5
    veilLight = presetInfo.veilLight ?? 0
    veilDark = presetInfo.veilDark ?? 0.5
    src = localStorage.getItem(K_SRC) || null
    const rawLive = localStorage.getItem(K_LIVE)
    if (rawLive) {
      try {
        live = sanitizeLive(JSON.parse(rawLive))
      } catch (_) {
        live = null
      }
    }
    if (live) {
      // 动态壁纸没有静态 src；亮度按素材海报/视频估算，雾量沿用用户对动态壁纸的滑杆。
      src = null
      lum = live.lum
      veilLight = 0.28
      veilDark = 0.5
    }
    // Number(null) === 0，直接 Number(getItem(...)) 会把"键不存在"误判成 0（纯黑），所以先判 null 再转数字，键缺失时老老实实用 0.5 的默认值。
    const raw = localStorage.getItem(K_LUM)
    const l = raw == null ? NaN : Number(raw)
    if (Number.isFinite(l) && l >= 0 && l <= 1) lum = l
    const vl = localStorage.getItem(K_VEIL_L)
    const vd = localStorage.getItem(K_VEIL_D)
    if (vl != null) veilLight = clampVeil(vl)
    if (vd != null) veilDark = clampVeil(vd)
    if (vl == null && (src || live)) veilLight = autoVeil(lum)
  } catch (_) {}
  return { src, preset, lum, veilLight, veilDark, live }
}

/** @returns {WallState} */
export function getWall() {
  if (!state) state = read()
  return /** @type {WallState} */ (state)
}

/** @param {WallState} next */
function commit(next) {
  state = next
  subs.forEach((fn) => {
    try {
      fn(next)
    } catch (_) {}
  })
}

/* 0 表示恢复默认内置壁纸（星野） */
/** @param {string | null} src @param {number} [lum] @returns {WallState} */
export function setWallSrc(src, lum = 0.5) {
  if (!src) return setWallPreset(DEFAULT_WALL_PRESET, true)
  try {
    localStorage.setItem(K_SRC, src)
    localStorage.setItem(K_LUM, String(lum))
    localStorage.setItem(K_VEIL_L, String(autoVeil(lum)))
    localStorage.setItem(K_VEIL_D, '0.5')
    localStorage.removeItem(K_LIVE)
  } catch (e) {
    // 配额炸了：整条退回内置，别留半截脏数据
    try {
      ;[K_SRC, K_LUM, K_VEIL_L, K_VEIL_D, K_LIVE].forEach((k) => localStorage.removeItem(k))
    } catch (_) {}
    throw e
  }
  const next = { ...getWall(), src, lum, veilLight: autoVeil(lum), veilDark: 0.5, live: null }
  commit(next)
  return next
}

/* 选一张内置壁纸：清掉自定义图，保留当前"壁纸透明度"；只有 resetVeil 时（恢复默认）才回落到该壁纸自己的默认透明度。 */
/** @param {string} id @param {boolean} [resetVeil] @returns {WallState} */
export function setWallPreset(id, resetVeil = false) {
  const presetInfo = wallPresetById(id)
  const current = getWall()
  try {
    ;[K_SRC, K_LUM, K_LIVE].forEach((k) => localStorage.removeItem(k))
    localStorage.setItem(K_PRESET, presetInfo.id)
    if (resetVeil) {
      localStorage.removeItem(K_VEIL_L)
      localStorage.removeItem(K_VEIL_D)
    }
  } catch (_) {}
  const next = {
    src: null,
    preset: presetInfo.id,
    lum: presetInfo.lum ?? 0.5,
    veilLight: resetVeil ? (presetInfo.veilLight ?? 0) : current.veilLight,
    veilDark: resetVeil ? (presetInfo.veilDark ?? 0.5) : current.veilDark,
    live: null,
  }
  commit(next)
  return next
}

/*
 * 动态壁纸：asset 由 preload 返回 {kind,url,poster,title,lum,source}。url 已是主进程的 wall-asset / wall-project，不再经过
 * dataURL，避免大视频塞满 localStorage。
 */
/** @param {unknown} asset @returns {WallState} */
export function setWallLive(asset) {
  const clean = sanitizeLive(asset)
  if (!clean) return setWallPreset(DEFAULT_WALL_PRESET, true)
  const veil = autoVeil(clean.lum)
  try {
    localStorage.setItem(K_LIVE, JSON.stringify(clean))
    localStorage.setItem(K_LUM, String(clean.lum))
    localStorage.setItem(K_VEIL_L, String(veil))
    localStorage.setItem(K_VEIL_D, '0.5')
    localStorage.removeItem(K_SRC)
  } catch (e) {
    try {
      localStorage.removeItem(K_LIVE)
    } catch (_) {}
    throw e
  }
  const next = {
    ...getWall(),
    src: null,
    live: clean,
    lum: clean.lum,
    veilLight: veil,
    veilDark: 0.5,
  }
  commit(next)
  return next
}

/** @param {boolean} darkTheme @param {unknown} v @returns {WallState} */
export function setWallVeil(darkTheme, v) {
  const veil = clampVeil(v)
  try {
    localStorage.setItem(darkTheme ? K_VEIL_D : K_VEIL_L, String(veil))
  } catch (_) {}
  const next = darkTheme ? { ...getWall(), veilDark: veil } : { ...getWall(), veilLight: veil }
  commit(next)
  return next
}

/** @param {(state: WallState) => void} fn */
export function subscribeWall(fn) {
  subs.add(fn)
  return () => {
    subs.delete(fn)
  }
}

const MAX_DECODE_SIDE = 12000
const MAX_DECODE_PIXELS = 48 * 1024 * 1024
/** @param {Uint8Array} b @param {number} i */
const readU16 = (b, i) => (b[i] << 8) | b[i + 1]
/** @param {Uint8Array} b @param {number} i */
const readU32 = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]

/* 只读文件头拿像素尺寸：24MB 的 PNG 仍可能是 100MP，createImageBitmap 会按原尺寸解码。在解码前用宽高拦掉，避免用户只被"文件体积"骗过去。 */
/** @param {File} file @returns {Promise<{ w: number, h: number } | null>} */
async function readImageSize(file) {
  const head = new Uint8Array(await file.slice(0, Math.min(file.size, 4 * 1024 * 1024)).arrayBuffer())
  if (head.length < 30) return null
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) {
    return { w: readU32(head, 16), h: readU32(head, 20) }
  }
  if (head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46) {
    return { w: head[6] + (head[7] << 8), h: head[8] + (head[9] << 8) }
  }
  if (
    head[0] === 0x52 &&
    head[1] === 0x49 &&
    head[2] === 0x46 &&
    head[3] === 0x46 &&
    head[8] === 0x57 &&
    head[9] === 0x45 &&
    head[10] === 0x42 &&
    head[11] === 0x50
  ) {
    const chunk = String.fromCharCode(head[12], head[13], head[14], head[15])
    if (chunk === 'VP8X') {
      const w = 1 + head[24] + (head[25] << 8) + (head[26] << 16)
      const h = 1 + head[27] + (head[28] << 8) + (head[29] << 16)
      return { w, h }
    }
    if (chunk === 'VP8L' && head[20] === 0x2f) {
      const bits = head[21] + (head[22] << 8) + (head[23] << 16) + head[24] * 0x1000000
      return { w: 1 + (bits % 0x4000), h: 1 + (Math.floor(bits / 0x4000) % 0x4000) }
    }
    if (chunk === 'VP8 ' && head[23] === 0x9d && head[24] === 0x01 && head[25] === 0x2a) {
      return { w: (head[26] + (head[27] << 8)) % 0x4000, h: (head[28] + (head[29] << 8)) % 0x4000 }
    }
    return null
  }
  if (head[0] === 0xff && head[1] === 0xd8) {
    let i = 2
    while (i + 9 < head.length) {
      if (head[i] !== 0xff) {
        i++
        continue
      }
      let marker = head[i + 1]
      while (marker === 0xff) {
        i++
        marker = head[i + 1]
      }
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2
        continue
      }
      const len = readU16(head, i + 2)
      if (len < 2) break
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        return { w: readU16(head, i + 7), h: readU16(head, i + 5) }
      }
      i += 2 + len
    }
  }
  return null
}

/** @param {File} file @returns {Promise<WallImage>} */
function loadWallImage(file) {
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(file, { imageOrientation: 'from-image' })
      .then((bmp) => ({ img: bmp, dispose: () => bmp.close?.() }))
      .catch(() => loadLegacyImage(file))
  }
  return loadLegacyImage(file)
}
/** @param {File} file @returns {Promise<WallImage>} */
function loadLegacyImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => resolve({ img, dispose: () => URL.revokeObjectURL(url) })
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('图片读不出来'))
    }
    img.src = url
  })
}

/*
 * 读文件 → 先按文件头拦超大像素 → 等比缩到长边 2048 → JPEG，同时算平均亮度。走 createImageBitmap({imageOrientation:'from-image'}) 是为了吃
 * EXIF 方向：手机竖拍的照片带 Orientation 标签，不解析的话会横躺着进壁纸。
 */
/** @param {File} file @returns {Promise<{ dataUrl: string, lum: number }>} */
export async function fileToWallDataUrl(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error('不是图片')
  if (file.size > 24 * 1024 * 1024) throw new Error('图片超过 24MB，请先压缩后再选')
  const size = await readImageSize(file).catch(() => null)
  if (size && (size.w > MAX_DECODE_SIDE || size.h > MAX_DECODE_SIDE || size.w * size.h > MAX_DECODE_PIXELS)) {
    throw new Error('图片像素过大，请先缩小到 4K 以内再选')
  }

  const { img, dispose } = await loadWallImage(file)
  try {
    if (!img.width || !img.height) throw new Error('图片读不出来')
    const draw = (/** @type {number} */ maxSide, /** @type {number} */ quality) => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height))
      const w = Math.max(1, Math.round(img.width * scale))
      const h = Math.max(1, Math.round(img.height * scale))
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const ctx = c.getContext('2d')
      if (!ctx) throw new Error('画布不可用')
      ctx.drawImage(img, 0, 0, w, h)
      return { c, ctx, data: c.toDataURL('image/jpeg', quality) }
    }
    let out = draw(MAX_SIDE, 0.86)
    if (out.data.length > 3_200_000) out = draw(MAX_SIDE, 0.74)
    if (out.data.length > 3_200_000) out = draw(1280, 0.72)
    // 平均亮度：缩到 64 宽的缩略图上取，别在 2048 图上来回扫
    const t = document.createElement('canvas')
    t.width = 64
    t.height = Math.max(1, Math.round((64 * img.height) / img.width))
    const tc = t.getContext('2d')
    if (!tc) throw new Error('画布不可用')
    tc.drawImage(out.c, 0, 0, t.width, t.height)
    const px = tc.getImageData(0, 0, t.width, t.height).data
    let sum = 0
    for (let i = 0; i < px.length; i += 4) {
      sum += (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]) / 255
    }
    return { dataUrl: out.data, lum: sum / (px.length / 4) }
  } finally {
    /*
     * 必须在 drawImage 之后才释放：ImageBitmap 被 close 后再画会抛
     * "image source is detached"（旧代码把 revoke 放在绘制前，等于每条自定义壁纸都先失败一次再回落）。
     */
    try {
      dispose?.()
    } catch {
      /* 释放失败不影响结果 */
    }
  }
}
