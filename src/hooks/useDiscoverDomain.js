/*
 * 发现页领域：QQ/网易云/汽水卡片快照、落雪榜单与默认分区加载。
 *
 * 缓存先画首屏、真实请求覆盖；落雪主题/热榜等到官方榜单落地后再补，
 * 酷我聚合榜最后追加，避免与首屏请求抢并发。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'
import { loadDiscoverCache, saveDiscoverCache } from '../lib/discoverCache.js'
import { isLxStale } from '../lib/lxFreshness.js'
import useDiscoverFeeds from './useDiscoverFeeds.js'
import useExploreContextValue from './useExploreContextValue.js'
import useLxExplore from './useLxExplore.js'

/** @typedef {import('../types/models').FeedBoard} FeedBoard */
/** @typedef {import('../types/electronApi').LoginStatusResult} LoginStatusResult */
/** @typedef {{
 *   nav: string,
 *   view: string,
 *   statuses: Record<string, LoginStatusResult>,
 *   keyword: string,
 *   lxPlatform: string,
 *   setLxPlatform: (value: string) => void,
 * }} DiscoverDomainArgs */

/** @param {DiscoverDomainArgs} args */
export default function useDiscoverDomain({ nav, view, statuses, keyword, lxPlatform, setLxPlatform }) {
  const [discover, setDiscover] = useState(
    /** @type {import('../types/models').DiscoverState} */ ({
      favorite: null,
      recommend: null,
      radio: null,
      hot: null,
      neteaseFavorite: null,
      neteaseHeartbeat: null,
      neteaseRoaming: null,
      neteaseRadar: null,
      qishuiLiked: null,
      qishuiRecent: null,
      qishuiFeed: null,
      qishuiScene: null,
      // 首屏先用上次的快照把卡片画出来（只含内容流，不含私人歌单）。
      ...loadDiscoverCache(),
    }),
  )

  const {
    lxHot,
    lxToplists,
    setLxToplists,
    lxThemes,
    lxHotLoading,
    lxThemesLoading,
    loadLxThemes,
    loadLxHot,
    lxToplistsAt,
    setLxToplistsAt,
    lxThemesAt,
    lxHotAt,
  } = useLxExplore()

  const updateLxToplists = useCallback(
    (/** @type {import('react').SetStateAction<import('../types/models').FeedBoard[]>} */ action) =>
      setLxToplists((prev) => (typeof action === 'function' ? action(prev || []) : action)),
    [setLxToplists],
  )

  const { refreshLxToplists, lxToplistsLoading } = useDiscoverFeeds({
    nav,
    view,
    statuses,
    setDiscover,
    setLxToplists: updateLxToplists,
    lxToplistsAt,
    onLxToplistsLoaded: setLxToplistsAt,
  })

  const lxAutoSectionsRef = useRef(false)
  useEffect(() => {
    if (nav !== 'lx' || view !== 'browse') {
      lxAutoSectionsRef.current = false
      return
    }
    if (lxToplists == null || lxAutoSectionsRef.current) return
    lxAutoSectionsRef.current = true
    // 进页即最新：首次为 null，之后只有过期才重拉，10 分钟内复用已有卡片。
    if (lxThemes == null || isLxStale(lxThemesAt)) loadLxThemes()
    if (lxHot == null || isLxStale(lxHotAt)) loadLxHot()
  }, [nav, view, lxToplists, lxThemes, lxHot, lxThemesAt, lxHotAt, loadLxThemes, loadLxHot])

  /*
   * 回到前台补一次：只在落雪页生效，且只补过期的分区。
   * 这里刻意不做常驻轮询——热度推荐一轮就是 12+ 请求，定时重拉会被落雪限流，
   * 还会让正在浏览的列表突然重排。
   */
  useEffect(() => {
    if (nav !== 'lx' || view !== 'browse') return
    const onWake = () => {
      if (document.visibilityState !== 'visible') return
      refreshLxToplists()
      if (isLxStale(lxThemesAt)) loadLxThemes()
      if (isLxStale(lxHotAt)) loadLxHot()
    }
    document.addEventListener('visibilitychange', onWake)
    window.addEventListener('focus', onWake)
    return () => {
      document.removeEventListener('visibilitychange', onWake)
      window.removeEventListener('focus', onWake)
    }
  }, [nav, view, lxThemesAt, lxHotAt, loadLxThemes, loadLxHot, refreshLxToplists])

  /** @param {boolean} [force] 手动刷新传 true，跳过新鲜度判断 */
  const refreshLx = useCallback(
    (force = false) => {
      refreshLxToplists(force)
      if (force || isLxStale(lxThemesAt)) loadLxThemes()
      if (force || isLxStale(lxHotAt)) loadLxHot()
    },
    [refreshLxToplists, lxThemesAt, lxHotAt, loadLxThemes, loadLxHot],
  )

  /* 酷我聚合榜排在主题歌单/热度推荐之后；已存在的 kw-* 榜不重复拉取。 */
  const lxKwReqRef = useRef(false)
  useEffect(() => {
    if (nav !== 'lx' || view !== 'browse') {
      lxKwReqRef.current = false
      return
    }
    if (lxToplists == null || lxThemes == null || lxHot == null) return
    if (lxThemesLoading || lxHotLoading) return
    if (lxKwReqRef.current) return
    if (lxToplists.some((b) => String(b?.id || '').startsWith('kw-'))) return
    lxKwReqRef.current = true
    const api = ElectronAPI()
    void (async () => {
      // 主题歌单刚打完四平台搜索，酷我可能还在限流窗口；隔 1.2s 再发聚合榜。
      await new Promise((resolve) => setTimeout(resolve, 1200))
      /** @type {FeedBoard[]} */
      let extra = []
      try {
        if (typeof api?.lxToplistKw === 'function') {
          const res = await api.lxToplistKw()
          extra = res?.ok && Array.isArray(res.boards) ? res.boards : []
        }
      } catch {
        extra = []
      }
      if (extra.length) {
        // 追加在末尾、按 id 去重：官方榜单已渲染，酷我卡片只会在下方补进来。
        setLxToplists((prev) => {
          const base = Array.isArray(prev) ? prev : []
          const seen = new Set(base.map((b) => b?.id))
          const add = extra.filter((b) => b && !seen.has(b.id))
          return add.length ? [...base, ...add] : base
        })
      }
    })()
  }, [nav, view, lxToplists, lxThemes, lxHot, lxThemesLoading, lxHotLoading, setLxToplists])

  // 发现页快照写盘：下次冷启动先用它画卡片（写盘本身 debounce 400ms）。
  useEffect(() => {
    saveDiscoverCache(discover)
  }, [discover])

  // 展示口径取三块里最旧的一份：只要有一块没跟上，"更新于"就该说实话。
  const lxStamps = [lxToplistsAt, lxThemesAt, lxHotAt].filter((at) => at > 0)
  const lxUpdatedAt = lxStamps.length ? Math.min(...lxStamps) : 0
  const lxRefreshing = lxToplistsLoading || lxThemesLoading || lxHotLoading

  const exploreContextValue = useExploreContextValue({
    discover,
    keyword,
    loadLxHot,
    loadLxThemes,
    lxHot: lxHot ?? [],
    lxHotLoading,
    lxPlatform,
    lxThemes: lxThemes ?? [],
    lxThemesLoading,
    lxToplists: lxToplists ?? [],
    lxUpdatedAt,
    lxRefreshing,
    refreshLx,
    setLxPlatform,
  })

  return {
    discover,
    setDiscover,
    lxHot,
    lxToplists,
    setLxToplists,
    lxThemes,
    lxHotLoading,
    lxThemesLoading,
    loadLxThemes,
    loadLxHot,
    lxUpdatedAt,
    lxRefreshing,
    refreshLx,
    exploreContextValue,
  }
}
