/*
 * 离线缓存——把在线曲目下载到本地曲库。按来源重新解析播放地址（时效签名/登录态都在各音源模块内），再用正确的 Referer
 * 跟随重定向下载到 userData/downloads，返回本地路径交给渲染层以本地曲目入列。
 */
const { shell, dialog } = require('electron')
const crypto = require('crypto')
const path = require('path')
const { dataDir } = require('../data-path.cjs')
const fsp = require('fs').promises
const qqmusic = require('../qqmusic.cjs')
const neteaseSource = require('../netease-source.cjs')
const qishuiSource = require('../qishui-source.cjs')
const lxsource = require('../lxsource.cjs')
const { downloadTo, isCancelledError, cancelledError } = require('../net/downloader.cjs')
const { rememberLocalAudioPath } = require('../net/protocols.cjs')
const trustedPaths = require('./trusted-paths.cjs')

// 最多 3 首并行；下载本体并发，最终重命名仍由 finalizeChain 串行收口。
const MAX_CONCURRENT_DOWNLOADS = 3
let maxConcurrentDownloads = MAX_CONCURRENT_DOWNLOADS
let activeDownloads = 0
const downloadWaiters = []

function setMaxConcurrentDownloads(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return
  maxConcurrentDownloads = Math.max(1, Math.min(MAX_CONCURRENT_DOWNLOADS, Math.round(n)))
  // 调大并发后，排队的任务要立即补上空槽（之前可能因为上限低一直等着）。
  while (activeDownloads < maxConcurrentDownloads) {
    const next = downloadWaiters.shift()
    if (!next) break
    activeDownloads += 1
    next.job.slotAcquired = true
    next.resolve()
  }
}

// 下载目录可由设置覆盖；空值/非法值回落到 userData/downloads。
function resolveDownloadsDir(settings) {
  const custom = String(settings?.downloads?.dir || '').trim()
  if (custom && path.isAbsolute(custom)) return custom
  return path.join(dataDir(), 'downloads')
}
// 进行中的任务表：既用于取消，也用于挡住同一首并发下载。
const downloadJobs = new Map()

function createDownloadJob(id) {
  const job = { id, controller: new AbortController(), state: 'queued', slotAcquired: false }
  downloadJobs.set(id, job)
  return job
}

function acquireDownloadSlot(job) {
  if (activeDownloads < maxConcurrentDownloads) {
    activeDownloads += 1
    job.slotAcquired = true
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => downloadWaiters.push({ job, resolve, reject }))
}

function releaseDownloadSlot() {
  activeDownloads = Math.max(0, activeDownloads - 1)
  while (activeDownloads < maxConcurrentDownloads) {
    const next = downloadWaiters.shift()
    if (!next) break
    activeDownloads += 1
    next.job.slotAcquired = true
    next.resolve()
  }
}

function cancelDownloadJob(id) {
  const job = downloadJobs.get(id)
  if (!job) return false
  try {
    job.controller.abort()
  } catch (_) {}
  job.state = 'cancelled'
  // 还在排队：从等待队列摘掉并让 download-track 立刻返回
  // 已在下载：AbortController 会砍掉请求与写流。
  const index = downloadWaiters.findIndex((item) => item.job === job)
  if (index >= 0) {
    const [item] = downloadWaiters.splice(index, 1)
    item.reject(cancelledError())
  }
  return true
}

// 下载管理只列播放器认识的音频文件，避免把目录里的说明/封面/残留杂项当歌曲。
const AUDIO_EXT_RE = /\.(mp3|m4a|flac|wav|ogg|aac|opus|wma)$/i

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
function pickExt(finalUrl, contentType, source) {
  let ext = ''
  try {
    const m = new URL(finalUrl).pathname.match(/\.([a-zA-Z0-9]{2,5})$/)
    if (m) ext = '.' + m[1].toLowerCase()
  } catch (_) {}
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

function downloadAttemptsFor(source) {
  return DOWNLOAD_MAX_ATTEMPTS[source] || DOWNLOAD_MAX_ATTEMPTS.default
}

function qualityForDownloadAttempt(source, requested, attempt) {
  const chain = DOWNLOAD_QUALITY_FALLBACK[source]?.[requested]
  if (!chain?.length) return requested
  return chain[Math.min(attempt, chain.length - 1)]
}

function isRetryableDownloadError(err) {
  if (isCancelledError(err)) return false
  return !DEFINITIVE_DOWNLOAD_ERROR_RE.test(String(err?.message || err || ''))
}

function waitForDownloadRetry(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancelledError())
      return
    }
    let timer = null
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
      resolve()
    }, ms)
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
  })
}

async function resolveDownloadUrl(track, quality) {
  let res
  if (track.source === 'qq') res = await qqmusic.getPlayUrl(track.mid, quality)
  else if (track.source === 'netease') res = await neteaseSource.getPlayUrl(track.mid, quality)
  else if (track.source === 'qishui') res = await qishuiSource.getPlayUrl(track, quality)
  else if (track.source === 'lx') res = await lxsource.getPlayUrl(track, quality)
  else throw new Error('该来源暂不支持下载')
  if (!res?.ok || !res.url) throw new Error(res?.msg || '无法获取下载地址')
  return res
}

async function downloadTrackHandler(track, quality, onProgress, signal, dirOverride) {
  if (!track || !track.source) throw new Error('曲目信息无效')
  if (!['qq', 'netease', 'qishui', 'lx'].includes(track.source)) {
    throw new Error('该来源暂不支持下载')
  }
  // quality 来自渲染层，必须按来源白名单校验，非法值退回 standard。
  const QUALITY_ALLOWLIST = {
    qq: ['standard', 'high', 'lossless'],
    netease: ['standard', 'higher', 'exhigh', 'lossless'],
    lx: ['standard', 'high', 'lossless'],
    qishui: ['standard', 'high'],
  }
  const allowed = QUALITY_ALLOWLIST[track.source]
  if (allowed && !allowed.includes(quality)) quality = 'standard'
  const dir = dirOverride || path.join(dataDir(), 'downloads')
  await fsp.mkdir(dir, { recursive: true })
  const dirBudget = Math.max(40, 200 - dir.length)
  const base =
    (safeFileName(track.title) + '-' + safeFileName(track.artist))
      .slice(0, dirBudget)
      .replace(/[. ]+$/g, '') || 'audio'
  const maxAttempts = downloadAttemptsFor(track.source)
  let lastErr = null

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal?.aborted) throw cancelledError()
    const attemptQuality = qualityForDownloadAttempt(track.source, quality, attempt)
    // .part 必须唯一：同名曲目并发下载、以及同曲重试都不能共用临时文件。
    const tmp = path.join(
      dir,
      base + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.part',
    )
    try {
      const res = await resolveDownloadUrl(track, attemptQuality)
      if (signal?.aborted) throw cancelledError()
      // 重试会重新从 0 开始写，把上一轮残留的进度条归零，避免 UI 停在 100%。
      if (attempt > 0) onProgress?.({ state: 'active', received: 0, total: 0 })
      const info = await downloadTo(res.url, tmp, 0, onProgress, signal)
      // 下载刚完成、还没进最终重命名时被取消：同样不能把文件塞进曲库。
      if (signal?.aborted) throw cancelledError()
      const ext = pickExt(info.finalUrl, info.contentType, track.source)
      const dest = await finalizeDownload(tmp, dir, base, ext)
      // 下载完成后立即加入 local-audio 白名单，避免“下载成功但播放 403”。
      rememberLocalAudioPath(dest)
      // 汽水可能只给试听文件；调用方可以据此提示，不再把它误当完整版。
      return { ok: true, path: dest, name: path.basename(dest), preview: Boolean(res.preview) }
    } catch (err) {
      lastErr = err
      // 失败/取消时删除 .part 残留，避免下载目录堆积半截文件。
      try {
        await fsp.unlink(tmp)
      } catch (_) {}
      if (signal?.aborted || isCancelledError(err)) throw cancelledError()
      if (!isRetryableDownloadError(err) || attempt + 1 >= maxAttempts) throw err
      await waitForDownloadRetry(DOWNLOAD_RETRY_DELAY_MS, signal)
    }
  }
  throw lastErr || new Error('下载失败')
}

// 同一首/同名曲并发下载时，目标文件名的“已存在就加序号”判断必须串行，否则两个任务会同时选中同一个 dest。下载本体可以并发，这里只锁住最后一步。
/** @type {Promise<unknown>} */
let finalizeChain = Promise.resolve()
function finalizeDownload(tmp, dir, base, ext) {
  const run = finalizeChain.then(() => renameToAvailablePath(tmp, dir, base, ext))
  finalizeChain = run.catch(() => {})
  return run
}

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
    } catch (_) {}
    throw e
  }
  return dest
}

function register(ipcMain, { isMainContentSender, getSettings, getMainWindow }) {
  // 下载与下载管理也统一校验发送者，避免第三方页面/子 frame 触发落盘。
  const allowed = (event) => isMainContentSender(event)
  const currentDir = () => resolveDownloadsDir(getSettings?.())
  // 进程异常退出会留下 .part；启动时只清理超过 24h 的临时文件，不碰另一实例可能仍在写的当前下载。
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
          } catch (_) {}
        }),
    )
  }
  cleanupStaleParts(currentDir()).catch(() => {})
  // 下载本体最多 3 路并行；同名目标的 stat/rename 仍由 finalizeChain 串行收口。
  ipcMain.handle(
    'download-track',
    async (event, /** @type {{ track?: any, quality?: any }} */ { track, quality } = {}) => {
      if (!allowed(event)) return { ok: false, msg: '拒绝未授权的下载调用' }
      setMaxConcurrentDownloads(getSettings?.()?.downloads?.concurrency)
      const jobKey = [
        track?.source || '',
        track?.mid || track?.id || '',
        quality || '',
        track?.key || '',
        track?.title || '',
        currentDir(),
      ].join('\u0000')
      // 不能只用 title 兜底：不同来源/不同音质可能同名，任务会互相覆盖或取消错。
      const id = crypto.createHash('sha1').update(jobKey).digest('hex').slice(0, 20)
      if (downloadJobs.has(id)) return { ok: false, msg: '这首正在下载中' }
      const sender = event.sender
      const job = createDownloadJob(id)
      const sendProgress = (p) => {
        if (!sender || sender.isDestroyed()) return
        try {
          sender.send('download-progress', {
            id,
            state: p?.state || 'active',
            received: Math.max(0, Number(p?.received) || 0),
            total: Math.max(0, Number(p?.total) || 0),
          })
        } catch (_) {}
      }
      sendProgress({ state: 'queued' })
      try {
        await acquireDownloadSlot(job)
        // 排队期间被取消：不要占用刚拿到的槽位，直接返回取消。
        if (job.controller.signal.aborted) throw cancelledError()
        job.state = 'active'
        sendProgress({ state: 'active' })
        const res = await downloadTrackHandler(
          track,
          quality,
          sendProgress,
          job.controller.signal,
          currentDir(),
        )
        sendProgress({ state: 'done', received: 1, total: 1 })
        return res
      } catch (err) {
        if (isCancelledError(err)) return { ok: false, cancelled: true, msg: '已取消下载' }
        return { ok: false, msg: err?.message || '下载失败' }
      } finally {
        if (job.slotAcquired) releaseDownloadSlot()
        downloadJobs.delete(id)
      }
    },
  )

  ipcMain.handle('download-cancel', (event, /** @type {{ id?: any }} */ { id } = {}) => {
    if (!allowed(event)) return { ok: false, msg: '拒绝未授权的取消调用' }
    const jobId = String(id || '')
    if (!jobId) return { ok: false, msg: '缺少下载任务 id' }
    return { ok: cancelDownloadJob(jobId) }
  })

  // 下载管理：列出已下载文件（排除 .part 残留）
  ipcMain.handle('downloads-list', async (event) => {
    if (!allowed(event)) return []
    const dir = currentDir()
    try {
      const names = await fsp.readdir(dir)
      const files = await Promise.all(
        names
          .filter((n) => !n.endsWith('.part') && AUDIO_EXT_RE.test(n))
          .map(async (n) => {
            try {
              const st = await fsp.stat(path.join(dir, n))
              if (!st.isFile()) return null
              return { name: n, path: path.join(dir, n), size: st.size, mtime: st.mtimeMs }
            } catch (_) {
              return null
            }
          }),
      )
      return files.filter(Boolean).sort((a, b) => b.mtime - a.mtime)
    } catch (_) {
      return []
    }
  })
  ipcMain.handle('downloads-open-dir', async (event) => {
    if (!allowed(event)) return { ok: false }
    const dir = currentDir()
    try {
      await fsp.mkdir(dir, { recursive: true })
      await shell.openPath(dir)
      return { ok: true, dir }
    } catch (_) {
      return { ok: false, dir }
    }
  })
  ipcMain.handle('downloads-choose-dir', async (event) => {
    if (!allowed(event)) return { ok: false, canceled: true }
    const win = getMainWindow?.()
    const result = await dialog.showOpenDialog(win && !win.isDestroyed() ? win : null, {
      title: '选择下载目录',
      defaultPath: currentDir(),
      properties: ['openDirectory', 'createDirectory'],
    })
    if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true }
    const dir = path.normalize(result.filePaths[0])
    // 只有对话框选出的目录才会被主进程登记；设置层据此拒绝渲染层注入任意路径。
    trustedPaths.approve(dir)
    return { ok: true, dir }
  })
  ipcMain.handle('downloads-delete', async (event, /** @type {{ filePath?: any }} */ { filePath } = {}) => {
    if (!allowed(event)) return { ok: false, msg: '拒绝未授权的删除调用' }
    const dir = path.resolve(currentDir())
    if (typeof filePath !== 'string') return { ok: false }
    // resolve 后比较父目录，避免大小写/斜杠差异绕过；同时拒绝删除目录本身。
    const resolved = path.resolve(filePath)
    // Windows 路径大小写不敏感，比较时统一 lower-case（其余平台原样比较）。
    const parent =
      process.platform === 'win32' ? path.dirname(resolved).toLowerCase() : path.dirname(resolved)
    const base = process.platform === 'win32' ? dir.toLowerCase() : dir
    if (parent !== base) return { ok: false }
    try {
      const st = await fsp.lstat(resolved)
      if (!st.isFile() && !st.isSymbolicLink()) return { ok: false, msg: '不是普通文件' }
      await fsp.unlink(resolved)
      return { ok: true }
    } catch (e) {
      return { ok: false, msg: '删除失败，文件可能被占用：' + (e?.message || e) }
    }
  })
}

module.exports = {
  register,
  // 导出队列原语供离线测试验证并发/取消，不改变生产 IPC 面。
  MAX_CONCURRENT_DOWNLOADS,
  setMaxConcurrentDownloads,
  resolveDownloadsDir,
  createDownloadJob,
  acquireDownloadSlot,
  releaseDownloadSlot,
  cancelDownloadJob,
  downloadJobs,
  // 下载重试策略导出给离线测试；生产代码只通过 download-track IPC 使用。
  downloadTrackHandler,
  downloadAttemptsFor,
  qualityForDownloadAttempt,
  isRetryableDownloadError,
}
