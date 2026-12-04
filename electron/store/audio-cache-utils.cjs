/*
 * 在线音乐缓存 · 纯键与文件名工具
 *
 * 只做字符串/URL/扩展名判定，不碰文件系统，便于单独测试。
 */
const path = require('path')
const crypto = require('crypto')
const { asRecord } = require('../lib/as-record.cjs')

const CACHE_VERSION = 1
const CACHE_DIR_NAME = path.join('cache', 'audio')
const INDEX_NAME = 'index.json'
const CACHE_DEFAULT_LIMIT_GB = 2
const CACHE_LIMIT_GB = [1, 2, 5, 10]
const CACHE_MAX_ENTRIES = 2000
const STALE_PART_MS = 24 * 60 * 60 * 1000
const MAX_TRACK_TEXT = 200
const MAX_URL_LENGTH = 4096
const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.flac', '.wav', '.ogg', '.aac', '.opus', '.wma'])
const CACHE_SOURCES = new Set(['qq', 'netease', 'qishui', 'lx'])

/** @typedef {'qq' | 'netease' | 'lx' | 'qishui'} AudioSource
 * @typedef {Record<string, unknown>} TrackInput
 * @typedef {{ file: string, size: number, atime: number, quality: string, source: string, title: string, artist: string, album: string, platform: string, cachedAt: number }} CacheEntry
 * @typedef {{ key: string, track: TrackInput, quality: string, url: string, controller: AbortController, generation: number, done: Promise<void> | null, progress: { received: number, total: number } }} CacheJob
 */

/** @type {Record<AudioSource, string[]>} */
const QUALITY_ALLOWLIST = {
  qq: ['standard', 'high', 'lossless'],
  netease: ['standard', 'higher', 'exhigh', 'lossless'],
  lx: ['standard', 'high', 'lossless'],
  qishui: ['standard', 'high'],
}

/** @param {unknown} value @param {number} [max] */
function cleanText(value, max = MAX_TRACK_TEXT) {
  const text = String(value == null ? '' : value)
  return Array.from(text)
    .map((ch) => (ch.charCodeAt(0) < 32 ? ' ' : ch))
    .join('')
    .trim()
    .slice(0, max)
}

/** @param {unknown} source @returns {AudioSource | ''} */
function normalizeSource(source) {
  return CACHE_SOURCES.has(/** @type {AudioSource} */ (source)) ? /** @type {AudioSource} */ (source) : ''
}

/** @param {AudioSource | ''} source @param {unknown} quality */
function normalizeQuality(source, quality) {
  const allowed = source ? QUALITY_ALLOWLIST[source] : null
  const value = cleanText(quality, 32)
  if (!allowed) return 'standard'
  return allowed.includes(value) ? value : 'standard'
}

/** @param {unknown} track */
function trackIdentity(track) {
  const t = asRecord(track)
  const source = normalizeSource(t.source)
  if (!source) return null
  const platform = source === 'lx' ? cleanText(t.platform, 32) : ''
  const id = cleanText(t.mid || t.id || t.key, 240)
  const fallback = `${cleanText(t.title, 80)}|${cleanText(t.artist, 80)}`
  const identity = id || fallback
  if (!identity) return null
  return { source, platform, identity }
}

/** @param {unknown} track @param {unknown} quality */
function cacheKey(track, quality) {
  const info = trackIdentity(track)
  if (!info) return null
  return `${info.source}|${info.platform}|${info.identity}|${normalizeQuality(/** @type {AudioSource} */ (info.source), quality)}`
}

/** @param {unknown} track */
function cacheKeyPrefix(track) {
  const info = trackIdentity(track)
  if (!info) return ''
  return `${info.source}|${info.platform}|${info.identity}|`
}

/** @param {string} key */
function hashKey(key) {
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 32)
}

/** @param {unknown} value */
function validHttpUrl(value) {
  if (typeof value !== 'string' || !value || value.length > MAX_URL_LENGTH) return false
  try {
    const u = new URL(value)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

/** @param {unknown} name */
function isAudioFile(name) {
  return typeof name === 'string' && AUDIO_EXTS.has(path.extname(name).toLowerCase())
}

/** @param {unknown} name */
function validCacheFileName(name) {
  return typeof name === 'string' && /^[a-f0-9]{32}\.[a-z0-9]+$/.test(name) && isAudioFile(name)
}

/** @param {string} finalUrl @param {unknown} contentType */
function pickExt(finalUrl, contentType) {
  let ext = ''
  try {
    const m = new URL(finalUrl).pathname.match(/\.([a-zA-Z0-9]{2,5})$/)
    if (m) ext = '.' + m[1].toLowerCase()
  } catch {}
  if (!AUDIO_EXTS.has(ext)) {
    const ct = String(contentType || '').toLowerCase()
    if (ct.includes('flac')) ext = '.flac'
    else if (ct.includes('wav')) ext = '.wav'
    else if (ct.includes('ogg')) ext = '.ogg'
    else if (ct.includes('mp4') || ct.includes('m4a') || ct.includes('aac')) ext = '.m4a'
    else if (ct.includes('mpeg') || ct.includes('mp3')) ext = '.mp3'
    else ext = '.mp3'
  }
  return ext
}

/** @param {string} file */
function localAudioUrl(file) {
  return 'local-audio:///' + encodeURIComponent(String(file))
}

module.exports = {
  CACHE_DEFAULT_LIMIT_GB,
  CACHE_DIR_NAME,
  CACHE_LIMIT_GB,
  CACHE_MAX_ENTRIES,
  CACHE_SOURCES,
  CACHE_VERSION,
  INDEX_NAME,
  QUALITY_ALLOWLIST,
  STALE_PART_MS,
  cacheKey,
  cacheKeyPrefix,
  cleanText,
  hashKey,
  isAudioFile,
  localAudioUrl,
  normalizeQuality,
  normalizeSource,
  pickExt,
  trackIdentity,
  validCacheFileName,
  validHttpUrl,
}
