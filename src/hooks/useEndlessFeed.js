import { useEffect, useRef } from 'react'
import { ElectronAPI, baseKey, queueSignature } from '../lib/trackUtils.js'
import { toOnlineTrack } from '../lib/trackParse.js'

/*
 * N-ENDLESS：官方推荐流无限续拉。三种官方机制：- QQ「猜你喜欢电台 / 私人雷达」：分页型，startPage 递增 + excludeMids 去重 + nextPage。- 汽水「推荐流 /
 * 场景电台」：feed 型，回传 playedMedia（已入队曲目），服务器据此推
 * 不重复的新歌，靠 hasMore 判断是否还有；这才是汽水官方 song-tab feed 的连续拉机制。- 网易云「私人漫游」：无游标型，/weapi/v1/radio/get 每次都是一次独立随机抽歌，
 * 只能靠 excludeIds 把已听曲目挡掉，因此按「抽拉次数」续拉，连续抽不到新歌才判定抽干。三种机制都在「当前正播该场景池」且「洗牌袋剩余 ≤ TAIL_THRESHOLD 首」时自动续拉，
 * 追加到播放队列与场景池，实现无限流。对播放内核零改动：只复用已有 enqueueTracks。
 */

// bagKey → discover 字段 + 续拉 API + 机制类型 + 曲目来源
/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').FeedResult} FeedResult */
/** @typedef {import('../types/models').DiscoverState} DiscoverState */
/** @typedef {{ field: string, api: 'qqRadioTrack' | 'qqGuess' | 'qishuiFeed' | 'qishuiSceneFeed' | 'neteaseRoaming', mode: 'page' | 'feed' | 'pull', src: string }} PoolConfig */
/** @typedef {{ list: Track[], id?: string, ctxId?: string, bagKey?: string, random?: boolean }} PlayContext */
/** @typedef {{ key: string, signature?: string, order: number[], pos: number, history?: number[] }} ShuffleBag */
/** @type {Record<string, PoolConfig>} */
const POOL = {
  'discover-radio': { field: 'radio', api: 'qqRadioTrack', mode: 'page', src: 'qq' },
  'discover-rec': { field: 'recommend', api: 'qqGuess', mode: 'page', src: 'qq' },
  // 网易云私人漫游：官方 private FM 本身就是无限抽，前端原先只拉 20 次就停，这里接成续拉池。
  'netease-roaming': { field: 'neteaseRoaming', api: 'neteaseRoaming', mode: 'pull', src: 'netease' },
  'qishui-feed': { field: 'qishuiFeed', api: 'qishuiFeed', mode: 'feed', src: 'qishui' },
  'qishui-scene': { field: 'qishuiScene', api: 'qishuiSceneFeed', mode: 'feed', src: 'qishui' },
}

// 剩余多少首未播时触发续拉
const TAIL_THRESHOLD = 8
// QQ 分页型每次续拉多少页
const PULL_PAGES = 6
// 网易云漫游每次续拉抽几次（单次只回 2–4 首，去重后约 8–15 首新歌）
const PULL_ROAMS = 8
// 漫游连续多少次抽不到新歌就认定池子抽干；它没有游标，只能靠空拉判断
const ROAM_EMPTY_LIMIT = 3

// 收集已在队列 / 场景池里的 mid，作为去重的 playedMedia。
/**
 * @param {Track[] | undefined} list
 * @param {Track[]} playlist
 */
function collectMids(list, playlist) {
  const seen = new Set()
  /** @type {string[]} */
  const mids = []
  /** @param {unknown} raw */
  const add = (raw) => {
    const m = String(raw || '')
    if (m && !seen.has(m)) {
      seen.add(m)
      mids.push(m)
    }
  }
  for (const t of playlist) add(t?.mid)
  for (const x of list || []) add(x?.mid)
  return { mids, seen }
}

// 发现流条目的稳定身份：优先真实平台 id，最后才退回 key，避免空 key 互相误杀。
/** @param {Track | null | undefined} t */
function feedIdentity(t) {
  return String(t?.mid || t?.id || t?.songmid || baseKey(t?.key) || '')
}

// 同一份来源列表 + bag 才算同一续拉上下文；只看对象身份会在用户点同列表另一首歌时
// 误判成“新上下文”，清掉锁并诱发并发重拉。
/** @param {string} bag @param {PlayContext | null | undefined} ctx */
function contextKey(bag, ctx) {
  return `${bag}|${ctx?.ctxId || ''}|${queueSignature(ctx?.list)}`
}

/**
 * @typedef {{
 *   current: Track | null,
 *   playlist: Track[],
 *   playContextRef: import('react').MutableRefObject<PlayContext>,
 *   shuffleBagRef: import('react').MutableRefObject<ShuffleBag>,
 *   enqueueTracks: (tracks: Track[]) => number,
 *   setDiscover: import('react').Dispatch<import('react').SetStateAction<DiscoverState>>,
 *   discover: DiscoverState,
 * }} EndlessFeedArgs
 */
/** @param {EndlessFeedArgs} args */
export default function useEndlessFeed({
  current,
  playlist,
  playContextRef,
  shuffleBagRef,
  enqueueTracks,
  setDiscover,
  discover,
}) {
  // 每个池各自的续拉锁 + 上次凭据（QQ=nextPage / 汽水=list.length），防止同一批重复触发
  const loadingRef = useRef(/** @type {Record<string, number>} */ ({}))
  const lastTokenRef = useRef(/** @type {Record<string, string>} */ ({}))
  const emptyStreakRef = useRef(/** @type {Record<string, number>} */ ({}))
  const lastCtxRef = useRef(/** @type {Record<string, string>} */ ({}))
  const reqSeqRef = useRef(0)
  // 响应回来时 playlist 闭包可能已经过期；去重必须看“此刻”的队列。
  const playlistRef = useRef(playlist)
  playlistRef.current = playlist

  useEffect(() => {
    if (!current) return
    const ctxAtStart = playContextRef.current
    const bag = String(ctxAtStart?.bagKey || '')
    const cfg = POOL[bag]
    if (!cfg) return
    const ctxKey = contextKey(bag, ctxAtStart)
    // 同一 bagKey 也可能是新队列：内容指纹变了才清掉旧凭据/锁，允许重新续拉。
    if (lastCtxRef.current[bag] !== ctxKey) {
      lastCtxRef.current[bag] = ctxKey
      lastTokenRef.current[bag] = ''
      emptyStreakRef.current[bag] = 0
      loadingRef.current[bag] = 0
    }

    const pool = discover[cfg.field]
    if (!pool || pool.ok !== true) return

    // 场景池是不放回洗牌袋：播放进度看 bag.pos / order.length，而不是 currentIndex 在数组里的位置。
    const sb = shuffleBagRef?.current
    if (!sb || !Array.isArray(sb.order) || sb.order.length === 0) return
    if (sb.key !== bag) return
    if (sb.order.length - (sb.pos + 1) > TAIL_THRESHOLD) return
    if (loadingRef.current[bag]) return

    // 续拉凭据 + 终止判断（三种机制不同）
    let token
    let nextPage = 0
    if (cfg.mode === 'page') {
      if (typeof pool.nextPage !== 'number' || !Number.isFinite(pool.nextPage)) return
      nextPage = pool.nextPage
      token = String(nextPage)
    } else if (cfg.mode === 'pull') {
      // 漫游没有游标：hasMore=false 就停；凭据带前缀，避免池为空时和清空后的 '' 撞成同一个值。
      if (pool.hasMore === false) return
      token = `roam:${(pool.list || []).length}`
    } else {
      // 汽水：hasMore=false 时停止拉取；用当前池长度做凭据，池变长后可继续拉下一批。
      if (pool.hasMore === false) return
      token = String((pool.list || []).length)
    }
    if (lastTokenRef.current[bag] === token) return

    const api = ElectronAPI()
    if (!api) return

    const reqId = ++reqSeqRef.current
    loadingRef.current[bag] = reqId
    lastTokenRef.current[bag] = token

    const { mids: excludeMids } = collectMids(pool.list, playlistRef.current)

    // 发起续拉：QQ 传分页参数；汽水传 playedMids + isFirst=false（场景卡再多带 sceneModeId）
    /** @type {Promise<FeedResult>} */
    let call
    if (cfg.mode === 'page') {
      const fn = cfg.api === 'qqRadioTrack' ? api.qqRadioTrack : api.qqGuess
      call = Promise.resolve().then(() => fn(PULL_PAGES, 0, nextPage, excludeMids))
    } else if (cfg.mode === 'pull') {
      // 网易云漫游的 excludeIds 与 QQ 的 excludeMids 同形（都按 mid 收集），直接复用。
      call = Promise.resolve().then(() => api.neteaseRoaming(PULL_ROAMS, excludeMids))
    } else if (cfg.field === 'qishuiScene') {
      call = Promise.resolve().then(() => api.qishuiSceneFeed(excludeMids, false, String(pool.sceneId || 1)))
    } else {
      call = Promise.resolve().then(() => api.qishuiFeed(excludeMids, false))
    }

    call
      .then((res) => {
        // 切上下文（换歌单/清空队列/换场景）后，旧响应不能往新队列追加。
        if (contextKey(bag, playContextRef.current) !== ctxKey) return
        if (!res || res.ok !== true || !Array.isArray(res.list)) return
        // 前端再按稳定身份去一次重：不能只用请求开始时的 seen，另一路已合并的
        // 曲目也要在追加前重新对账，避免同屏重复。
        const latestSeen = new Set(
          [...(pool.list || []), ...(playlistRef.current || [])].map(feedIdentity).filter(Boolean),
        )
        /** @type {Track[]} */
        const fresh = []
        for (const x of res.list) {
          const id = feedIdentity(x)
          if (!id || latestSeen.has(id)) continue
          latestSeen.add(id)
          fresh.push(x)
        }
        const tracks = /** @type {Track[]} */ (fresh.map((x) => toOnlineTrack(x, cfg.src)).filter(Boolean))
        if (tracks.length) {
          emptyStreakRef.current[bag] = 0
          enqueueTracks(tracks)
        }

        setDiscover((d) => {
          const cur = d[cfg.field] || {}
          // 更新器里再按“当前池”过滤一次：两个响应交错时先落地的已经入列，
          // 后落地的 fresh 不能再把同一首追加一遍。
          const curSeen = new Set((cur.list || []).map(feedIdentity).filter(Boolean))
          const add = fresh.filter((x) => {
            const id = feedIdentity(x)
            if (!id || curSeen.has(id)) return false
            curSeen.add(id)
            return true
          })
          if (cfg.mode === 'page') {
            if (!add.length) {
              // 连续空页不能无限“前推 nextPage → effect 重跑 → 再拉”，连续 3 页没有新歌就把 nextPage 置空，等用户重新进入/换池再恢复。
              const streak = (emptyStreakRef.current[bag] || 0) + 1
              emptyStreakRef.current[bag] = streak
              return {
                ...d,
                [cfg.field]: {
                  ...cur,
                  nextPage: streak >= 3 ? null : nextPage + PULL_PAGES,
                  exhausted: streak >= 3,
                },
              }
            }
            return {
              ...d,
              [cfg.field]: {
                ...cur,
                list: [...(cur.list || []), ...add],
                total: (Number(cur.total) || 0) + add.length,
                nextPage:
                  typeof res.nextPage === 'number' && Number.isFinite(res.nextPage)
                    ? res.nextPage
                    : nextPage + PULL_PAGES,
                exhausted: false,
              },
            }
          }
          if (cfg.mode === 'pull') {
            // 漫游没有游标：一次抽不到新歌不代表抽干（随机抽很容易撞上已听），先清掉凭据让 effect 再试，
            // 连续 ROAM_EMPTY_LIMIT 次都空才置 hasMore=false 停下，避免对上游变成无限轮询。
            const streak = add.length ? 0 : (emptyStreakRef.current[bag] || 0) + 1
            emptyStreakRef.current[bag] = streak
            if (!add.length) lastTokenRef.current[bag] = ''
            return {
              ...d,
              [cfg.field]: {
                ...cur,
                list: add.length ? [...(cur.list || []), ...add] : cur.list || [],
                total: (Number(cur.total) || 0) + add.length,
                hasMore: streak < ROAM_EMPTY_LIMIT,
              },
            }
          }
          // 汽水 feed 型：追加新歌 + 更新 hasMore（无新歌或官方说没了就停，避免死循环）
          return {
            ...d,
            [cfg.field]: {
              ...cur,
              list: [...(cur.list || []), ...add],
              total: (Number(cur.total) || 0) + add.length,
              hasMore: res.hasMore !== false && add.length > 0,
            },
          }
        })
      })
      .catch(() => {
        // 失败允许重试：只在同一上下文内清掉凭据锁
        if (contextKey(bag, playContextRef.current) === ctxKey) lastTokenRef.current[bag] = ''
      })
      .finally(() => {
        if (loadingRef.current[bag] === reqId) loadingRef.current[bag] = 0
      })
  }, [current, playlist, playContextRef, shuffleBagRef, enqueueTracks, setDiscover, discover])
}
