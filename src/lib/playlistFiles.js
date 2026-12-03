/*
 * 歌单文件读写
 *
 * 封面先缩到 600px、JPEG 0.82，避免一张 10MB 原图把歌单 JSON 撑大；
 * 导出只负责生成与触发下载，toast 文案留在页面。
 */
/** @param {File} file @returns {Promise<string>} */
export function readCoverImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取图片失败'))
    reader.onload = () => {
      const img = new Image()
      img.onerror = () => reject(new Error('图片格式不支持'))
      img.onload = () => {
        const max = 600
        const scale = Math.min(1, max / Math.max(img.width || 1, img.height || 1))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(img.width * scale))
        canvas.height = Math.max(1, Math.round(img.height * scale))
        const ctx = canvas.getContext('2d')
        if (!ctx) return reject(new Error('无法处理图片'))
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
        resolve(canvas.toDataURL('image/jpeg', 0.82))
      }
      img.src = String(reader.result || '')
    }
    reader.readAsDataURL(file)
  })
}

/** @param {{ name: string, cover?: string, tracks: unknown[] }} playlist */
export function playlistExportPayload(playlist) {
  return {
    version: 1,
    name: playlist.name,
    cover: playlist.cover || '',
    exportedAt: new Date().toISOString(),
    tracks: playlist.tracks,
  }
}

/** @param {{ name: string, cover?: string, tracks: unknown[] }} playlist */
export function downloadPlaylistJson(playlist) {
  const payload = playlistExportPayload(playlist)
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${String(playlist.name || '歌单').replace(/[\\/:*?"<>|]/g, '_')}.json`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
