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
const { errorMessage } = require('../lib/errors.cjs')
const { rememberLocalAudioPath } = require('../net/protocols.cjs')
const trustedPaths = require('./trusted-paths.cjs')

/**
 * @typedef {{
 *   source: string,
 *   mid?: string | number,
 *   id?: string | number,
 *   key?: string,
 *   title?: string,
 *   artist?: string,
 * }} DownloadTrack
 * @typedef {{ state?: string, received?: number, total?: number }} DownloadProgress
 * @typedef {{
 *   id: string,
 *   clientKey: string,
 *   controller: AbortController,
 *   state: string,
 *   slotAcquired: boolean,
 * }} DownloadJob
 * @typedef {{ job: DownloadJob, resolve: () => void, reject: (err: unknown) => void }} DownloadWaiter
 * @typedef {{ downloads?: { dir?: string, concurrency?: number } }} DownloadSettings
 * @typedef {{ url: string, msg?: string, preview?: boolean }} DownloadUrlResult
 * @typedef {{ name: string, path: string, size: number, mtime: number }} DownloadFileRow
 */

// 最多 3 首并行；下载本体并发，最终重命名仍由 finalizeChain 串行收口。
const MAX_CONCURRENT_DOWNLOADS = 3
let maxConcurrentDownloads = MAX_CONCURRENT_DOWNLOADS
let activeDownloads = 0
/** @type {DownloadWaiter[]} */
const downloadWaiters = []

/**
 * @param {unknown} value
 */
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
/**
 * @param {DownloadSettings} [settings]
 */
function resolveDownloadsDir(settings) {
  const custom = String(settings?.downloads?.dir || '').trim()
  if (custom && path.isAbsolute(custom)) return custom
  return path.join(dataDir(), 'downloads')
}
// 进行中的任务表：既用于取消，也用于挡住同一首并发下载。
/** @type {Map<string, DownloadJob>} */
const downloadJobs = new Map()
// 渲染层的曲目键（track.key）→ 任务。渲染层用它归位进度、点取消；
// jobId 是 sha1(来源+mid+音质+key+标题+目录)，只在主进程内部唯一，两边不能混用。
/** @type {Map<string, DownloadJob>} */
const downloadJobsByKey = new Map()

/**
 * @param {string} id
 * @param {string} [clientKey]
 * @returns {DownloadJob}
 */
function createDownloadJob(id, clientKey) {
  const key = String(clientKey || '')
  const job = {
    id,
    clientKey: key,
    controller: new AbortController(),
    state: 'queued',
    slotAcquired: false,
  }
  downloadJobs.set(id, job)
  if (key) downloadJobsByKey.set(key, job)
  return job
}

/**
 * @param {DownloadJob} job
 */
function dropDownloadJob(job) {
  downloadJobs.delete(job.id)
  if (job.clientKey && downloadJobsByKey.get(job.clientKey) === job) {
    downloadJobsByKey.delete(job.clientKey)
  }
}

/**
 * @param {DownloadJob} job
 * @returns {Promise<void>}
 */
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

/**
 * @param {string} id
 */
function cancelDownloadJob(id) {
  // 渲染层可能拿 jobId（sha1）也可能拿 track.key 来取消：两张表都认，
  // 避免“进度条已经对上、取消却找不到任务”的半修状态。
  const job = downloadJobs.get(id) || downloadJobsByKey.get(id)
  if (!job) return false
  try {
    job.controller.abort()
  } catch {}
  job.state = 'cancelled'
  // 还在排队：从等待队列摘掉并让 download-track 立刻返回
  // 已在下载：AbortController 会砍掉请求与写流。
  /** @type {number} */
  const index = downloadWaiters.findIndex((item) => item.job === job)
  if (index >= 0) {
    const [item] = downloadWaiters.splice(index, 1)
    item.reject(cancelledError())
  }
  return true
}

// 下载管理只列播放器认识的音频文件，避免把目录里的说明/封面/残留杂项当歌曲。
const AUDIO_EXT_RE = /\.(mp3|m4a|flac|wav|ogg|aac|opus|wma)$/i

/**
 * @param {string} name
 */
const {
  safeFileName,
  pickExt,
  DOWNLOAD_RETRY_DELAY_MS,
  downloadAttemptsFor,
  qualityForDownloadAttempt,
  isRetryableDownloadError,
  waitForDownloadRetry,
  finalizeDownload,
  cleanupStaleParts,
} = require('./downloads-files.cjs')

/**
 * @param {DownloadTrack} track
 * @param {string} quality
 * @returns {Promise<DownloadUrlResult>}
 */
async function resolveDownloadUrl(track, quality) {
  /** @type {{ ok?: boolean, url?: string, msg?: string, preview?: boolean } | undefined} */
  let res
  if (track.source === 'qq') res = await qqmusic.getPlayUrl(String(track.mid || ''), quality)
  else if (track.source === 'netease') res = await neteaseSource.getPlayUrl(String(track.mid || ''), quality)
  else if (track.source === 'qishui') res = await qishuiSource.getPlayUrl(track, quality)
  else if (track.source === 'lx') res = await lxsource.getPlayUrl(track, quality)
  else throw new Error('该来源暂不支持下载')
  if (!res?.ok || !res.url) throw new Error(res?.msg || '无法获取下载地址')
  return { url: res.url, preview: res.preview, msg: res.msg }
}

/**
 * @param {DownloadTrack} track
 * @param {string} quality
 * @param {((p: DownloadProgress) => void) | undefined} [onProgress]
 * @param {AbortSignal | null} [signal]
 * @param {string} [dirOverride]
 * @returns {Promise<{ ok: true, path: string, name: string, preview: boolean }>}
 */
async function downloadTrackHandler(track, quality, onProgress, signal, dirOverride) {
  if (!track || !track.source) throw new Error('曲目信息无效')
  if (!['qq', 'netease', 'qishui', 'lx'].includes(track.source)) {
    throw new Error('该来源暂不支持下载')
  }
  // quality 来自渲染层，必须按来源白名单校验，非法值退回 standard。
  /** @type {Record<string, string[]>} */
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
    (safeFileName(String(track.title || '')) + '-' + safeFileName(String(track.artist || '')))
      .slice(0, dirBudget)
      .replace(/[. ]+$/g, '') || 'audio'
  const maxAttempts = downloadAttemptsFor(track.source)
  /** @type {unknown} */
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
      const ext = pickExt(info.finalUrl, info.contentType, track.source || '')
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
      } catch {}
      if (signal?.aborted || isCancelledError(err)) throw cancelledError()
      if (!isRetryableDownloadError(err) || attempt + 1 >= maxAttempts) throw err
      await waitForDownloadRetry(DOWNLOAD_RETRY_DELAY_MS, signal)
    }
  }
  throw lastErr || new Error('下载失败')
}

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{
 *   isMainContentSender: (event: import('electron').IpcMainEvent | import('electron').IpcMainInvokeEvent) => boolean,
 *   getSettings?: () => DownloadSettings,
 *   getMainWindow?: () => import('electron').BrowserWindow | null,
 * }} deps
 */
function register(ipcMain, { isMainContentSender, getSettings, getMainWindow }) {
  // 下载与下载管理也统一校验发送者，避免第三方页面/子 frame 触发落盘。
  /** @type {(event: import('electron').IpcMainEvent | import('electron').IpcMainInvokeEvent) => boolean} */
  const allowed = (event) => isMainContentSender(event)
  const currentDir = () => resolveDownloadsDir(getSettings?.())
  // 进程异常退出会留下 .part；启动时只清理超过 24h 的临时文件，不碰另一实例可能仍在写的当前下载。
  /**
   * @param {string} dir
   */
  cleanupStaleParts(currentDir()).catch(() => {})
  // 下载本体最多 3 路并行；同名目标的 stat/rename 仍由 finalizeChain 串行收口。
  ipcMain.handle(
    'download-track',
    async (
      /** @type {import("electron").IpcMainInvokeEvent} */ event,
      /** @type {{ track?: DownloadTrack, quality?: string, clientKey?: string }} */ {
        track,
        quality,
        clientKey,
      } = {},
    ) => {
      if (!allowed(event)) return { ok: false, msg: '拒绝未授权的下载调用' }
      if (!track) return { ok: false, msg: '曲目信息无效' }
      setMaxConcurrentDownloads(getSettings?.()?.downloads?.concurrency)
      // 渲染层自己算的曲目键，原样回传：两边各自推导 key 的兜底链
      // （key → mid → title）并不一致，一旦分叉进度就永远对不上。
      const key = String(clientKey || '')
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
      const job = createDownloadJob(id, key)
      const sendProgress = /** @type {(p: DownloadProgress) => void} */ (
        (p) => {
          if (!sender || sender.isDestroyed()) return
          try {
            sender.send('download-progress', {
              id,
              key,
              state: p?.state || 'active',
              received: Math.max(0, Number(p?.received) || 0),
              total: Math.max(0, Number(p?.total) || 0),
            })
          } catch {}
        }
      )
      sendProgress({ state: 'queued' })
      try {
        await acquireDownloadSlot(job)
        // 排队期间被取消：不要占用刚拿到的槽位，直接返回取消。
        if (job.controller.signal.aborted) throw cancelledError()
        job.state = 'active'
        sendProgress({ state: 'active' })
        const res = await downloadTrackHandler(
          track,
          quality || 'standard',
          sendProgress,
          job.controller.signal,
          currentDir(),
        )
        sendProgress({ state: 'done', received: 1, total: 1 })
        return res
      } catch (err) {
        if (isCancelledError(err)) return { ok: false, cancelled: true, msg: '已取消下载' }
        return { ok: false, msg: errorMessage(err, '下载失败') }
      } finally {
        if (job.slotAcquired) releaseDownloadSlot()
        dropDownloadJob(job)
      }
    },
  )

  ipcMain.handle(
    'download-cancel',
    /** @type {(event: import("electron").IpcMainInvokeEvent, p1: { id?: string }) => unknown} */ (
      (event, { id } = {}) => {
        if (!allowed(event)) return { ok: false, msg: '拒绝未授权的取消调用' }
        const jobId = String(id || '')
        if (!jobId) return { ok: false, msg: '缺少下载任务 id' }
        return { ok: cancelDownloadJob(jobId) }
      }
    ),
  )

  // 下载管理：列出已下载文件（排除 .part 残留）
  ipcMain.handle(
    'downloads-list',
    /** @type {(event: import("electron").IpcMainEvent | import("electron").IpcMainInvokeEvent) => Promise<DownloadFileRow[]>} */ (
      async (event) => {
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
                  /** @type {DownloadFileRow} */
                  const row = { name: n, path: path.join(dir, n), size: st.size, mtime: st.mtimeMs }
                  return row
                } catch {
                  return null
                }
              }),
          )
          return files.filter((f) => f !== null).sort((a, b) => b.mtime - a.mtime)
        } catch {
          return []
        }
      }
    ),
  )
  ipcMain.handle(
    'downloads-open-dir',
    /** @type {(event: import("electron").IpcMainEvent | import("electron").IpcMainInvokeEvent) => Promise<{ ok: boolean, dir?: string }>} */ (
      async (event) => {
        if (!allowed(event)) return { ok: false }
        const dir = currentDir()
        try {
          await fsp.mkdir(dir, { recursive: true })
          await shell.openPath(dir)
          return { ok: true, dir }
        } catch {
          return { ok: false, dir }
        }
      }
    ),
  )
  ipcMain.handle(
    'downloads-choose-dir',
    /** @type {(event: import("electron").IpcMainEvent | import("electron").IpcMainInvokeEvent) => Promise<{ ok: boolean, dir?: string, canceled?: boolean }>} */ (
      async (event) => {
        if (!allowed(event)) return { ok: false, canceled: true }
        const win = getMainWindow?.()
        const options = {
          title: '选择下载目录',
          defaultPath: currentDir(),
          properties: /** @type {Array<'openDirectory' | 'createDirectory'>} */ ([
            'openDirectory',
            'createDirectory',
          ]),
        }
        const result =
          win && !win.isDestroyed()
            ? await dialog.showOpenDialog(win, options)
            : await dialog.showOpenDialog(options)
        if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true }
        const dir = path.normalize(result.filePaths[0])
        // 只有对话框选出的目录才会被主进程登记；设置层据此拒绝渲染层注入任意路径。
        trustedPaths.approve(dir)
        return { ok: true, dir }
      }
    ),
  )
  ipcMain.handle(
    'downloads-delete',
    /** @type {(event: import("electron").IpcMainInvokeEvent, p1: { filePath?: unknown }) => Promise<{ ok: boolean, msg?: string }>} */ (
      async (event, { filePath } = {}) => {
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
          return { ok: false, msg: '删除失败，文件可能被占用：' + errorMessage(e, '未知错误') }
        }
      }
    ),
  )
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
