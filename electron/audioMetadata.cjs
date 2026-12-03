// 本地曲库元数据解析（主进程）：music-metadata + 中文编码兜底 + 拼音索引
// 只做“读文件 → 可展示字段”，不改 v2 的 key / 队列 / 播放内核。
// music-metadata 13 是 ESM-only，这里用动态 import；其余依赖保持 CJS。
const fs = require('fs')
const path = require('path')
const { TextDecoder } = require('util')
const iconv = require('iconv-lite')
const jschardet = require('jschardet')
const { pinyin } = require('pinyin-pro')
const { withTimeout } = require('./lib/with-timeout.cjs')

/**
 * @typedef {object} AudioFileInfo
 * @property {string} path
 * @property {string} name
 * @property {string} title
 * @property {string} artist
 * @property {string[]} artists
 * @property {string} album
 * @property {string} albumArtist
 * @property {string} genre
 * @property {number | undefined} year
 * @property {number | undefined} trackNo
 * @property {number | undefined} discNo
 * @property {number} duration
 * @property {number} size
 * @property {number} mtimeMs
 * @property {string} codec
 * @property {string} pinyin
 * @property {string} pinyinInitials
 */

/** @typedef {{ encoding?: string | null, confidence?: number }} DetectResult */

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

const VARIOUS = new Set(['various artists', 'various', '群星', '合辑', '众艺人', 'va', '多人'])

/**
 * @param {unknown} value
 */
function cleanTitle(value) {
  return String(value == null ? '' : value)
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .trim()
    .replace(/^[♪♫]\s*/, '')
    .replace(/\){2,}$/, ')')
    .trim()
}

/**
 * @param {unknown} raw
 */
function splitArtists(raw) {
  if (!raw) return []
  // 只按明确分隔符拆：`;`、`；`、`、` 和 feat./ft.。
  // `/`（AC/DC）和 `&`（Simon & Garfunkel）属于名字本身，不能拆。
  const normalized = String(raw)
    .replace(/(?:^|\s)feat\.?\s*/gi, ';')
    .replace(/\bft\.?(?=\s|$)/gi, ';')
    .replace(/[；;、]/g, ';')
  return normalized
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !VARIOUS.has(s.toLowerCase()))
    .filter((s, i, arr) => arr.indexOf(s) === i)
}

/**
 * @param {unknown} raw
 * @param {string[]} [fallbackArtists]
 */
function normalizeAlbumArtist(raw, fallbackArtists = []) {
  const value = String(raw == null ? '' : raw).trim()
  if (!value) return fallbackArtists[0] || ''
  if (VARIOUS.has(value.toLowerCase())) return '群星'
  return value
}

/**
 * @param {string} text
 */
function buildPinyinIndex(text) {
  if (!text) return { full: '', initials: '' }
  if (!/[\u4e00-\u9fff]/.test(text)) {
    const lower = text.toLowerCase()
    const full = lower.replace(/\s+/g, '')
    const initials = lower
      .split(/\s+/)
      .map((word) => word[0] || '')
      .filter((char) => /[a-z0-9]/.test(char))
      .join('')
    return { full, initials }
  }
  try {
    // 只调用一次 pinyin；首字母从同一组音节派生，避免双倍开销。
    const input = text.length > 512 ? text.slice(0, 512) : text
    const syllables = pinyin(input, { toneType: 'none', type: 'array', nonZh: 'consecutive' })
    const full = syllables.join('').replace(/\s+/g, '').toLowerCase()
    const initials = syllables
      .map((s) => String(s).trim()[0] || '')
      .filter((char) => /[a-z0-9]/.test(char))
      .join('')
    return { full, initials }
  } catch {
    return { full: '', initials: '' }
  }
}

// 字符类别统计：CJK / 拉丁扩展 / 其他可疑字符（西里尔、阿拉伯等）/ 替换符或控制符
/**
 * @param {string} text
 */
function classify(text) {
  let cjk = 0
  let latin = 0
  let script = 0
  let suspicious = 0
  let bad = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code === 0xfffd || code < 9) bad += 1
    else if (code < 128) continue
    else if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3000 && code <= 0x303f) ||
      (code >= 0xff00 && code <= 0xffef)
    )
      cjk += 1
    else if (
      (code >= 0x3040 && code <= 0x30ff) || // 日文假名
      (code >= 0xac00 && code <= 0xd7af) || // 韩文
      (code >= 0x0400 && code <= 0x04ff) || // 西里尔
      (code >= 0x0600 && code <= 0x06ff) // 阿拉伯
    )
      script += 1
    else if (code >= 0x00c0 && code <= 0x024f) latin += 1
    else suspicious += 1
  }
  return { cjk, latin, script, suspicious, bad }
}

/**
 * @param {string} text
 */
function looksLikeValidText(text) {
  if (!text) return true
  const s = classify(text)
  if (s.bad > 0) return false
  // 纯 ASCII、纯 CJK、日/韩/俄等单一文字、或带重音的拉丁文都优先按 UTF-8 接受
  if (s.suspicious === 0) return true
  return s.cjk + s.script > 0 && (s.cjk + s.script) / (s.cjk + s.script + s.suspicious) > 0.8
}

/**
 * @param {string} text
 */
function looksLikeChinese(text) {
  if (!text) return false
  const s = classify(text)
  return s.cjk > 0 && s.bad === 0
}

/**
 * 探测文本编码并解码。严格 UTF-8 优先；Big5/Shift-JIS/CP949 等按探测器置信度优先，
 * 再看 GB18030，最后用候选编码评分兜底，避免把非中文标签一律当 GB 乱码。
 * @param {Buffer} buf
 * @param {string} [fallback]
 */
function decodeChineseBuffer(buf, fallback = 'utf8') {
  if (!buf.length) return ''
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8')
  }

  try {
    const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(buf)
    if (looksLikeValidText(utf8)) return utf8
  } catch {
    // 不是合法 UTF-8，继续探测
  }

  const detected = jschardet.detect(buf) || {}
  let enc = String(detected.encoding || fallback).toLowerCase()
  if (enc === 'gbk' || enc === 'gb2312' || enc === 'gb_18030') enc = 'gb18030'
  const confidence = Number(detected.confidence) || 0
  // 非 GB 的东亚编码由探测器优先：Big5 文本按 GB 解也会得到“汉字”，但内容是错的。
  if (confidence >= 0.5 && enc && enc !== 'gb18030' && enc !== 'utf-8' && iconv.encodingExists(enc)) {
    try {
      const text = iconv.decode(buf, enc)
      if (looksLikeValidText(text)) return text
    } catch {}
  }
  if (iconv.encodingExists('gb18030')) {
    try {
      const text = iconv.decode(buf, 'gb18030')
      if (looksLikeChinese(text)) return text
    } catch {}
  }
  // 候选逐一评分：坏字符权重最高，可疑字符次之，命中的 CJK/日韩俄字符加分。
  const candidates = [...new Set([enc, 'big5', 'shift_jis', 'euc-kr', 'windows-1251', 'gb18030'])]
  let best = ''
  let bestScore = -Infinity
  for (const candidate of candidates) {
    if (!candidate || candidate === 'utf-8' || !iconv.encodingExists(candidate)) continue
    try {
      const text = iconv.decode(buf, candidate)
      const s = classify(text)
      const score = s.bad * 1000 + s.suspicious * 5 - (s.cjk + s.script) * 0.2
      if (score > bestScore) {
        best = text
        bestScore = score
      }
    } catch {}
  }
  if (best && looksLikeValidText(best)) return best
  return buf.toString('utf8')
}

/**
 * @param {unknown} fileOrName
 */
function parseNameFromFilename(fileOrName) {
  const base = path.basename(String(fileOrName || '')).replace(/\.[^.]+$/, '')
  const match = /^(.+?)\s*[-–—]\s*(.+)$/.exec(base)
  if (match) return { artist: match[1].trim(), title: match[2].trim() }
  return { artist: '', title: base.trim() }
}

/**
 * 修复 music-metadata 按 Latin-1 解出的 ID3v1 中文乱码。只在“原串已经是乱码”的形态下尝试，正常中文（含 CJK）直接跳过。依据：把字符串按 Latin-1 还原成原始字节，
 * 若探测器判为 GB18030/Big5，或原串含 Latin-1 控制符（UTF-8 被误读的典型特征），再交给 decodeChineseBuffer。
 * @param {unknown} value
 * @param {(bytes: Buffer) => DetectResult} [detect]
 */
function repairMojibake(value, detect = jschardet.detect) {
  const s = String(value == null ? '' : value)
  if (!s || /[\u4e00-\u9fff]/.test(s)) return s
  let hasNonAscii = false
  for (let i = 0; i < s.length; i += 1) {
    if (s.charCodeAt(i) > 127) {
      hasNonAscii = true
      break
    }
  }
  if (!hasNonAscii) return s
  try {
    const bytes = Buffer.from(s, 'latin1')
    // 1-2 字节的串探测器必然误判，且也不足以形成可修复的中文乱码。
    if (bytes.length < 3) return s
    const detected = detect(bytes)
    const enc = String((detected && detected.encoding) || '').toLowerCase()
    const hasControl = /[\u0080-\u009f]/.test(s)
    if (!hasControl && !/gb|big5/i.test(enc)) return s
    const decoded = decodeChineseBuffer(bytes, enc || 'utf8')
    const cjkCount = (decoded.match(/[\u4e00-\u9fff]/g) || []).length
    // GB 探测器命中一个字也可能是“Café”这类拉丁词的假阳性，至少要求一个完整汉字
    // 控制符形态通常是 UTF-8 整段被误读，两个汉字更稳。
    if (decoded !== s && (cjkCount >= 2 || (cjkCount >= 1 && /gb|big5/i.test(enc)))) return decoded
  } catch {
    // 保留原串
  }
  return s
}

// 同一文件的多个标签字段往往来自同一编码；按字节指纹缓存一次探测结果，避免 title/artist/album/... 各自跑一遍全字节统计。
function createDetectCache() {
  /** @type {Map<string, DetectResult>} */
  const cache = new Map()
  return (/** @type {Buffer} */ bytes) => {
    const key = bytes.length + ':' + bytes.toString('base64')
    if (!cache.has(key)) cache.set(key, jschardet.detect(bytes))
    return cache.get(key) || {}
  }
}

/**
 * @param {unknown} file
 * @returns {AudioFileInfo}
 */
function fallbackFileInfo(file) {
  // 路径可能来自损坏的本地库/null；path.basename(null) 会直接 TypeError。
  const safeFile = typeof file === 'string' ? file : ''
  const name = safeFile ? path.basename(safeFile) : ''
  const parsed = parseNameFromFilename(name)
  const indexText = [parsed.title, parsed.artist].filter(Boolean).join(' ')
  const py = buildPinyinIndex(indexText)
  return {
    path: safeFile,
    name,
    title: parsed.title || '未知曲目',
    artist: parsed.artist || '未知歌手',
    artists: parsed.artist ? [parsed.artist] : [],
    album: '',
    albumArtist: '',
    genre: '',
    year: undefined,
    trackNo: undefined,
    discNo: undefined,
    duration: 0,
    size: 0,
    mtimeMs: 0,
    codec: '',
    pinyin: py.full,
    pinyinInitials: py.initials,
  }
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
  cleanTitle,
  splitArtists,
  normalizeAlbumArtist,
  buildPinyinIndex,
  decodeChineseBuffer,
  repairMojibake,
  parseNameFromFilename,
  parseAudioFile,
  parseMetaWithTimeout,
  enrichAudioFiles,
  fallbackFileInfo,
}
