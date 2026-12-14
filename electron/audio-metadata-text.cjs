/* 本地曲库的文本清洗、乱码修复、拼音索引与文件名兜底；从 audioMetadata.cjs 拆出，保持纯函数。 */
const path = require('path')
const { TextDecoder } = require('util')

/*
 * 编码探测、GBK 解码与拼音索引都只在“导入/扫描本地音频”时才会用到。
 * 主进程启动时只 require 本模块做常量与纯文本函数，不应该把 jschardet
 * （带完整编码统计表）和 pinyin-pro 一起拉进冷启动路径。
 */
let iconvLib =
  /** @type {{ encodingExists: (encoding: string) => boolean, decode: (buf: Buffer, encoding: string) => string } | null} */ (
    null
  )
let jschardetLib =
  /** @type {{ detect: (bytes: Buffer) => { encoding?: string | null, confidence?: number } } | null} */ (
    null
  )
let pinyinFn = /** @type {typeof import('pinyin-pro').pinyin | null} */ (null)
function getIconv() {
  if (!iconvLib) iconvLib = require('iconv-lite')
  return /** @type {NonNullable<typeof iconvLib>} */ (iconvLib)
}
function getJschardet() {
  if (!jschardetLib) jschardetLib = require('jschardet')
  return /** @type {NonNullable<typeof jschardetLib>} */ (jschardetLib)
}
function getPinyin() {
  if (!pinyinFn) pinyinFn = require('pinyin-pro').pinyin
  return /** @type {NonNullable<typeof pinyinFn>} */ (pinyinFn)
}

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
    const syllables = getPinyin()(input, { toneType: 'none', type: 'array', nonZh: 'consecutive' })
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

  const jschardet = getJschardet()
  const iconv = getIconv()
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
function repairMojibake(value, detect) {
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
    const detected = (detect || getJschardet().detect)(bytes)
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
  const jschardet = getJschardet()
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
module.exports = {
  cleanTitle,
  splitArtists,
  normalizeAlbumArtist,
  buildPinyinIndex,
  classify,
  looksLikeValidText,
  looksLikeChinese,
  decodeChineseBuffer,
  parseNameFromFilename,
  repairMojibake,
  createDetectCache,
  fallbackFileInfo,
}
