/*
 * SearchContext 的值构造：搜索输入、结果、分页与历史。
 *
 * 搜索是输入级高频状态；独立成层后，连续输入只重渲染搜索页与
 * 搜索框，不再带着本地库、歌单和下载页一起更新。
 */
import { useMemo } from 'react'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').SearchTrack} SearchTrack */
/**
 * @typedef {{
 *   allFilter: string,
 *   clearSearchHistory: () => void,
 *   doSearch: (
 *     keyword: string,
 *     src?: string,
 *     platformOverride?: string,
 *     page?: number,
 *     append?: boolean,
 *   ) => Promise<void>,
 *   keyword: string,
 *   loadMoreSearch: () => void,
 *   resetSearch: () => void,
 *   runSearchFromHistory: (keyword: string) => void,
 *   searchErr: string,
 *   searchHasMore: boolean,
 *   searchMoreError: boolean,
 *   searchHistory: string[],
 *   searchNotice: string,
 *   searchResults: SearchTrack[],
 *   searchRows: Track[],
 *   searchSort: string,
 *   searchSources: string[],
 *   searching: boolean,
 *   searchingMore: boolean,
 *   setAllFilter: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   setSearchErr: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   setSearchResults: import('react').Dispatch<import('react').SetStateAction<SearchTrack[]>>,
 *   setSearchSort: import('react').Dispatch<import('react').SetStateAction<string>>,
 *   setSearching: import('react').Dispatch<import('react').SetStateAction<boolean>>,
 * }} SearchContextValueArgs
 */

/** @param {SearchContextValueArgs} args */
export default function useSearchContextValue({
  allFilter,
  clearSearchHistory,
  doSearch,
  keyword,
  loadMoreSearch,
  resetSearch,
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
  setAllFilter,
  setSearchErr,
  setSearchResults,
  setSearchSort,
  setSearching,
}) {
  return useMemo(
    () => ({
      allFilter,
      clearSearchHistory,
      doSearch,
      keyword,
      loadMoreSearch,
      resetSearch,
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
      setAllFilter,
      setSearchErr,
      setSearchResults,
      setSearchSort,
      setSearching,
    }),
    [
      allFilter,
      clearSearchHistory,
      doSearch,
      keyword,
      loadMoreSearch,
      resetSearch,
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
      setAllFilter,
      setSearchErr,
      setSearchResults,
      setSearchSort,
      setSearching,
    ],
  )
}
