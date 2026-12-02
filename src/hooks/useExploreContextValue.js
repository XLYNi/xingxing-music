/*
 * ExploreContext 的值构造：发现流与落雪聚合页。
 *
 * 与 SearchContext 分开，避免切换落雪平台或加载榜单时把搜索结果页
 * 一起重渲染；SourcePage 需要两者时分别订阅。
 */
import { useMemo } from 'react'

export default function useExploreContextValue({
  discover,
  keyword,
  loadLxHot,
  loadLxThemes,
  lxHot,
  lxHotLoading,
  lxPlatform,
  lxThemes,
  lxThemesLoading,
  lxToplists,
  setLxPlatform,
}) {
  return useMemo(
    () => ({
      discover,
      keyword,
      loadLxHot,
      loadLxThemes,
      lxHot,
      lxHotLoading,
      lxPlatform,
      lxThemes,
      lxThemesLoading,
      lxToplists,
      setLxPlatform,
    }),
    [
      discover,
      keyword,
      loadLxHot,
      loadLxThemes,
      lxHot,
      lxHotLoading,
      lxPlatform,
      lxThemes,
      lxThemesLoading,
      lxToplists,
      setLxPlatform,
    ],
  )
}
