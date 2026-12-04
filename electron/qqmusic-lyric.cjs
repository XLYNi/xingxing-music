/* QQ 音乐歌词：LRC/翻译解码与 QRC 逐字轴（worker 解密 + 同名匹配缓存）。 */
const path = require('path')
const { Worker } = require('worker_threads')
const { errorMessage } = require('./lib/errors.cjs')
const { request, requestText } = require('./qqmusic-client.cjs')
const { search } = require('./qqmusic-search.cjs')

/** @typedef {import('./qqmusic-types.cjs').QqLyricResponse} QqLyricResponse */
/** @typedef {import('./qqmusic-types.cjs').QrcCacheEntry} QrcCacheEntry */
// 获取歌词（LRC 原文 + 翻译，base64 解码）
/** @param {string} mid */
async function getLyric(mid) {
  const json = /** @type {QqLyricResponse} */ (
    await request(
      'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=' +
        encodeURIComponent(mid) +
        '&format=json&nobase64=0',
    )
  )
  /** @param {string} s */
  const decode = (s) => {
    if (!s) return ''
    try {
      return Buffer.from(s, 'base64').toString('utf-8')
    } catch {
      return s
    }
  }
  return { lyric: decode(json?.lyric || ''), trans: decode(json?.trans || '') }
}

// ---------- QQ QRC 逐字歌词：搜索歌曲 → lyric_download.fcg → 解密 → 转 yrc ----------
/** @param {string} text */
function qrcKey(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/\s+/g, '')
}
/** @param {string} s */
function decodeXml(s) {
  return String(s || '')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
}
// QRC 是 [行首,行时长] 文本(字首,字时长)文本...，字首是绝对毫秒。
// 转成和网易云 yrc 同样的 [行首,行时长](字首,时长,0)文本...，前端只认这一种。
/**
 * @param {unknown} xml
 */
function qrcXmlToYrc(xml) {
  const lm = String(xml || '').match(/LyricContent="([\s\S]*?)"/)
  if (!lm) return ''
  const content = decodeXml(lm[1])
  const out = []
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    const head = line.match(/^\[(\d+),(\d+)\](.*)$/)
    if (!head) continue
    const lineStart = Number(head[1])
    const lineDur = Number(head[2])
    const chars = []
    // 歌词正文本身可能含英文括号。按时间标签的位置切文本，而不是把
    // “非括号字符”当作文本，否则 “(Live)” 这类歌词会被整段吞掉。
    const re = /\((\d+),(\d+)\)/g
    let cursor = 0
    let m
    while ((m = re.exec(head[3]))) {
      const text = head[3].slice(cursor, m.index)
      cursor = re.lastIndex
      if (!text) continue
      const rawStart = Number(m[1])
      const start = rawStart >= lineStart ? rawStart : lineStart + rawStart
      chars.push({ text, start, dur: Number(m[2]) })
    }
    const text = chars
      .map((c) => c.text)
      .join('')
      .trim()
    if (!text) continue
    out.push(`[${lineStart},${lineDur}]` + chars.map((c) => `(${c.start},${c.dur},0)${c.text}`).join(''))
  }
  return out.join('\n')
}

// QRC 解密（DES + inflate）放到一次性 worker 线程，避免长歌词卡住主进程。
// worker 按需创建、unref 不阻止退出；超时直接 terminate，防止病态数据把线程挂死。
/**
 * @param {unknown} hex
 * @param {number} [timeoutMs]
 * @returns {Promise<string>}
 */
function decryptQrcAsync(hex, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'qrc-worker.cjs'))
    worker.unref()
    let settled = false
    /**
     * @template T
     * @param {(value: T) => void} fn
     * @param {T} value
     */
    const done = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        void worker.terminate()
      } catch {}
      fn(value)
    }
    const timer = setTimeout(() => done(reject, new Error('QRC 解密超时')), timeoutMs)
    worker.once('message', (/** @type {unknown} */ msg) => {
      const payload = /** @type {{ ok?: boolean, text?: string, msg?: string }} */ (msg)
      if (payload && payload.ok) done(resolve, String(payload.text || ''))
      else done(reject, new Error((payload && payload.msg) || 'QRC 解密失败'))
    })
    worker.once('error', (err) => done(reject, err))
    worker.once('exit', (code) => {
      if (!settled) done(reject, new Error('QRC worker 退出：' + code))
    })
    try {
      worker.postMessage({ hex: String(hex || '') })
    } catch (err) {
      done(reject, err)
    }
  })
}

/**
 * @param {string | number | undefined} [songid]
 * @returns {Promise<string>}
 */
async function fetchQrcBySongId(songid) {
  if (!songid) return ''
  const raw = await requestText(
    'https://c.y.qq.com/qqmusic/fcgi-bin/lyric_download.fcg?version=15&miniversion=99&lrctype=4&musicid=' +
      encodeURIComponent(songid),
  )
  const s = raw.indexOf('<![CDATA[')
  const e = raw.indexOf(']]>', s)
  if (s < 0 || e < 0) return ''
  const hex = raw.slice(s + 9, e).trim()
  if (!hex) return ''
  try {
    return qrcXmlToYrc(await decryptQrcAsync(hex))
  } catch (err) {
    console.warn('[qqmusic] QRC 解密失败，退回普通歌词:', errorMessage(err))
    return ''
  }
}

const qrcLookupCache = new Map()
const QRC_CACHE_TTL = 30 * 60 * 1000
const QRC_CACHE_MAX = 100
// 当前曲目没有逐字轴时（尤其网易云老歌 / 落雪 WY），按歌名+歌手找 QQ QRC。
// 只接受歌名完全相同的候选，避免同名翻唱把节奏带错。
/**
 * @param {{ title?: string, artist?: string, duration?: number }} [track]
 */
async function getQrcForTrack(track = {}) {
  const { title, artist, duration } = track
  const wanted = qrcKey(String(title || ''))
  if (!wanted) return { ok: false, msg: '没有歌名' }
  // 同名不同版本（Live/伴奏/不同时长）不能共用一份逐字轴
  // 缓存键带上时长（无时长才退回通用键）。
  const durNum = Number(duration)
  const durKey = Number.isFinite(durNum) && durNum > 0 ? Math.round(durNum) : 0
  const cacheKey = wanted + '|' + qrcKey(String(artist || '')) + '|' + durKey
  const cached = qrcLookupCache.get(cacheKey)
  // 缓存加 TTL 与容量上限，长会话不会无限增长。
  if (cached?.yrc && Date.now() - cached.at < QRC_CACHE_TTL) return { ...cached, cached: true }
  if (cached) qrcLookupCache.delete(cacheKey)
  const query = [title, String(artist || '').split('/')[0]].filter(Boolean).join(' ')
  const list = await search(query, 1, 20)
  const exact = list.filter((x) => qrcKey(String(x.title || '')) === wanted && x.songid)
  if (!exact.length) return { ok: false, msg: 'QQ 没有同名歌词' }
  const artistKey = qrcKey(String(artist || ''))
  const ranked = exact
    .map((x) => ({
      x,
      artistMatch: artistKey && qrcKey(String(x.artist || '')).includes(artistKey) ? 2 : 0,
      durDiff: duration ? Math.abs(Number(x.duration || 0) - Number(duration)) : 0,
    }))
    .sort((a, b) => b.artistMatch - a.artistMatch || a.durDiff - b.durDiff)
  for (const { x } of ranked) {
    try {
      const yrc = await fetchQrcBySongId(x.songid)
      if (yrc) {
        const hit = {
          ok: true,
          yrc,
          title: x.title,
          artist: x.artist,
          duration: x.duration,
          songid: x.songid,
          at: Date.now(),
        }
        qrcLookupCache.set(cacheKey, hit)
        while (qrcLookupCache.size > QRC_CACHE_MAX) {
          const oldest = qrcLookupCache.keys().next().value
          if (!oldest) break
          qrcLookupCache.delete(oldest)
        }
        return hit
      }
    } catch {
      /* 换下一个候选 */
    }
  }
  return { ok: false, msg: 'QQ 没有可用的 QRC' }
}
module.exports = { getLyric, getQrcForTrack }
