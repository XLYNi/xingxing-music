/*
 * NavigationContext 的值构造：当前导航、切页、聚焦搜索、视图模式与入口下钻。
 *
 * 导航只随切页变化；独立成层后，切页不会带着设置、账号和下载页一起重渲染。
 * `detailList` 是「入口卡片下钻」的导航状态，语义属于导航而不是资料库：
 * 归位后，下钻变化不再波及资料库的其他消费者。
 */
import { useMemo } from 'react'

/** @typedef {import('../types/models').DetailList} DetailList */

/**
 * @typedef {Object} NavigationContextArgs
 * @property {string} nav
 * @property {(nav: string) => void} selectNav
 * @property {() => void} focusSearch
 * @property {(view: string) => void} setView
 * @property {DetailList | null} detailList
 * @property {import('react').Dispatch<import('react').SetStateAction<DetailList | null>>} setDetailList
 */

/** @param {NavigationContextArgs} args */
export default function useNavigationContextValue({
  nav,
  selectNav,
  focusSearch,
  setView,
  detailList,
  setDetailList,
}) {
  return useMemo(
    () => ({ nav, selectNav, focusSearch, setView, detailList, setDetailList }),
    [nav, selectNav, focusSearch, setView, detailList, setDetailList],
  )
}
