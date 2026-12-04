/*
 * 落雪音源 · 榜单快照缓存
 *
 * 首次进落雪要拉 30+ 个上游请求；把上次成功结果写进数据目录，下次启动用
 * 快照秒开，过期后再后台刷新。内存缓存 3 分钟，磁盘快照最长 24 小时。
 */
const fs = require('fs')
const path = require('path')
const { writeFileAtomicAsync } = require('../lib/atomic-write.cjs')
const { getEngineStatePath } = require('./engines.cjs')

/**
 * @typedef {object} CacheTrack
 * @property {string} platform
 * @property {string} mid
 * @property {string} title
 * @property {string} artist
 * @property {string} image
 * @property {number} duration
 * @property {Record<string, string | number | undefined>} musicInfo
 */

/**
 * @typedef {object} CacheBoard
 * @property {string} id
 * @property {string} name
 * @property {string} platform
 * @property {string} sub
 * @property {CacheTrack[]} tracks
 */

/** @typedef {{ ok: boolean, boards: CacheBoard[], msg: string }} CacheBoardResult */

const TOPLIST_CACHE_TTL = 3 * 60 * 1000
const BOARDS_CACHE_VERSION = 1
const BOARDS_DISK_FRESH = 5 * 60 * 1000
const BOARDS_DISK_MAX_AGE = 24 * 60 * 60 * 1000
const BOARDS_CACHE_DIR = path.dirname(getEngineStatePath())
const OFFICIAL_BOARDS_FILE = path.join(BOARDS_CACHE_DIR, 'toplist-official.json')
const KW_BOARDS_FILE = path.join(BOARDS_CACHE_DIR, 'toplist-kw.json')

/**
 * @param {string} file
 * @returns {Promise<{ t: number, boards: CacheBoard[] } | null>}
 */
async function readBoardsSnapshot(file) {
  try {
    const raw = await fs.promises.readFile(file, 'utf8')
    const data = /** @type {{ v?: number, t?: number, boards?: CacheBoard[] }} */ (JSON.parse(raw))
    if (!data || data.v !== BOARDS_CACHE_VERSION || !Array.isArray(data.boards)) return null
    const t = Number(data.t) || 0
    if (!t || Date.now() - t > BOARDS_DISK_MAX_AGE) return null
    const boards = data.boards.filter(
      (b) => b && typeof b === 'object' && Array.isArray(b.tracks) && b.tracks.length > 0,
    )
    if (!boards.length) return null
    return { t, boards }
  } catch {
    return null
  }
}

/**
 * @param {string} file
 * @param {CacheBoard[]} boards
 */
function saveBoardsSnapshot(file, boards) {
  try {
    fs.mkdirSync(BOARDS_CACHE_DIR, { recursive: true })
  } catch {}
  const text = JSON.stringify({ v: BOARDS_CACHE_VERSION, t: Date.now(), boards })
  // 1 MB 左右的 JSON 走异步原子写，不阻塞主进程事件循环。
  writeFileAtomicAsync(file, text).catch(() => {})
}

/**
 * @param {{ file: string, load: () => Promise<CacheBoard[]> }} options
 * @returns {() => Promise<CacheBoardResult>}
 */
function makeBoardGroup({ file, load }) {
  /** @type {{ t: number, p: Promise<CacheBoardResult> } | null} */
  let memory = null
  /** @type {Promise<CacheBoardResult> | null} */
  let inflight = null
  const refresh = () => {
    if (inflight) return inflight
    const p = (async () => {
      const boards = await load()
      return { ok: boards.length > 0, boards, msg: boards.length ? '' : '榜单暂时无法加载' }
    })()
    inflight = p
    const entry = { t: Date.now(), p }
    memory = entry
    p.then((res) => {
      if (res.ok) saveBoardsSnapshot(file, res.boards)
      else if (memory === entry) memory = null
    })
      .catch(() => {
        if (memory === entry) memory = null
      })
      .finally(() => {
        if (inflight === p) inflight = null
      })
    return p
  }
  return async () => {
    if (memory && Date.now() - memory.t < TOPLIST_CACHE_TTL) return memory.p
    const snap = await readBoardsSnapshot(file)
    if (snap) {
      const res = { ok: true, boards: snap.boards, msg: '' }
      memory = { t: Date.now(), p: Promise.resolve(res) }
      // 快照只在启动/缓存过期时用；数据超过 5 分钟就顺手在后台刷新，本次先用旧图。
      if (Date.now() - snap.t > BOARDS_DISK_FRESH) refresh().catch(() => {})
      return res
    }
    return refresh()
  }
}

module.exports = {
  KW_BOARDS_FILE,
  OFFICIAL_BOARDS_FILE,
  makeBoardGroup,
  readBoardsSnapshot,
}
