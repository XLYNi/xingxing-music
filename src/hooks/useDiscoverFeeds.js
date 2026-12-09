import { useCallback, useEffect, useRef, useState } from 'react'
import { normalizeFeedResult } from '../lib/discoverFeeds.js'
import useDiscoverRetry from './useDiscoverRetry.js'
import useDiscoverScope from './useDiscoverScope.js'
import useDiscoverMergedTracks from './useDiscoverMergedTracks.js'
import useDiscoverReqLocks from './useDiscoverReqLocks.js'
import { ElectronAPI } from '../lib/trackUtils.js'
import { LX_RETRY_MS, LX_TTL_MS, isLxStale, withTimeout } from '../lib/lxFreshness.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').FeedBoard} FeedBoard */
/** @typedef {import('../types/models').FeedResult} FeedResult */
/** @typedef {import('../types/models').DiscoverState} DiscoverState */
/** @typedef {{ key: string, epoch: number }} ScopeRecord */
/** @typedef {Record<string, boolean>} RequestLocks */

/*
 * 发现页与落雪榜单的首屏加载。负责 QQ / 网易云 / 汽水发现页的自动加载、
 * 落雪榜单首屏请求、按来源独立的请求锁与指数退避重试、退出登录后的清卡。
 * App 只持有 discover 数据与页面状态。
 */
/**
 * @param {{
 *   nav: string,
 *   view: string,
 *   statuses: Record<string, { loggedIn?: boolean }>,
 *   setDiscover: import('react').Dispatch<import('react').SetStateAction<DiscoverState>>,
 *   setLxToplists: import('react').Dispatch<import('react').SetStateAction<FeedBoard[]>>,
 *   lxToplistsAt?: number,
 *   onLxToplistsLoaded?: (at: number) => void,
 * }} args
 */
export default function useDiscoverFeeds({
  nav,
  view,
  statuses,
  setDiscover,
  setLxToplists,
  lxToplistsAt = 0,
  onLxToplistsLoaded,
}) {
  const { discoverRetryTick, setDiscoverRetryTick, discoverRetryRef, scheduleDiscoverRetry } =
    useDiscoverRetry({ nav, view })
  const { scopeRefs, enterScope, optional } = useDiscoverScope()
  const { qishuiReqRef, qishuiWasInPageRef, neteaseReqRef, qqReqRef, lxExploreReqRef } = useDiscoverReqLocks()
  const mergeTracks = useDiscoverMergedTracks({ setDiscover })

  useEffect(() => {
    // 无论是否停留在 QQ 页都先换代次：离开页面/登出后，旧请求不能再回填。
    const epoch = enterScope('qq', `${nav}|${view}|${statuses.qq.loggedIn}`)
    if (nav !== 'qq' || view !== 'browse') return
    const api = ElectronAPI()
    if (!api?.qqGuess) return
    // 用请求锁保证每个接口只发一次，依赖数组不带 discover 自身字段，避免"失败 → 回填新对象 → 依赖变化 → 再次请求"的无限循环。
    /** @param {string} key @param {FeedResult} res */
    const put = (key, res) => {
      res = normalizeFeedResult(res)
      if (epoch !== scopeRefs.current.qq.epoch) {
        // 旧作用域的响应不能回填，但必须释放它占的请求锁；否则重新进入页面后
        // effect 会看到锁仍为 true，一直不再发请求。
        req[key] = false
        setDiscoverRetryTick((n) => n + 1)
        return
      }
      if (!res) {
        req[key] = false
        return
      }
      // ok:false 是接口明确失败，必须释放请求锁并安排该源自己的退避重试。
      if (res && res.ok === false) {
        req[key] = false
        scheduleDiscoverRetry(key)
      } else if (res && res.ok === true) {
        // 成功但零首（上游空壳已经由主进程转成 ok:false，这里再兜一层）：
        // 成功后锁不释放是常态，但空结果必须放锁并重试，否则这张卡会一直空到重启。
        if (!Array.isArray(res.list) || !res.list.length) {
          req[key] = false
          // 只有"永远该有内容"的推荐卡才值得重试：收藏为空是账号的真实状态，
          // 对它退避重试等于给零收藏账号挂了一个每 60s 一次的上游请求，永远不会停。
          if (key === 'recommend' || key === 'radio') scheduleDiscoverRetry(key)
        } else if (res.partial) {
          // 主进程已取到一部分但分页/详情有失败时，先展示已有内容，再退避补全。
          req[key] = false
          scheduleDiscoverRetry(key)
        } else delete discoverRetryRef.current[key]
      }
      setDiscover((d) => ({ ...d, [key]: res }))
    }
    const fail = () => ({ ok: false, msg: '加载失败' })
    const req = qqReqRef.current
    // 猜你想听：QQ 官方个性化推荐（雷达），先 3 页出卡，再后台补到 8 页
    // 播到队尾仍由 useEndlessFeed 用 startPage/excludeMids 续拉。
    if (!req.recommend) {
      req.recommend = true
      optional(api.qqGuess, 3)
        .then((res) => {
          put('recommend', res)
          if (res?.ok && res.list?.length) {
            const seen = res.list.map((t) => t.mid || t.id).filter(Boolean)
            mergeTracks('recommend', res, () => optional(api.qqGuess, 5, 0, 3, seen))
          }
        })
        .catch(() => {
          req.recommend = false
          put('recommend', fail())
        })
    }
    // 猜你喜欢电台（get_radio_track id=99），同样先 3 页再补 5 页。
    if (!req.radio && api.qqRadioTrack) {
      req.radio = true
      optional(api.qqRadioTrack, 3)
        .then((res) => {
          put('radio', res)
          if (res?.ok && res.list?.length) {
            const seen = res.list.map((t) => t.mid || t.id).filter(Boolean)
            mergeTracks('radio', res, () => optional(api.qqRadioTrack, 5, 0, 3, seen))
          }
        })
        .catch(() => {
          req.radio = false
          put('radio', fail())
        })
    }
    // 热歌榜（无需登录，入口卡 → 列表，取全部）
    if (!req.hot && api.qqHot) {
      req.hot = true
      optional(api.qqHot)
        .then((res) => put('hot', res))
        .catch(() => {
          req.hot = false
          put('hot', fail())
        })
    }
    // 收藏（需登录）：先拉前 100 首立刻出卡（374 首全量翻 4 页要 2.4s），剩下的从 start=100 后台补齐再合并——总数用首屏那次返回的 total，不受补页影响。
    if (statuses.qq.loggedIn) {
      if (!req.favorite) {
        req.favorite = true
        optional(api.qqFavorite, 100)
          .then((res) => {
            put('favorite', res)
            const list = res.list
            if (res?.ok && list?.length && Number(res.total) > list.length) {
              mergeTracks('favorite', res, () => optional(api.qqFavorite, 0, list.length))
            }
          })
          .catch(() => {
            req.favorite = false
            put('favorite', fail())
          })
      }
    } else {
      // 退出登录后清空收藏数据和请求标记，下次登录可重新拉取。
      // 用函数式 setState 读取最新值，不把 discover 放进依赖，也不依赖渲染期 ref。
      req.favorite = false
      setDiscover((d) => (d.favorite ? { ...d, favorite: null } : d))
    }
    // 只跟登录态走；数据清理由函数式更新完成，effect 不会因 discover 回填而重跑。
  }, [
    nav,
    view,
    statuses.qq.loggedIn,
    discoverRetryTick,
    scheduleDiscoverRetry,
    mergeTracks,
    setDiscover,
    scopeRefs,
    enterScope,
    optional,
    qqReqRef,
    discoverRetryRef,
    setDiscoverRetryTick,
  ])

  // 只拉官方榜单（24 张，约 32 个上游请求），先把卡片放出来
  // 酷我聚合榜（约 40 个请求）改由 App 在主题歌单/热度推荐落地后再发，否则这批请求会把默认加载的搜索全部挤到队尾。
  //
  // 新鲜度：成功过按 TTL 复用，失败过按更短的冷却重试。effect 会因上游 setter
  // 或父级重渲染而多次重跑，没有这层判断就会变成请求风暴。
  const lxAttemptAtRef = useRef(0)
  const lxForceRef = useRef(false)
  const [lxToplistsTick, setLxToplistsTick] = useState(0)
  const [lxToplistsLoading, setLxToplistsLoading] = useState(false)
  /** @param {boolean} [force] 传 true 跳过新鲜度判断，用于手动刷新 */
  const refreshLxToplists = useCallback((force = false) => {
    if (force) lxForceRef.current = true
    setLxToplistsTick((n) => n + 1)
  }, [])

  useEffect(() => {
    if (nav !== 'lx' || view !== 'browse') return
    const force = lxForceRef.current
    lxForceRef.current = false
    if (!force) {
      const ttl = lxToplistsAt ? LX_TTL_MS : LX_RETRY_MS
      if (lxAttemptAtRef.current && !isLxStale(lxAttemptAtRef.current, Date.now(), ttl)) return
    }
    const api = ElectronAPI()
    if (!api?.lxToplist || lxExploreReqRef.current) return
    lxExploreReqRef.current = true
    lxAttemptAtRef.current = Date.now()
    setLxToplistsLoading(true)
    void (async () => {
      /** @type {FeedBoard[]} */
      let official = []
      try {
        const res = await withTimeout(api.lxToplist(), 20000, null)
        official = res?.ok && Array.isArray(res.boards) ? res.boards : []
      } catch {
        official = []
      }
      if (official.length) {
        // 官方榜单刷新时保留已追加的酷我聚合榜，否则它们会从页面上消失。
        setLxToplists((prev) => {
          const base = Array.isArray(prev) ? prev : []
          const kw = base.filter((b) => String(b?.id || '').startsWith('kw-'))
          return kw.length ? [...official, ...kw] : official
        })
        onLxToplistsLoaded?.(Date.now())
      }
      // 酷我快照只读 peek：有快照立即补到 28 张，不必等主题歌单/热度推荐加载完。
      if (typeof api.lxToplistKwPeek === 'function') {
        try {
          const peek = await withTimeout(api.lxToplistKwPeek(), 20000, null)
          const cached = peek?.ok && Array.isArray(peek.boards) ? peek.boards : []
          if (cached.length) {
            setLxToplists((prev) => {
              const base = Array.isArray(prev) ? prev : []
              const seen = new Set(base.map((b) => b?.id))
              const add = /** @type {FeedBoard[]} */ (cached).filter((b) => b && !seen.has(b.id))
              return add.length ? [...base, ...add] : base
            })
          }
        } catch {}
      }
      // 无论成败都释放：成功靠时间戳挡住重复请求，失败靠 60 秒冷却。
      lxExploreReqRef.current = false
      setLxToplistsLoading(false)
    })()
  }, [nav, view, lxToplistsTick, lxToplistsAt, setLxToplists, onLxToplistsLoaded, lxExploreReqRef])

  useEffect(() => {
    const epoch = enterScope('netease', `${nav}|${view}|${statuses.netease.loggedIn}`)
    if (nav !== 'netease' || view !== 'browse') return
    const api = ElectronAPI()
    if (!api?.neteaseHeartbeat) return
    // 数据回填只在同一请求作用域内生效：登出/切页后旧响应不能把卡片改回已登录数据。
    /** @param {string} key @param {FeedResult} res */
    const put = (key, res) => {
      res = normalizeFeedResult(res)
      // 状态字段名和请求锁名不一致，释放锁必须映射回 favorite/heartbeat/roaming/radar。
      const lockKey =
        key === 'neteaseFavorite'
          ? 'favorite'
          : key === 'neteaseHeartbeat'
            ? 'heartbeat'
            : key === 'neteaseRoaming'
              ? 'roaming'
              : key === 'neteaseRadar'
                ? 'radar'
                : key
      if (epoch !== scopeRefs.current.netease.epoch) {
        // 旧作用域的响应不能回填，但必须释放它占的请求锁；否则重新进入页面后
        // effect 会看到锁仍为 true，一直不再发请求。
        req[lockKey] = false
        setDiscoverRetryTick((n) => n + 1)
        return
      }
      if (!res) {
        req[lockKey] = false
        return
      }
      if (res.ok === false) {
        req[lockKey] = false
        scheduleDiscoverRetry(key)
      } else if (res && res.ok === true) {
        // 部分失败时先展示已有内容，并继续退避补全，不能把截断结果当成完整成功。
        if (res.partial) {
          req[lockKey] = false
          scheduleDiscoverRetry(key)
        } else delete discoverRetryRef.current[key]
      }
      setDiscover((d) => ({ ...d, [key]: res }))
    }
    const fail = () => ({ ok: false, msg: '加载失败' })
    const req = neteaseReqRef.current
    if (statuses.netease.loggedIn) {
      if (!req.favorite) {
        req.favorite = true
        // 失败要解锁：否则卡片永远停在"加载失败"，再进此页也不会重试
        optional(api.neteaseFavorite)
          .then((res) => put('neteaseFavorite', res))
          .catch(() => {
            req.favorite = false
            put('neteaseFavorite', fail())
          })
      }
    } else {
      req.favorite = false
      setDiscover((d) => (d.neteaseFavorite?.ok ? { ...d, neteaseFavorite: null } : d))
    }
    // 心动模式 / 私人漫游 / 私人雷达（均需登录）
    if (statuses.netease.loggedIn) {
      if (!req.heartbeat) {
        req.heartbeat = true
        optional(api.neteaseHeartbeat)
          .then((res) => put('neteaseHeartbeat', res))
          .catch(() => {
            req.heartbeat = false
            put('neteaseHeartbeat', fail())
          })
      }
      if (!req.roaming) {
        req.roaming = true
        // 漫游每次只返回 2–4 首，凑 20 首要串行拉 20 次（实测 ≈6.7s）。
        // 首屏只等 6 次（≈2s），剩下 14 次后台补齐再合并。
        optional(api.neteaseRoaming, 6)
          .then((res) => {
            put('neteaseRoaming', res)
            if (res?.ok && res.list?.length) {
              const seen = res.list.map((t) => t.id || t.mid).filter(Boolean)
              mergeTracks('neteaseRoaming', res, () => optional(api.neteaseRoaming, 14, seen))
            }
          })
          .catch(() => {
            req.roaming = false
            put('neteaseRoaming', fail())
          })
      }
      if (!req.radar) {
        req.radar = true
        optional(api.neteaseRadar)
          .then((res) => put('neteaseRadar', res))
          .catch(() => {
            req.radar = false
            put('neteaseRadar', fail())
          })
      }
    } else {
      // 退出登录后清空这三张卡数据和请求标记；复用同一个 req 对象，让仍在途的旧响应也能释放真实 ref 上的锁。
      req.favorite = false
      req.heartbeat = false
      req.roaming = false
      req.radar = false
      setDiscover((d) =>
        d.neteaseHeartbeat || d.neteaseRoaming || d.neteaseRadar
          ? { ...d, neteaseHeartbeat: null, neteaseRoaming: null, neteaseRadar: null }
          : d,
      )
    }
  }, [
    nav,
    view,
    statuses.netease.loggedIn,
    discoverRetryTick,
    scheduleDiscoverRetry,
    mergeTracks,
    setDiscover,
    scopeRefs,
    enterScope,
    optional,
    neteaseReqRef,
    discoverRetryRef,
    setDiscoverRetryTick,
  ])

  useEffect(() => {
    const epoch = enterScope('qishui', `${nav}|${view}|${statuses.qishui.loggedIn}`)
    // 匿名推荐流的独立页面代次：登录态变化不会换代次，响应仍可回填。
    const pageEpoch = enterScope('qishuiPage', `${nav}|${view}`)
    const inQishuiPage = nav === 'qishui' && view === 'browse'
    // 离开汽水发现页时记录状态；下一次进入时据此把账号态卡片解锁重拉。
    if (!inQishuiPage) {
      qishuiWasInPageRef.current = false
      return
    }
    const justEntered = !qishuiWasInPageRef.current
    qishuiWasInPageRef.current = true
    const api = ElectronAPI()
    if (!api?.qishuiFeed) return
    // 不要因切页 cleanup 丢弃进行中的请求结果：req 锁保证每个请求只发一次，若这里再 cancelled 掉回填，切走再切回就永久停在「加载中」。App 不卸载，setState 安全。
    const req = qishuiReqRef.current
    // 每次进入汽水页都重新拉一次红心/最近播放（账号态，会随手机端收藏变化）
    // 推荐流/场景电台是匿名内容流，保持请求锁不重复拉。
    if (justEntered && statuses.qishui.loggedIn) {
      req.liked = false
      req.recent = false
    }
    /** @param {string} key @param {FeedResult} res */
    const put = (key, res) => {
      res = normalizeFeedResult(res)
      // 状态字段名（qishuiFeed/qishuiScene）和请求锁名（feed/scene）不是同一套，释放锁时必须映射回去，否则旧响应只会在 req 上新增 qishuiFeed=false，真正的
      // feed/scene 锁仍是 true，页面就会永久停在“推荐加载中…”。
      const lockKey =
        key === 'qishuiFeed'
          ? 'feed'
          : key === 'qishuiScene'
            ? 'scene'
            : key === 'qishuiLiked'
              ? 'liked'
              : key === 'qishuiRecent'
                ? 'recent'
                : key
      const anon = key === 'qishuiFeed' || key === 'qishuiScene'
      const activeEpoch = anon ? pageEpoch : epoch
      const currentEpoch = anon ? scopeRefs.current.qishuiPage.epoch : scopeRefs.current.qishui.epoch
      if (activeEpoch !== currentEpoch) {
        // 旧作用域的响应不能回填，但必须释放它占的请求锁；否则重新进入页面后
        // effect 会看到锁仍为 true，一直不再发请求。
        req[lockKey] = false
        setDiscoverRetryTick((n) => n + 1)
        return
      }
      if (!res) {
        req[lockKey] = false
        return
      }
      if (res.ok === false) {
        req[lockKey] = false
        scheduleDiscoverRetry(key)
      } else if (res && res.ok === true) {
        // 部分失败时先展示已有内容，并继续退避补全，不能把截断结果当成完整成功。
        if (res.partial) {
          req[lockKey] = false
          scheduleDiscoverRetry(key)
        } else delete discoverRetryRef.current[key]
      }
      setDiscover((d) => ({ ...d, [key]: res }))
    }
    const fail = () => ({ ok: false, msg: '加载失败', list: [] })
    if (statuses.qishui.loggedIn) {
      if (!req.liked) {
        req.liked = true
        optional(api.qishuiLiked)
          .then((res) => put('qishuiLiked', res))
          .catch(() => {
            req.liked = false
            put('qishuiLiked', fail())
          })
      }
      if (!req.recent) {
        req.recent = true
        optional(api.qishuiRecent)
          .then((res) => put('qishuiRecent', res))
          .catch(() => {
            req.recent = false
            put('qishuiRecent', fail())
          })
      }
    }
    // 车机协议匿名即可拉推荐流/场景电台（只有红心和最近播放需要登录态），因此这两张卡不放在登录门槛内，避免未登录时场景卡一直空着。
    if (!req.feed) {
      req.feed = true
      optional(api.qishuiFeed)
        .then((res) => put('qishuiFeed', res))
        .catch(() => {
          req.feed = false
          put('qishuiFeed', fail())
        })
    }
    if (!req.scene) {
      req.scene = true
      optional(api.qishuiSceneFeed)
        .then((res) => put('qishuiScene', res))
        .catch(() => {
          req.scene = false
          put('qishuiScene', fail())
        })
    }
    if (!statuses.qishui.loggedIn) {
      // 退出登录只清账号态卡片（喜欢/最近播放）；推荐流/场景电台匿名可用，不能一起清。
      // 注意：这里必须复用同一个 req 对象，只解锁账号态字段。若整体替换成
      // { ...req, liked:false, recent:false }，旧请求回填时释放的是旧对象上的锁，新 ref 仍带着 feed/scene=true，登录态随后就绪时会永远跳过推荐请求。
      req.liked = false
      req.recent = false
      setDiscover((d) =>
        d.qishuiLiked || d.qishuiRecent ? { ...d, qishuiLiked: null, qishuiRecent: null } : d,
      )
    }
  }, [
    nav,
    view,
    statuses.qishui.loggedIn,
    discoverRetryTick,
    scheduleDiscoverRetry,
    setDiscover,
    scopeRefs,
    enterScope,
    optional,
    qishuiReqRef,
    qishuiWasInPageRef,
    discoverRetryRef,
    setDiscoverRetryTick,
  ])

  return { refreshLxToplists, lxToplistsLoading }
}
