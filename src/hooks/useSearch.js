/*
 * 搜索：单源搜索、全源并发合并（谁先返回谁先上屏）、关键词历史。
 *
 * 关键行为：
 * - searchToken 让过期结果无法覆盖最新结果，包括同步 throw 被 async 包装的情况；
 * - 全源搜索不等待最慢一路，按平台桶轮转交错合并，首批返回即结束「搜索中」；
 * - 官方平台只搜已登录的，落雪始终参与；官方全未登录时实际只搜落雪；
 * - 某音源 0 条时提示「已显示其他音源」。
 * - 分页判定与跨页去重在 lib/searchPaging.js。
 */
import { useCallback, useRef, useState } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'
import { errorText } from '../lib/errorText.js'
import { SEARCH_MAX_PAGES, SEARCH_PAGE_SIZE, hasNextPage, mergeUnique } from '../lib/searchPaging.js'
import { defaultSearchSource, getSource, listSources } from '../lib/sources/index.js'
import useSearchSession from './useSearchSession.js'
import useSearchHistory from './useSearchHistory.js'
/** @typedef {import('../types/models').SearchTrack} SearchTrack */
/** @typedef {{ type: 'single' | 'global', kw: string, src?: string, platform?: string, page: number, sessionId: string }} SearchMode */
/** @typedef {import('../lib/searchPaging').SearchResponse} SearchResponse */
/** @typedef {{ loggedIn?: boolean }} SourceStatus */

/**
 * 把「请求失败」和「确实没结果」拼成一条提示。两者对用户意义不同：失败是网络/风控
 * 问题，值得重试；空是这个音源真的没有这首歌，重试也没用。混成一句话会让用户以为
 * 搜不到，从而放弃一个其实可用的音源。
 * @param {string[]} failed
 * @param {string[]} empty
 * @param {string} emptyText 空结果的措辞，首屏是「暂无结果」，翻页是「暂无更多结果」
 * @returns {string}
 */
function buildSourceNotice(failed, empty, emptyText) {
  const parts = []
  if (failed.length) parts.push(`${failed.join('、')} 请求失败`)
  if (empty.length) parts.push(`${empty.join('、')} ${emptyText}`)
  return parts.length ? `${parts.join('；')}，已显示其他音源` : ''
}

/**
 * @param {{
 *   source: string,
 *   lxPlatform: string,
 *   keyword: string,
 *   statuses: Record<string, SourceStatus>,
 *   searchTokenRef: import('react').MutableRefObject<number>,
 *   setSearching: (value: boolean) => void,
 *   setSearchErr: (value: string) => void,
 *   setSearchResults: (value: SearchTrack[]) => void,
 *   setSearchNotice: (value: string) => void,
 *   setNav: (value: string) => void,
 *   setView: (value: string) => void,
 *   setAllFilter: (value: string) => void,
 *   setKeyword: (value: string) => void,
 *   setSearchHistory: (value: string[] | ((prev: string[]) => string[])) => void,
 * }} args
 */
export default function useSearch({
  source,
  lxPlatform,
  keyword,
  statuses,
  searchTokenRef,
  setSearching,
  setSearchErr,
  setSearchResults,
  setSearchNotice,
  setNav,
  setView,
  setAllFilter,
  setKeyword,
  setSearchHistory,
}) {
  const [searchingMore, setSearchingMore] = useState(false)
  const [searchHasMore, setSearchHasMore] = useState(false)
  // 只在分页追加失败时置真：滚动自动加载失败后需要一个明确的重试入口，
  // 不能用 searchNotice 判断——它还承载"部分音源超时"这类非分页提示。
  const [searchMoreError, setSearchMoreError] = useState(false)
  const { searchSessionRef, beginSearchSession, cancelSession } = useSearchSession()
  // 当前搜索模式与页码：用于「加载更多」按同一套音源/平台继续翻页。
  /** @type {import('react').MutableRefObject<SearchMode | null>} */
  const searchModeRef = useRef(null)
  /** @type {import('react').MutableRefObject<SearchTrack[]>} */
  const resultsRef = useRef([])
  const searchingMoreRef = useRef(false)

  // ---------- 搜索 ----------
  /** @type {(kw: string, src?: string, platformOverride?: string, page?: number, append?: boolean) => Promise<void>} */
  const doSearch = async (kw, src = source, platformOverride, page = 1, append = false) => {
    const api = ElectronAPI()
    if (!api) return
    const at = Math.max(1, Math.floor(Number(page) || 1))
    if (at === 1) {
      searchModeRef.current = {
        type: 'single',
        kw,
        src,
        platform: platformOverride ?? lxPlatform,
        page: 1,
        sessionId: beginSearchSession(),
      }
      setSearchHasMore(false)
      setSearchMoreError(false)
      // 新搜索必须同时复位“加载更多”的飞行锁：上一轮在途请求的 token 已失效，
      // 它的 finally 不会执行，否则“加载更多”会永久禁用。
      searchingMoreRef.current = false
      setSearchingMore(false)
      resultsRef.current = []
      setSearchResults([])
    }
    if (append && searchingMoreRef.current) return
    const token = at === 1 ? ++searchTokenRef.current : searchTokenRef.current
    const sessionId = searchModeRef.current?.sessionId || ''
    if (at === 1) setSearching(true)
    else {
      searchingMoreRef.current = true
      setSearchingMore(true)
      setSearchMoreError(false)
    }
    setSearchErr('')
    let timer = 0
    /** @type {SearchResponse} */
    let res
    try {
      // 单源搜索也要有看门狗：某个音源 IPC 卡死时不能永久停在“搜索中”。
      const timeout = new Promise((resolve) => {
        timer = setTimeout(() => resolve({ __timeout: true }), 20000)
      })
      // 落雪平台筛选接回搜索链路，platformOverride 优先于 state（避免 setState 异步导致用旧平台）
      const offset = (at - 1) * SEARCH_PAGE_SIZE
      // 未知 src 回落到默认搜索源（历史上是 QQ），与旧的 else 分支等价。
      const singleSearch = (getSource(src) || defaultSearchSource())?.singleSearch
      if (!singleSearch) throw new Error('该音源暂不支持搜索')
      const call = () =>
        /** @type {Promise<SearchResponse>} */ (
          singleSearch(
            {
              kw,
              page: at,
              pageSize: SEARCH_PAGE_SIZE,
              offset,
              sessionId,
              platform: platformOverride ?? lxPlatform,
            },
            api,
          )
        )
      res = await Promise.race([call(), timeout])
      if (token !== searchTokenRef.current) return
      if (res?.__timeout) {
        // 超时后立即通知主进程取消这一轮，别让被放弃的请求继续跑。
        cancelSession(sessionId)
        if (append) {
          setSearchMoreError(true)
          setSearchNotice('加载更多超时，请稍后重试')
        } else {
          setSearchErr('搜索超时，请稍后重试')
          setSearchResults([])
        }
        return
      }
      if (res?.ok) {
        const list = Array.isArray(res.list) ? res.list : []
        const full = hasNextPage(res, at, list.length)
        if (append) {
          const next = mergeUnique([...resultsRef.current, ...list])
          const added = next.length - resultsRef.current.length
          resultsRef.current = next
          setSearchResults(next)
          if (searchModeRef.current) searchModeRef.current.page = at
          setSearchHasMore(full && added > 0 && at < SEARCH_MAX_PAGES)
          setSearchMoreError(false)
          if (!added) setSearchNotice('没有更多结果了')
        } else {
          resultsRef.current = list
          setSearchResults(list)
          if (searchModeRef.current) searchModeRef.current.page = 1
          setSearchHasMore(full && at < SEARCH_MAX_PAGES)
          if (!list.length) setSearchErr('没有找到相关歌曲')
        }
      } else if (append) {
        setSearchMoreError(true)
        setSearchNotice(res?.msg || '加载更多失败')
      } else {
        setSearchErr(res?.msg || '搜索失败')
        setSearchResults([])
      }
    } catch (err) {
      if (token !== searchTokenRef.current) return
      if (append) {
        setSearchMoreError(true)
        setSearchNotice('加载更多失败：' + errorText(err))
      } else {
        setSearchErr('搜索失败：' + errorText(err))
        setSearchResults([])
      }
    } finally {
      clearTimeout(timer)
      if (at !== 1) searchingMoreRef.current = false
      if (token === searchTokenRef.current) {
        if (at === 1) setSearching(false)
        else setSearchingMore(false)
      }
    }
  }

  const { push: pushSearchHistory, clear: clearSearchHistory } = useSearchHistory(setSearchHistory)

  /**
   * 放弃当前这一轮结果：撤销在途请求、让令牌失效，并清掉结果、错误与分页状态。
   *
   * 与 clearGlobalSearch 的差别只在于保留输入框里的词——切平台是"同一句话换个平台看"，
   * 把用户刚打的字一起抹掉等于逼他重打一遍。只清展示态而不递增令牌是切平台回填旧结果的根源：
   * 在途请求的 token 仍然等于当前值，回来时照样能写进结果集。
   */
  const resetSearch = useCallback(() => {
    cancelSession(searchSessionRef.current)
    searchTokenRef.current += 1
    searchingMoreRef.current = false
    setSearchingMore(false)
    resultsRef.current = []
    searchModeRef.current = null
    setSearchResults([])
    setSearchErr('')
    setSearchNotice('')
    setSearchHasMore(false)
    setSearching(false)
  }, [
    cancelSession,
    searchSessionRef,
    searchTokenRef,
    setSearchErr,
    setSearchNotice,
    setSearchResults,
    setSearching,
  ])

  const clearGlobalSearch = useCallback(() => {
    // 清空输入框等于放弃这一轮搜索：先取消主进程 IPC，再让结果/错误/hasMore 一起失效。
    resetSearch()
    setKeyword('')
  }, [resetSearch, setKeyword])
  /** @type {(event?: { preventDefault?: () => void } | null, kwOverride?: string, page?: number, append?: boolean) => Promise<void>} */
  const handleGlobalSearch = async (e, kwOverride, page = 1, append = false) => {
    e?.preventDefault?.()
    const kw = (kwOverride ?? keyword).trim()
    if (!kw) return
    const at = Math.max(1, Math.floor(Number(page) || 1))
    if (at === 1) {
      pushSearchHistory(kw)
      setNav('all') // 顶部搜索 = 全源结果页
      setView('browse')
      setAllFilter('') // 新搜索重置来源筛选
      resultsRef.current = []
      searchModeRef.current = { type: 'global', kw, page: 1, sessionId: beginSearchSession() }
      setSearchHasMore(false)
      searchingMoreRef.current = false
      setSearchingMore(false)
      // 切到 all 时不保留上一轮结果，避免旧结果在加载期间被误点。
      setSearchResults([])
    }
    if (append && searchingMoreRef.current) return
    const api = ElectronAPI()
    const token = at === 1 ? ++searchTokenRef.current : searchTokenRef.current // 过期结果不得覆盖新搜索
    const sessionId = searchModeRef.current?.sessionId || ''
    if (at === 1) setSearching(true)
    else {
      searchingMoreRef.current = true
      setSearchingMore(true)
      setSearchMoreError(false)
    }
    setSearchErr('')
    setSearchNotice('')
    if (!api) {
      // 无 Electron 环境（浏览器预览）时优雅降级，避免对 undefined 取 .catch。
      searchingMoreRef.current = false
      setSearchResults([])
      setSearchErr('请在桌面应用中搜索在线音乐')
      setSearching(false)
      setSearchingMore(false)
      return
    }
    const baseLength = resultsRef.current.length
    let fullAny = false
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let watchdog
    // 看门狗超时后必须"封盘"：迟到的结果不能把已显示的超时态覆盖掉
    let timedOut = false
    try {
      // safe 必须捕获"同步 throw"——函数体在 Promise.resolve 参数位置执行，同步抛错会逃逸出 Promise 链、击穿整个搜索。用 async 包装把同步异常转成 rejected
      // Promise。
      /** @param {unknown} p @returns {Promise<SearchResponse | null>} */
      const safe = async (p) => {
        if (typeof p !== 'function') return null
        try {
          return await /** @type {() => Promise<SearchResponse>} */ (p)()
        } catch (_) {
          return null
        }
      }
      // 全源搜索采用「谁先返回谁先上屏」。
      // 各音源冷启动耗时差异很大：落雪·酷我 0.1s、酷狗 0.3s、QQ 0.5s，
      // 而落雪·网易 11s、汽水 10s（服务不可达）、网易云官方 5s 超时。
      // 若等待全部完成，整页会白等 10 秒以上；现在每个音源独立一轮，
      // 返回即合并上屏，最慢的一路只补充后排。
      // 按来源平台分桶：qq / netease(官方) / tx(QQ曲库) / wy / kw / kg / qishui
      // 注意：不去重——同一首歌在每个平台的版本都保留，方便按平台选播放源
      /** @type {Record<string, SearchTrack[]>} */
      const buckets = { qq: [], netease: [], qishui: [] }
      let pending = 0
      let painted = append && baseLength > 0
      /** @type {string[]} */
      const failedSources = []
      /** @type {string[]} */
      const emptySources = []
      // 兜底看门狗：任何一路 IPC 卡死，也不能让"搜索中"永久转圈
      watchdog = setTimeout(() => {
        if (token !== searchTokenRef.current) return
        timedOut = true
        // 先把被放弃的批次记下来，再通知主进程取消这一轮所有挂起的搜索 IPC。
        console.warn('[search] watchdog 超时，作废本轮结果', {
          keyword: kw,
          page: at,
          pending,
          sessionId,
        })
        // 超时后先取消主进程挂起的 IPC，再让本轮 token 失效。
        cancelSession(sessionId)
        searchTokenRef.current++
        if (append) {
          searchingMoreRef.current = false
          setSearchingMore(false)
        } else setSearching(false)
        // 超时也要告诉用户“已经上屏的是先回来的部分”，不能因为 pending
        // 永远不归零而连提示都不出现；未回来的结果已被封盘，不会覆盖当前列表。
        if (!painted) {
          if (append) {
            setSearchMoreError(true)
            setSearchNotice('加载更多超时，请稍后重试')
          } else setSearchErr('搜索超时，请稍后重试')
        } else setSearchNotice('部分音源响应超时，已显示先返回的结果')
      }, 20000)
      /** @returns {SearchTrack[]} */
      const mergeNow = () => {
        // 每个平台最多取前 20 条（后端单页上限），再按平台轮转交错合并。
        // 上限低于接口返回量会无声丢掉后排结果。
        const PER = 20
        const keys = Object.keys(buckets).filter((k) => buckets[k].length)
        /** @type {SearchTrack[]} */
        const merged = []
        for (let i = 0; i < PER; i++) {
          for (const k of keys) {
            if (buckets[k][i]) merged.push(buckets[k][i])
          }
        }
        return merged
      }
      /** @returns {SearchTrack[] | undefined} */
      const flush = () => {
        if (token !== searchTokenRef.current) return
        const merged = mergeNow()
        const next = append ? mergeUnique([...resultsRef.current, ...merged]) : merged
        resultsRef.current = next
        setSearchResults(next)
        if (next.length && !painted) {
          painted = true
          if (!append) setSearching(false) // 第一批结果一到就撤掉"搜索中"，不等慢音源
          setSearchErr('')
        }
        return next
      }
      /**
       * @param {string} name
       * @param {() => unknown} call
       * @param {(list: SearchTrack[]) => void} put
       */
      const runSource = (name, call, put) => {
        pending++
        void safe(call).then((res) => {
          pending--
          if (timedOut || token !== searchTokenRef.current) return
          const ok = Boolean(res?.ok)
          const list = ok && Array.isArray(res?.list) ? res.list : []
          if (res && list.length && hasNextPage(res, at, list.length)) fullAny = true
          if (list.length) put(list)
          else if (ok) emptySources.push(name)
          else if (!res?.aborted) failedSources.push(name)
          const merged = flush()
          if (pending === 0) {
            clearTimeout(watchdog)
            const added = resultsRef.current.length - baseLength
            setSearchHasMore(fullAny && added > 0 && at < SEARCH_MAX_PAGES)
            setSearchMoreError(false)
            if (searchModeRef.current) searchModeRef.current.page = at
            if (!painted) {
              if (append) setSearchNotice('没有更多结果了')
              else {
                setSearching(false)
                // 一条都没上屏时，全失败不能伪装成「没有找到相关歌曲」：
                // 那会让用户以为这首歌不存在，而不是音源/网络出了问题。
                if (failedSources.length) {
                  setSearchErr(`${failedSources.join('、')} 请求失败，请稍后重试`)
                } else setSearchErr('没有找到相关歌曲')
              }
            } else if (append) {
              searchingMoreRef.current = false
              setSearchingMore(false)
              if (!added) setSearchNotice('没有更多结果了')
              else setSearchNotice(buildSourceNotice(failedSources, emptySources, '暂无更多结果'))
            } else {
              setSearchNotice(buildSourceNotice(failedSources, emptySources, '暂无结果'))
            }
            if (!merged?.length && !painted) setSearchResults([])
          }
        })
      }
      // 官方平台只在“已确认登录”时参与全源搜索；未登录、登录态未知、尚未
      // 查询完成一律跳过，避免对未登录平台发无效请求或拿游客结果充数。
      // 落雪无需登录，始终参与；三家官方都没登录时，实际只剩落雪。
      // 每个音源自己声明要发几路请求：落雪一次展开成四个平台，其余各一路。
      /** @param {{ label: string, bucket: string, tag: string, call: () => Promise<SearchResponse>, bucketOf?: (item: SearchTrack) => string }} plan */
      const runPlan = (plan) =>
        runSource(plan.label, plan.call, (list) => {
          for (const item of list) {
            const bucket = plan.bucketOf ? plan.bucketOf(item) : plan.bucket
            if (!buckets[bucket]) buckets[bucket] = []
            buckets[bucket].push({ ...item, __source: plan.tag })
          }
        })
      for (const adapter of listSources()) {
        if (!adapter.globalSearches) continue
        if (adapter.needsLogin && statuses?.[adapter.statusKey || '']?.loggedIn !== true) continue
        const plans = adapter.globalSearches(
          { kw, page: at, pageSize: SEARCH_PAGE_SIZE, offset: (at - 1) * SEARCH_PAGE_SIZE, sessionId },
          api,
        )
        for (const plan of plans) runPlan(plan)
      }
      // 不去重：同一首歌各平台版本都保留（如"晴天"的 QQ官方/落雪·TX/网易/落雪·WY 各一份），靠下方"平台"筛选栏区分，让用户自己挑免费落雪源还是需 VIP 的官方源。
    } catch (err) {
      if (timedOut || token !== searchTokenRef.current) return
      clearTimeout(watchdog)
      if (append) {
        searchingMoreRef.current = false
        setSearchingMore(false)
        setSearchMoreError(true)
        setSearchNotice('加载更多失败：' + errorText(err))
      } else {
        setSearchErr('搜索失败：' + errorText(err))
        setSearchResults([])
        setSearching(false)
      }
    }
  }

  // 从历史词发起搜索：同步设置输入框，并把关键词显式传给搜索函数（避开 setState 异步）
  /** @param {string} kw */
  const runSearchFromHistory = (kw) => {
    setKeyword(kw)
    void handleGlobalSearch(null, kw)
  }

  const loadMoreSearch = () => {
    const mode = searchModeRef.current
    if (!mode || searchingMore || !searchHasMore) return
    if (mode.type === 'single') {
      void doSearch(mode.kw, mode.src, mode.platform, (mode.page || 1) + 1, true)
    } else {
      void handleGlobalSearch(null, mode.kw, (mode.page || 1) + 1, true)
    }
  }

  return {
    doSearch,
    pushSearchHistory,
    clearSearchHistory,
    handleGlobalSearch,
    clearGlobalSearch,
    resetSearch,
    runSearchFromHistory,
    loadMoreSearch,
    searchingMore,
    searchHasMore,
    searchMoreError,
  }
}
