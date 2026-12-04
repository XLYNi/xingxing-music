/* 下载文件落盘辅助：命名、扩展名、重试档位、临时文件串行收口与残留清理。
 * 只做纯文件/错误分类，不持有下载队列；队列仍在 downloads.cjs。 */
const path = require('path')
const fsp = require('fs').promises
const { isCancelledError, cancelledError } = require('../net/downloader.cjs')
const { errorMessage } = require('../lib/errors.cjs')
/**
 * @param {string} name
 */
function safeFileName(name) {
  let s = String(name || 'audio')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '') // Windows 不接受结尾的点/空格
    .slice(0, 80)
  // 控制字符（含路径里可能混入的换行/制表）替换掉：不用正则字符类，避免 lint 的 no-control-regex
  s = Array.from(s)
    .map((ch) => (ch.charCodeAt(0) < 32 ? '_' : ch))
    .join('')
  if (!s) s = 'audio'
  // Windows 设备保留名（CON/PRN/AUX/NUL/COM1-9/LPT1-9）即便带扩展名也不可创建
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(s)) s = '_' + s
  return s
}

// 扩展名不能硬编码 .mp3——QQ/汽水实际多为 m4a。按最终下载地址路径、
// Content-Type、音源默认三级推断，避免下载后文件扩展名与实际编码不符。
/**
 * @param {unknown} finalUrl
 * @param {unknown} contentType
 * @param {string} source
 */
function pickExt(finalUrl, contentType, source) {
  let ext = ''
  try {
    const m = new URL(String(finalUrl)).pathname.match(/\.([a-zA-Z0-9]{2,5})$/)
    if (m) ext = '.' + m[1].toLowerCase()
  } catch {}
  const known = ['.mp3', '.m4a', '.flac', '.wav', '.ogg', '.aac', '.opus', '.wma']
  if (!known.includes(ext)) {
    const ct = String(contentType || '').toLowerCase()
    if (ct.includes('flac')) ext = '.flac'
    else if (ct.includes('wav')) ext = '.wav'
    else if (ct.includes('ogg')) ext = '.ogg'
    else if (ct.includes('mp4') || ct.includes('m4a') || ct.includes('aac')) ext = '.m4a'
    else if (ct.includes('mpeg') || ct.includes('mp3')) ext = '.mp3'
    else ext = source === 'netease' ? '.mp3' : '.m4a'
  }
  return ext
}

// 下载和播放共用同一套“能成功就不要失败”的取向：第一次按用户档位，失败后重新取流并逐档回退；汽水坏边缘节点比例高，给到与播放一致的 7 次。
// 注意：这里只做同源重试，不跨平台换歌，避免下载到“同名但不是这首”的音频。
const DOWNLOAD_MAX_ATTEMPTS = { qishui: 7, default: 5 }
const DOWNLOAD_RETRY_DELAY_MS = 300
const DOWNLOAD_QUALITY_FALLBACK = {
  qq: {
    lossless: ['lossless', 'high', 'standard'],
    high: ['high', 'standard', 'standard'],
    standard: ['standard', 'standard', 'standard'],
  },
  netease: {
    lossless: ['lossless', 'exhigh', 'standard'],
    exhigh: ['exhigh', 'higher', 'standard'],
    higher: ['higher', 'standard', 'standard'],
    standard: ['standard', 'standard', 'standard'],
  },
  lx: {
    lossless: ['lossless', 'high', 'standard'],
    high: ['high', 'standard', 'standard'],
    standard: ['standard', 'standard', 'standard'],
  },
  qishui: {
    high: ['high', 'standard', 'standard'],
    standard: ['standard', 'standard', 'standard'],
  },
}
// 这些是业务结论，重试不会变化；命中就立即失败，避免把“无版权”拖成 5 次空转。
const DEFINITIVE_DOWNLOAD_ERROR_RE =
  /暂无可播放音源|无版权|需要登录|请先登录|不支持平台|该来源暂不支持|缺少文件路径|缺少可用|重命名|ENOSPC|EACCES|EPERM|EROFS|磁盘空间|落雪聚合只接受完整音频|试听片段/

/**
 * @param {string} source
 * @returns {number}
 */
function downloadAttemptsFor(source) {
  return (
    /** @type {Record<string, number>} */ (DOWNLOAD_MAX_ATTEMPTS)[source] || DOWNLOAD_MAX_ATTEMPTS.default
  )
}

/**
 * @param {string} source
 * @param {string} requested
 * @param {number} attempt
 * @returns {string}
 */
function qualityForDownloadAttempt(source, requested, attempt) {
  const chain = /** @type {Record<string, Record<string, string[]>>} */ (DOWNLOAD_QUALITY_FALLBACK)[source]?.[
    requested
  ]
  if (!chain?.length) return requested
  return chain[Math.min(attempt, chain.length - 1)]
}

/**
 * @param {unknown} err
 * @returns {boolean}
 */
function isRetryableDownloadError(err) {
  if (isCancelledError(err)) return false
  return !DEFINITIVE_DOWNLOAD_ERROR_RE.test(errorMessage(err))
}

/**
 * @param {number} ms
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<void>}
 */
function waitForDownloadRetry(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancelledError())
      return
    }
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null
    /** @type {() => void} */
    const onAbort = () => {
      if (timer) clearTimeout(timer)
      cleanup()
      reject(cancelledError())
    }
    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort)
    }
    timer = setTimeout(() => {
      cleanup()
      resolve(undefined)
    }, ms)
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
  })
}
// 同一首/同名曲并发下载时，目标文件名的“已存在就加序号”判断必须串行，否则两个任务会同时选中同一个 dest。下载本体可以并发，这里只锁住最后一步。
/** @type {Promise<unknown>} */
let finalizeChain = Promise.resolve()
/**
 * @param {string} tmp
 * @param {string} dir
 * @param {string} base
 * @param {string} ext
 * @returns {Promise<string>}
 */
function finalizeDownload(tmp, dir, base, ext) {
  const run = finalizeChain.then(() => renameToAvailablePath(tmp, dir, base, ext))
  finalizeChain = run.catch(() => {})
  return run
}

/**
 * @param {string} tmp
 * @param {string} dir
 * @param {string} base
 * @param {string} ext
 * @returns {Promise<string>}
 */
async function renameToAvailablePath(tmp, dir, base, ext) {
  let dest = path.join(dir, base + ext)
  if (await fsp.stat(dest).catch(() => null)) {
    let moved = false
    for (let n = 2; n <= 99; n++) {
      const cand = path.join(dir, `${base} (${n})${ext}`)
      if (!(await fsp.stat(cand).catch(() => null))) {
        dest = cand
        moved = true
        break
      }
    }
    if (!moved) dest = path.join(dir, `${base}-${Date.now()}${ext}`)
  }
  try {
    await fsp.rename(tmp, dest)
  } catch (e) {
    // 重命名失败（目标被占用/权限）时 .part 不能留在下载目录里。
    try {
      await fsp.unlink(tmp)
    } catch {}
    throw e
  }
  return dest
}
/**
 * @param {string} dir
 */
async function cleanupStaleParts(dir) {
  let names = []
  try {
    names = await fsp.readdir(dir)
  } catch {
    return
  }
  const cutoff = Date.now() - 24 * 60 * 60 * 1000
  await Promise.all(
    names
      .filter((name) => name.endsWith('.part'))
      .map(async (name) => {
        const full = path.join(dir, name)
        try {
          const st = await fsp.stat(full)
          if (st.isFile() && st.mtimeMs < cutoff) await fsp.unlink(full)
        } catch {}
      }),
  )
}
module.exports = {
  safeFileName,
  pickExt,
  DOWNLOAD_RETRY_DELAY_MS,
  downloadAttemptsFor,
  qualityForDownloadAttempt,
  isRetryableDownloadError,
  waitForDownloadRetry,
  finalizeDownload,
  cleanupStaleParts,
}
