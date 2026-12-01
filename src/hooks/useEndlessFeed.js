import { useEffect, useRef } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'
import { toOnlineTrack } from '../lib/trackParse.js'

/*
 * N-ENDLESS：官方推荐流无限续拉。两种官方机制：- QQ「猜你喜欢电台 / 私人雷达」：分页型，startPage 递增 + excludeMids 去重 + nextPage。- 汽水「推荐流 /
 * 场景电台」：feed 型，回传 playedMedia（已入队曲目），服务器据此推
 * 不重复的新歌，靠 hasMore 判断是否还有；这才是汽水官方 song-tab feed 的连续拉机制。两者都在「当前正播该场景池」且「洗牌袋剩余 ≤ TAIL_THRESHOLD 首」时自动续拉，
 * 追加到播放队列与场景池，实现无限流。对播放内核零改动：只复用已有 enqueueTracks。
 */

// bagKey → discover 字段 + 续拉 API + 机制类型 + 曲目来源
const POOL = {
  'discover-radio': { field: 'radio', api: 'qqRadioTrack', mode: 'page', src: 'qq' },
  'discover-rec': { field: 'recommend', api: 'qqGuess', mode: 'page', src: 'qq' },
  'qishui-feed': { field: 'qishuiFeed', api: 'qishuiFeed', mode: 'feed', src: 'qishui' },
  'qishui-scene': { field: 'qishuiScene', api: 'qishuiSceneFeed', mode: 'feed', src: 'qishui' },
}

// 剩余多少首未播时触发续拉
const TAIL_THRESHOLD = 8
// QQ 分页型每次续拉多少页
const PULL_PAGES = 6

// 收集已在队列 / 场景池里的 mid，作为去重的 playedMedia。
function collectMids(list, playlist) {
  const seen = new Set()
  const mids = []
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
  const loadingRef = useRef({})
  const lastTokenRef = useRef({})
  const emptyStreakRef = useRef({})
  const lastCtxRef = useRef({})
  const reqSeqRef = useRef(0)

  useEffect(() => {
    if (!current) return
    const ctxAtStart = playContextRef.current
    const bag = ctxAtStart?.bagKey
    const cfg = POOL[bag]
    if (!cfg) return
    // 同一 bagKey 也可能是新队列：上下文对象变了就清掉旧凭据/锁，允许重新续拉。
    if (lastCtxRef.current[bag] !== ctxAtStart) {
      lastCtxRef.current[bag] = ctxAtStart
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

    // 续拉凭据 + 终止判断（两种机制不同）
    let token
    if (cfg.mode === 'page') {
      if (!Number.isFinite(pool.nextPage)) return
      token = String(pool.nextPage)
    } else {
      // 汽水：hasMore=false 时停止拉取；用当前池长度做凭据，池变长后可继续拉下一批。
      if (pool.hasMore === false) return
      token = String((pool.list || []).length)
    }
    if (lastTokenRef.current[bag] === token) return

    const api = ElectronAPI()
    const fn = api?.[cfg.api]
    if (!fn) return

    const reqId = ++reqSeqRef.current
    loadingRef.current[bag] = reqId
    lastTokenRef.current[bag] = token

    const { mids: excludeMids, seen } = collectMids(pool.list, playlist)

    // 发起续拉：QQ 传分页参数；汽水传 playedMids + isFirst=false（场景卡再多带 sceneModeId）
    let call
    if (cfg.mode === 'page') {
      call = Promise.resolve().then(() => fn(PULL_PAGES, 0, pool.nextPage, excludeMids))
    } else if (cfg.field === 'qishuiScene') {
      call = Promise.resolve().then(() => fn(excludeMids, false, pool.sceneId || 1))
    } else {
      call = Promise.resolve().then(() => fn(excludeMids, false))
    }

    call
      .then((res) => {
        // 切上下文（换歌单/清空队列/换场景）后，旧响应不能往新队列追加。
        if (playContextRef.current !== ctxAtStart) return
        if (!res || res.ok !== true || !Array.isArray(res.list)) return
        // 前端再按 mid 去一次重，避免官方偶发返回已在池里的歌导致重复入队
        const fresh = res.list.filter((x) => {
          const m = String(x?.mid || '')
          return m && !seen.has(m)
        })
        const tracks = fresh.map((x) => toOnlineTrack(x, cfg.src)).filter(Boolean)
        if (tracks.length) {
          emptyStreakRef.current[bag] = 0
          enqueueTracks(tracks)
        }

        setDiscover((d) => {
          const cur = d[cfg.field] || {}
          if (cfg.mode === 'page') {
            if (!fresh.length) {
              // 连续空页不能无限“前推 nextPage → effect 重跑 → 再拉”，连续 3 页没有新歌就把 nextPage 置空，等用户重新进入/换池再恢复。
              const streak = (emptyStreakRef.current[bag] || 0) + 1
              emptyStreakRef.current[bag] = streak
              return {
                ...d,
                [cfg.field]: {
                  ...cur,
                  nextPage: streak >= 3 ? null : pool.nextPage + PULL_PAGES,
                  exhausted: streak >= 3,
                },
              }
            }
            return {
              ...d,
              [cfg.field]: {
                ...cur,
                list: [...(cur.list || []), ...fresh],
                total: (Number(cur.total) || 0) + fresh.length,
                nextPage: Number.isFinite(res.nextPage) ? res.nextPage : pool.nextPage + PULL_PAGES,
                exhausted: false,
              },
            }
          }
          // 汽水 feed 型：追加新歌 + 更新 hasMore（无新歌或官方说没了就停，避免死循环）
          return {
            ...d,
            [cfg.field]: {
              ...cur,
              list: [...(cur.list || []), ...fresh],
              total: (Number(cur.total) || 0) + fresh.length,
              hasMore: res.hasMore !== false && fresh.length > 0,
            },
          }
        })
      })
      .catch(() => {
        // 失败允许重试：只在同一上下文内清掉凭据锁
        if (playContextRef.current === ctxAtStart) lastTokenRef.current[bag] = ''
      })
      .finally(() => {
        if (loadingRef.current[bag] === reqId) loadingRef.current[bag] = 0
      })
  }, [current, playlist, playContextRef, shuffleBagRef, enqueueTracks, setDiscover, discover])
}
