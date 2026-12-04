// 本地曲库元数据解析（主进程）：music-metadata + 中文编码兜底 + 拼音索引
// 只做“读文件 → 可展示字段”，不改 v2 的 key / 队列 / 播放内核。
// music-metadata 13 是 ESM-only，这里用动态 import；其余依赖保持 CJS。
const fs = require('fs')
const path = require('path')
const { withTimeout } = require('./lib/with-timeout.cjs')
const textUtils = require('./audio-metadata-text.cjs')
const {
  cleanTitle,
  splitArtists,
  normalizeAlbumArtist,
  buildPinyinIndex,
  parseNameFromFilename,
  repairMojibake,
  createDetectCache,
  fallbackFileInfo,
} = textUtils

/** @typedef {import('./audio-metadata-text.cjs').AudioFileInfo} AudioFileInfo */

/** @type {Promise<typeof import('music-metadata')> | null} */
let metadataModulePromise = null
const METADATA_IMPORT_TIMEOUT_MS = 10000
function loadMetadataModule() {
  if (!metadataModulePromise) {
    // 动态 import 卡住时不能让整批导入无限等待；超时清缓存，下次导入重试。
    metadataModulePromise = withTimeout(
      import('music-metadata'),
      METADATA_IMPORT_TIMEOUT_MS,
      'music-metadata 加载超时',
    ).catch((err) => {
      metadataModulePromise = null
      throw err
    })
  }
  return metadataModulePromise
}

/** 解析单个音频文件；任何读取/解析失败都降级为文件名信息，不阻断整批导入 */
const PARSE_TIMEOUT_MS = 8000
const DURATION_TIMEOUT_MS = 3000
/**
 * @param {string} label
 */
function timeoutError(label) {
  return Object.assign(new Error(label + ' 超时'), { code: 'ETIMEDOUT' })
}

/*
 * parseFile 的超时只是 Promise.race，底层仍会继续读文件；大曲库连续超时
 * 会留下看不见的 I/O。这里改用可被 AbortController 取消的流式解析：超时时 abort 读流，parseStream 随之中断。少数需要随机访问的容器
 * （如 moov 在尾部的 MP4）不支持流式解析，单独回退到 parseFile。
 */
/**
 * @param {typeof import('music-metadata')} mm
 * @param {string} file
 * @param {import('music-metadata').IOptions} options
 * @param {number} ms
 * @param {string} label
 * @returns {Promise<import('music-metadata').IAudioMetadata>}
 */
async function parseMetaWithTimeout(mm, file, options, ms, label) {
  const controller = new AbortController()
  const stream = fs.createReadStream(file, { signal: controller.signal })
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(timeoutError(label))
    }, ms)
  })
  try {
    return await Promise.race([mm.parseStream(stream, undefined, options), timeout])
  } catch (err) {
    if (err instanceof Error && /** @type {{ code?: string }} */ (err).code === 'ETIMEDOUT') throw err
    // 流式解析失败：先停掉本轮计时器与读流，再走随机访问解析，避免两个句柄同时读同一文件，也避免旧计时器在回退期间再 abort 一次。
    clearTimeout(timer)
    stream.destroy()
    return withTimeout(mm.parseFile(file, options), ms, label + ' 超时')
  } finally {
    clearTimeout(timer)
    stream.destroy()
  }
}

/**
 * @param {string} file
 * @returns {Promise<AudioFileInfo>}
 */
async function parseAudioFile(file) {
  // null/非字符串不是“坏标签”，而是调用方数据坏了；先降级为文件占位，不能让 path.basename 在这里抛 TypeError 穿透到批量导入。
  if (typeof file !== 'string' || !file) return fallbackFileInfo(file)
  const name = path.basename(file)
  const fallback = parseNameFromFilename(name)
  /** @type {import('fs').Stats | null} */
  let stat = null
  /** @type {import('music-metadata').IAudioMetadata | null} */
  let meta = null
  try {
    stat = await fs.promises.stat(file)
  } catch {
    // 文件不存在时仍然返回文件名信息，由渲染层/播放器报路径失效
  }
  try {
    const mm = await loadMetadataModule()
    // 第一遍只读头。这样 CBR/带 Xing 头的文件不必逐帧扫描，大曲库导入快一个量级。
    meta = await parseMetaWithTimeout(
      mm,
      file,
      { duration: false, skipCovers: true },
      PARSE_TIMEOUT_MS,
      'parseFile',
    )
    // 文件头本身没有时长时才补一次受限的逐帧扫描；单个病态文件最多再拖 3s。
    if (!Number(meta?.format?.duration)) {
      meta = await parseMetaWithTimeout(
        mm,
        file,
        { duration: true, skipCovers: true },
        DURATION_TIMEOUT_MS,
        'duration',
      ).catch(() => meta)
    }
  } catch {
    meta = null
  }

  const common = /** @type {import('music-metadata').ICommonTagsResult} */ ((meta && meta.common) || {})
  const format = /** @type {import('music-metadata').IFormat} */ ((meta && meta.format) || {})
  const detect = createDetectCache()
  const rawTitle = repairMojibake(common.title, detect)
  const rawArtists = repairMojibake(Array.isArray(common.artists) ? common.artists.join(';') : '', detect)
  const rawArtist = repairMojibake(common.artist, detect)
  const artists = splitArtists(String(rawArtist || rawArtists || ''))
  if (!artists.length && fallback.artist) artists.push(fallback.artist)
  const title = cleanTitle(rawTitle) || fallback.title || name.replace(/\.[^.]+$/, '') || '未知曲目'
  const artist = artists[0] || fallback.artist || '未知歌手'
  const album = repairMojibake(common.album, detect).trim()
  const albumArtist = normalizeAlbumArtist(repairMojibake(common.albumArtist, detect), artists)
  const genre = repairMojibake(
    (Array.isArray(common.genres) && common.genres[0]) ||
      /** @type {{ genre?: string }} */ (common).genre ||
      '',
    detect,
  ).trim()
  const year = common.year || common.originalYear || undefined
  const trackNo = common.trackNumber || undefined
  const discNo = common.discNumber || undefined
  const rawDuration = Number(format.duration)
  const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 0
  const codec = String(format.codec || '')
  const indexText = [title, artists.join(' '), album].filter(Boolean).join(' ')
  const py = buildPinyinIndex(indexText)

  return {
    path: file,
    name,
    title,
    artist,
    artists,
    album,
    albumArtist,
    genre,
    year,
    trackNo,
    discNo,
    duration,
    size: stat ? stat.size : 0,
    mtimeMs: stat ? stat.mtimeMs : 0,
    codec,
    pinyin: py.full,
    pinyinInitials: py.initials,
  }
}

/**
 * 批量解析，最多 6 路并发。结果保持输入顺序；单个文件失败用 fallbackFileInfo 补位。onProgress({ parsed, total }) 用于主进程向前端推送“读取标签”阶段。
 * @param {unknown} files
 * @param {(p: { parsed: number, total: number }) => void} onProgress
 * @param {{ maxMs?: number }} [opts]
 * @returns {Promise<AudioFileInfo[] & { metadataTruncated?: boolean }>}
 */
async function enrichAudioFiles(files, onProgress, { maxMs = 0 } = {}) {
  // IPC 边界不接受 null/非数组；返回空数组而不是让 .length 抛 TypeError。
  if (!Array.isArray(files)) return []
  const total = files.length
  if (!total) return []
  const deadline = Number.isFinite(maxMs) && maxMs > 0 ? Date.now() + maxMs : Infinity
  let timedOut = false
  /** @type {AudioFileInfo[] & { metadataTruncated?: boolean }} */
  const results = /** @type {AudioFileInfo[] & { metadataTruncated?: boolean }} */ (new Array(total))
  let cursor = 0
  let parsed = 0
  let lastReportAt = 0

  /** @param {boolean} force */
  const report = (force) => {
    if (!onProgress) return
    const now = Date.now()
    if (!force && now - lastReportAt < 200 && parsed < total) return
    lastReportAt = now
    onProgress({ parsed, total })
  }

  const worker = async () => {
    while (true) {
      const index = cursor
      cursor += 1
      if (index >= total) return
      const file = /** @type {{ path?: unknown }} */ (files[index])
      // files[index] 可能是 null/字符串；先把 path 归一成字符串，catch 里再次访问也不会 TypeError。
      const filePath = file && typeof file.path === 'string' ? file.path : ''
      // 超大曲库不能一首首等 8s 解析超时；超过总预算后剩余曲目直接用品文件名占位。
      if (Date.now() > deadline) {
        timedOut = true
        results[index] = fallbackFileInfo(filePath)
        parsed += 1
        report(false)
        continue
      }
      try {
        // 解析结果为空也要用占位补位，保持结果与输入同序同长。
        results[index] = (await parseAudioFile(filePath)) || fallbackFileInfo(filePath)
      } catch {
        results[index] = fallbackFileInfo(filePath)
      }
      parsed += 1
      report(false)
    }
  }

  const workerCount = Math.min(6, total)
  await Promise.all(Array.from({ length: workerCount }, worker))
  report(true)
  // 数组额外带一个标记，主进程取出后再通过 IPC 返回；structured clone 不保留自定义属性。
  results.metadataTruncated = timedOut
  return results
}

module.exports = {
  ...textUtils,
  parseAudioFile,
  parseMetaWithTimeout,
  enrichAudioFiles,
}
