/*
 * 搜索领域：关键词/来源/排序状态、单源与全源请求、分页、历史与派生结果。
 *
 * App 只保留输入框和导航的接线；搜索状态、过期令牌和 SearchContext
 * 值都由这里维护，避免组合根继续堆搜索细节。
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { SOURCE_FILTER_ORDER } from '../lib/trackUtils.js'
import { toOnlineTrack } from '../lib/trackParse.js'
import useLocalStorageList from './useLocalStorageList.js'
import useSearch from './useSearch.js'
import useSearchContextValue from './useSearchContextValue.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').SearchTrack} SearchTrack */
/** @typedef {{
 *   statuses: Record<string, { loggedIn?: boolean }>,
 *   localLibrary: Track[],
 *   setNav: (value: string) => void,
 *   setView: (value: string) => void,
 * }} SearchDomainArgs */

/** @param {SearchDomainArgs} args */
export default function useSearchDomain({ statuses, localLibrary, setNav, setView }) {
  const [source, setSource] = useState('qq') // 搜索使用的音源：qq | lx
  const [lxPlatform, setLxPlatform] = useState('')
  const [allFilter, setAllFilter] = useState('') // 全源搜索结果的来源筛选
  const [keyword, setKeyword] = useState('')
  const [searchResults, setSearchResults] = useState(/** @type {SearchTrack[]} */ ([]))
  const [searching, setSearching] = useState(false)
  const [searchErr, setSearchErr] = useState('')
  const [searchNotice, setSearchNotice] = useState('') // 部分音源无结果时的温和提示（非错误）
  const [searchSort, setSearchSort] = useState('default') // default | durationAsc | durationDesc
  const [searchHistory, setSearchHistory] = useLocalStorageList('xx-search-history')
  const searchTokenRef = useRef(0) // 搜索令牌，让过期结果无法覆盖最新结果

  /** 搜索结果保持音源原始形状，进入展示/播放前统一用 toOnlineTrack 收口。 */
  /** @param {SearchTrack[]} value */
  const putSearchResults = (value) => setSearchResults(value)

  const {
    doSearch,
    clearSearchHistory,
    handleGlobalSearch,
    clearGlobalSearch,
    resetSearch,
    runSearchFromHistory,
    loadMoreSearch,
    searchingMore,
    searchHasMore,
    searchMoreError,
  } = useSearch({
    source,
    lxPlatform,
    keyword,
    statuses,
    searchTokenRef,
    setSearching,
    setSearchErr,
    setSearchResults: putSearchResults,
    setSearchNotice,
    setNav,
    setView,
    setAllFilter,
    setKeyword,
    setSearchHistory,
  })

  const invalidateSearch = useCallback(() => {
    searchTokenRef.current += 1
    // 切页会让进行中的搜索令牌失效；必须同时收回“搜索中”，
    // 否则迟到的请求全部早退，来源页会永久停在“搜索中…”。
    setSearching(false)
  }, [])

  const selectSource = useCallback(
    (/** @type {string} */ key) => {
      setSource(key)
      setSearchResults([])
      setSearchErr('')
      setSearchNotice('')
      invalidateSearch()
    },
    [invalidateSearch],
  )

  // 本地曲库参与顶部搜索：关键词非空时按标题/歌手/专辑过滤，排在在线结果前面。
  const localSearchPool = useMemo(() => {
    const q = String(keyword || '')
      .trim()
      .toLowerCase()
    if (!q) return []
    return localLibrary
      .filter((t) => `${t.title || ''} ${t.artist || ''} ${t.album || ''}`.toLowerCase().includes(q))
      .slice(0, 200)
  }, [localLibrary, keyword])

  const searchPool = useMemo(
    () => [
      ...localSearchPool,
      .../** @type {Track[]} */ (
        searchResults.map((item) => toOnlineTrack(item, String(item.__source || ''))).filter(Boolean)
      ),
    ],
    [localSearchPool, searchResults],
  )

  const searchRows = useMemo(() => {
    // 按来源筛选：'' 全部；'lx' 落雪聚合（全部落雪免费源）；其余只含该平台官方源。
    let tracks = allFilter ? searchPool.filter((t) => t.source === allFilter) : searchPool
    // 默认保持搜索相关性（平台轮转顺序）；时长排序时无时长者沉底。
    if (searchSort !== 'default') {
      tracks = [...tracks].sort((a, b) => {
        const da = Number(a.duration) || 0
        const db = Number(b.duration) || 0
        if (!da && !db) return 0
        if (!da) return 1
        if (!db) return -1
        return searchSort === 'durationAsc' ? da - db : db - da
      })
    }
    return tracks
  }, [searchPool, allFilter, searchSort])

  // 只显示本次结果里实际有的来源，按固定顺序。
  const searchSources = useMemo(
    () => SOURCE_FILTER_ORDER.filter((s) => searchPool.some((t) => t.source === s)),
    [searchPool],
  )

  const searchContextValue = useSearchContextValue({
    allFilter,
    clearSearchHistory,
    doSearch,
    keyword,
    loadMoreSearch,
    runSearchFromHistory,
    searchErr,
    searchHasMore,
    searchMoreError,
    searchHistory,
    searchNotice,
    searchResults,
    searchRows,
    searchSort,
    searchSources,
    searching,
    searchingMore,
    resetSearch,
    setAllFilter,
    setSearchErr,
    setSearchResults,
    setSearchSort,
    setSearching,
  })

  return {
    source,
    lxPlatform,
    setLxPlatform,
    keyword,
    setKeyword,
    searching,
    searchRows,
    doSearch,
    clearSearchHistory,
    handleGlobalSearch,
    clearGlobalSearch,
    runSearchFromHistory,
    loadMoreSearch,
    searchingMore,
    searchHasMore,
    searchMoreError,
    selectSource,
    resetSearch,
    searchContextValue,
  }
}
