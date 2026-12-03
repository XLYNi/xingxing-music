import { useCallback, useEffect, useRef, useState } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {{ ok?: boolean, msg?: string, list?: Track[], partial?: boolean, total?: number, boards?: any[], [field: string]: any }} FeedResult */
/** @typedef {Record<string, FeedResult | null>} DiscoverState */
/** @typedef {{ key: string, epoch: number }} ScopeRecord */
/** @typedef {Record<string, boolean>} RequestLocks */

/*
 * 发现页与落雪榜单的首屏加载。负责 QQ / 网易云 / 汽水发现页的自动加载、
 * 落雪榜单首屏请求、按来源独立的请求锁与指数退避重试、退出登录后的清卡。
 * App 只持有 discover 数据与页面状态。
 */

// 统一发现页响应形状：ok:true 却没有 list、list 里混入无标识对象时，
// 不能把空数组当“成功空态”写进卡片，否则页面既不显示内容也不报错。
/** @param {any} res @returns {FeedResult} */
function normalizeFeedResult(res) {
  if (!res || typeof res !== 'object') return { ok: false, msg: '加载失败', list: [] }
  if (res.ok !== true) return res
  if (!Array.isArray(res.list)) {
    return { ...res, ok: false, msg: res.msg || '接口返回格式异常', list: [] }
  }
  const list = res.list
    .filter((/** @type {any} */ t) => t && typeof t === 'object')
    .map((/** @type {any} */ t) => {
      const id = t.key || t.mid || t.id || t.songmid
      return id ? (t.key ? t : { ...t, key: String(id) }) : null
    })
    .filter(Boolean)
  return { ...res, list: /** @type {Track[]} */ (list) }
}
/**
 * @param {{
 *   nav: string,
 *   view: string,
 *   statuses: Record<string, { loggedIn?: boolean }>,
 *   setDiscover: import('react').Dispatch<import('react').SetStateAction<any>>,
 *   setLxToplists: import('react').Dispatch<import('react').SetStateAction<any>>,
 * }} args
 */
export default function useDiscoverFeeds({ nav, view, statuses, setDiscover, setLxToplists }) {
  // 发现页失败自动重试：按卡片/源独立计数，最多 3 次指数退避；切页时清零。
  const [discoverRetryTick, setDiscoverRetryTick] = useState(0)
  /** @type {import('react').MutableRefObject<Record<string, number>>} */
  const discoverRetryRef = useRef({})
  /** @type {import('react').MutableRefObject<ReturnType<typeof setTimeout> | 0>} */
  const discoverRetryTimerRef = useRef(0)
  /** @type {(source: string) => void} */
  const scheduleDiscoverRetry = useCallback((source) => {
    const key = String(source || 'global')
    const count = (discoverRetryRef.current[key] || 0) + 1
    if (count > 3) {
      // 快速重试预算用完后不要永久钉在失败态：每 60 秒再轻量补一次，网络恢复、登录态刚就绪或上游限流解除后卡片能自愈。
      discoverRetryRef.current[key] = count
      clearTimeout(discoverRetryTimerRef.current)
      discoverRetryTimerRef.current = setTimeout(() => setDiscoverRetryTick((n) => n + 1), 60 * 1000)
      return
    }
    discoverRetryRef.current[key] = count
    clearTimeout(discoverRetryTimerRef.current)
    discoverRetryTimerRef.current = setTimeout(() => setDiscoverRetryTick((n) => n + 1), 700 * 2 ** count)
  }, [])
  useEffect(() => () => clearTimeout(discoverRetryTimerRef.current), [])
  // 每次切页重置重试预算，重新进入的页面仍有机会自愈
  useEffect(() => {
    discoverRetryRef.current = {}
    clearTimeout(discoverRetryTimerRef.current)
  }, [nav, view])

  // 请求作用域代次：nav/view/登录态变化才作废旧响应；重试 tick 不换代次，否则一个源失败触发的重试会丢弃另一个仍在途源的合法结果。
  const scopeRefs = useRef(
    /** @type {Record<string, ScopeRecord>} */ ({
      qq: { key: '', epoch: 0 },
      netease: { key: '', epoch: 0 },
      qishui: { key: '', epoch: 0 },
      // 汽水推荐流/场景电台是匿名内容流，只跟页面作用域绑定；登录态变化不能把它们
      // 判成旧响应，否则登录状态一就绪就会把仍在途的首屏请求丢弃并重发一份，底层 feed 又是串行的，首屏会被硬生生拖成 30 秒以上。
      qishuiPage: { key: '', epoch: 0 },
    }),
  )
  /** @param {string} name @param {string} key @returns {number} */
  const enterScope = (name, key) => {
    const rec = scopeRefs.current[name]
    if (rec.key !== key) {
      rec.key = key
      rec.epoch += 1
    }
    return rec.epoch
  }
  // 可选 API 统一包一层：方法缺失时返回 null，避免对 undefined 调用 .catch。
  /** @param {any} fn @param {...any} args @returns {Promise<any>} */
  const optional = (fn, ...args) =>
    typeof fn === 'function'
      ? Promise.resolve(fn(...args))
      : Promise.resolve({ ok: false, msg: '当前版本不支持该接口' })

  // 三路请求去重锁：避免 effect 因其他卡片数据回填反复重跑而重复发起慢速请求
  /** @type {import('react').MutableRefObject<RequestLocks>} */
  const qishuiReqRef = useRef({ liked: false, recent: false, feed: false, scene: false })
  // 记录上一次是否停留在汽水发现页；从其它页/详情页切回时解锁账号态卡片重拉，让手机上新收藏的歌在切回汽水页后立即可见（无需重载应用）。
  const qishuiWasInPageRef = useRef(false)
  /** @type {import('react').MutableRefObject<RequestLocks>} */
  const neteaseReqRef = useRef({ favorite: false, heartbeat: false, roaming: false, radar: false })
  /** @type {import('react').MutableRefObject<RequestLocks>} */
  const qqReqRef = useRef({ favorite: false, recommend: false, radio: false, hot: false })
  const lxExploreReqRef = useRef(false) // 落雪榜单请求去重

  // 后台补页：首屏先给一小批，剩下的慢请求回来后按 key 去重合并进同一个池。
  // 失败静默——补页只是把池子做大，失败不影响已经画出来的卡片。
  // base 是首屏那一次写进池子的响应对象本身：只有池子还是它（没被重拉/换账号覆盖）才合并，用对象身份判断而不是 epoch——effect 因登录态等依赖重跑会换代次，但那时不该丢掉在途补页。
  /** @type {(key: string, base: FeedResult, run: () => Promise<any>) => void} */
  const mergeTracks = useCallback(
    (key, base, run) => {
      run()
        .then((res) => {
          res = normalizeFeedResult(res)
          if (!res?.ok || !Array.isArray(res.list) || !res.list.length) return
          setDiscover((/** @type {any} */ d) => {
            const cur = d[key]
            if (!cur || cur !== base) return d
            const list = cur.list || []
            const seen = new Set(list.map((/** @type {any} */ t) => String(t.key || t.mid || t.id || '')))
            const add = res.list
              .filter(Boolean)
              .filter((/** @type {any} */ t) => !seen.has(String(t.key || t.mid || t.id || '')))
            if (!add.length) return d
            const merged = list.concat(add)
            // total 保留首屏那次返回的真实总数（收藏 374 首），补页把它改小会显示成 100。
            return {
              ...d,
              [key]: {
                ...cur,
                list: merged,
                total: Math.max(Number(cur.total) || 0, merged.length),
              },
            }
          })
        })
        .catch(() => {})
    },
    [setDiscover],
  )

  // ---------- QQ 发现页：收藏 / 推荐 / 热歌榜 ----------
  useEffect(() => {
    // 无论是否停留在 QQ 页都先换代次：离开页面/登出后，旧请求不能再回填。
    const epoch = enterScope('qq', `${nav}|${view}|${statuses.qq.loggedIn}`)
    if (nav !== 'qq' || view !== 'browse') return
    const api = ElectronAPI()
    if (!api?.qqGuess) return
    // 用请求锁保证每个接口只发一次，依赖数组不带 discover 自身字段，避免"失败 → 回填新对象 → 依赖变化 → 再次请求"的无限循环。
    /** @param {string} key @param {any} res */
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
        // 主进程已取到一部分但分页/详情有失败时，先展示已有内容，再退避补全。
        if (res.partial) {
          req[key] = false
          scheduleDiscoverRetry(key)
        } else delete discoverRetryRef.current[key]
      }
      setDiscover((/** @type {any} */ d) => ({ ...d, [key]: res }))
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
            const seen = res.list.map((/** @type {any} */ t) => t.mid || t.id).filter(Boolean)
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
            const seen = res.list.map((/** @type {any} */ t) => t.mid || t.id).filter(Boolean)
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
            if (res?.ok && res.list?.length && Number(res.total) > res.list.length) {
              mergeTracks('favorite', res, () => optional(api.qqFavorite, 0, res.list.length))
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
      setDiscover((/** @type {any} */ d) => (d.favorite ? { ...d, favorite: null } : d))
    }
    // 只跟登录态走；数据清理由函数式更新完成，effect 不会因 discover 回填而重跑。
  }, [nav, view, statuses.qq.loggedIn, discoverRetryTick, scheduleDiscoverRetry, mergeTracks, setDiscover])

  // ---------- 落雪聚合页：官方榜单 ----------
  // 只拉官方榜单（24 张，约 32 个上游请求），先把卡片放出来
  // 酷我聚合榜（约 40 个请求）改由 App 在主题歌单/热度推荐落地后再发，否则这批请求会把默认加载的搜索全部挤到队尾。
  useEffect(() => {
    if (nav !== 'lx' || view !== 'browse') return
    const api = ElectronAPI()
    if (!api?.lxToplist || lxExploreReqRef.current) return
    lxExploreReqRef.current = true
    void (async () => {
      /** @type {any[]} */
      let official = []
      try {
        const res = await api.lxToplist()
        official = res?.ok && Array.isArray(res.boards) ? res.boards : []
      } catch {
        official = []
      }
      setLxToplists(official)
      // 酷我快照只读 peek：有快照立即补到 28 张，不必等主题歌单/热度推荐加载完。
      if (typeof api.lxToplistKwPeek === 'function') {
        try {
          const peek = await api.lxToplistKwPeek()
          const cached = peek?.ok && Array.isArray(peek.boards) ? peek.boards : []
          if (cached.length) {
            setLxToplists((/** @type {any} */ prev) => {
              const base = Array.isArray(prev) ? prev : []
              const seen = new Set(base.map((/** @type {any} */ b) => b?.id))
              const add = cached.filter((/** @type {any} */ b) => b && !seen.has(b.id))
              return add.length ? [...base, ...add] : base
            })
          }
        } catch {}
      }
      // 官方榜单为空才释放锁，允许切走再切回重试
      if (!official.length) lxExploreReqRef.current = false
    })()
  }, [nav, view, setLxToplists])

  // ---------- 网易云发现页：收藏 / 心动 / 漫游 / 雷达 ----------
  useEffect(() => {
    const epoch = enterScope('netease', `${nav}|${view}|${statuses.netease.loggedIn}`)
    if (nav !== 'netease' || view !== 'browse') return
    const api = ElectronAPI()
    if (!api?.neteaseHeartbeat) return
    // 数据回填只在同一请求作用域内生效：登出/切页后旧响应不能把卡片改回已登录数据。
    /** @param {string} key @param {any} res */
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
      setDiscover((/** @type {any} */ d) => ({ ...d, [key]: res }))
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
      setDiscover((/** @type {any} */ d) => (d.neteaseFavorite?.ok ? { ...d, neteaseFavorite: null } : d))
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
              const seen = res.list.map((/** @type {any} */ t) => t.id || t.mid).filter(Boolean)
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
      setDiscover((/** @type {any} */ d) =>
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
  ])

  // ---------- 汽水发现页：喜欢 / 最近播放 / 推荐流 / 场景电台 ----------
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
    /** @param {string} key @param {any} res */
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
      setDiscover((/** @type {any} */ d) => ({ ...d, [key]: res }))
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
      setDiscover((/** @type {any} */ d) =>
        d.qishuiLiked || d.qishuiRecent ? { ...d, qishuiLiked: null, qishuiRecent: null } : d,
      )
    }
  }, [nav, view, statuses.qishui.loggedIn, discoverRetryTick, scheduleDiscoverRetry, setDiscover])
}
