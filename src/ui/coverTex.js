/* 封面 → WebGL 纹理用的小画布。
   在线封面（QQ/网易云 CDN）不带 ACAO 响应头，渲染进程直接 new Image() 也不能
   当纹理用，所以先请主进程取一次、转成 data URL 回来（同源数据，随便用）。
   再按窗口比例做 cover 裁切、缩到 ~180px 宽——小图 + 双线性放大 = 天然强模糊。 */

const cache = new Map()
const MAX_CACHE = 48

export async function coverCanvas(url, aspect) {
  if (!url || typeof url !== 'string') return null
  const a = Math.max(0.35, Math.min(4, Number(aspect) || 1.6))
  const key = url + '|' + a.toFixed(2)
  if (cache.has(key)) return cache.get(key)

  const job = (async () => {
    let src = url
    // 相对/本地路径（file://、blob:、data:）不需要也不该走主进程
    if (/^https?:\/\//i.test(url) && typeof window.electronAPI?.imageDataUrl === 'function') {
      try {
        const dataUrl = await window.electronAPI.imageDataUrl(url)
        if (dataUrl) src = dataUrl
      } catch { /* 取不到就退回直连，失败算没有封面 */ }
    }

    const img = await new Promise((resolve) => {
      const i = new Image()
      i.decoding = 'async'
      i.onload = () => resolve(i)
      i.onerror = () => resolve(null)
      i.src = src
    })
    if (!img || !img.width || !img.height) return null

    const W = 180
    const H = Math.max(1, Math.round(W / a))
    const c = document.createElement('canvas')
    c.width = W
    c.height = H
    const g = c.getContext('2d')
    if (!g) return null
    const s = Math.max(W / img.width, H / img.height)
    const dw = img.width * s
    const dh = img.height * s
    g.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh)
    return c
  })().catch(() => null)

  if (cache.size >= MAX_CACHE) cache.clear()
  cache.set(key, job)
  return job
}

/* 建一张占位纹理（1×1 白），保证 u_tex 永远有绑定，不用在 shader 里判空 */
export function createCoverTexture(gl) {
  const tex = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]))
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return tex
}

export function uploadCover(gl, tex, canvas) {
  if (!tex) return false
  gl.bindTexture(gl.TEXTURE_2D, tex)
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
  if (canvas) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
    return true
  }
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]))
  return false
}
