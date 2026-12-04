import { useRef, useState } from 'react'
import { ElectronAPI, LX_THEMES, heatRank } from '../lib/trackUtils.js'
import { withTimeout } from '../lib/lxFreshness.js'

/*
 * 落雪聚合页的数据与默认加载。首屏榜单由 useDiscoverFeeds 请求，并通过
 * setLxToplists 回填；主题歌单与热度推荐在进入落雪页、且官方榜单落地后加载。
 */
const AGGREGATE_WANT = 100 // 每个热词每平台最多取 100 首：默认加载要控请求量，250 会让 12 个词变成 240 个请求
// 四平台都进聚合。QQ 搜索单请求约 3s（慢在 client_search_cp），会拉长主题/热度首屏；
// 先接受这部分等待，保证聚合结果覆盖 QQ 曲库。
const AGGREGATE_PLATFORMS = ['tx', 'wy', 'kw', 'kg']
// 落雪接口偶发有请求不返回；没有超时的话 Promise.all 会被单个请求拖死，
// 加载态永远不结束、刷新按钮永久置灰。20s 已经远高于 QQ 慢请求的 3s。
const LX_SEARCH_TIMEOUT_MS = 20000

export default function useLxExplore() {
  const [lxHot, setLxHot] = useState(/** @type {import('../types/models').Track[] | null} */ (null)) // null=加载中，[]=空/失败
  const [lxToplists, setLxToplists] = useState(
    /** @type {import('../types/models').FeedBoard[] | null} */ (null),
  ) // null=加载中，[]=失败/空
  const [lxThemes, setLxThemes] = useState(/** @type {import('../types/models').FeedBoard[] | null} */ (null)) // null=加载中，[]=空/失败
  const [lxHotLoading, setLxHotLoading] = useState(false)
  const [lxThemesLoading, setLxThemesLoading] = useState(false)
  // 各分区的成功加载时间。进页/回到前台时按 TTL 判断要不要重拉，也用于「更新于 X 前」。
  const [lxToplistsAt, setLxToplistsAt] = useState(0)
  const [lxThemesAt, setLxThemesAt] = useState(0)
  const [lxHotAt, setLxHotAt] = useState(0)
  const lxThemesReqRef = useRef(false) // 主题歌单加载去重
  const lxHotReqRef = useRef(false) // 热度推荐加载去重

  // 默认加载主题歌单（多组热词并发搜索，按排名加权聚合）；每完成一组先上屏一组
  const loadLxThemes = () => {
    const api = ElectronAPI()
    if (!api?.lxSearch || lxThemesReqRef.current) return
    lxThemesReqRef.current = true
    setLxThemesLoading(true)
    // 刷新时保留旧卡直到新结果全回来，避免四张卡先缩成一张再长回去；首次加载才渐进上屏。
    const hadThemes = Array.isArray(lxThemes) && lxThemes.length > 0
    // 按主题串行、组内 3 词并发；每个词再固定 3 个平台，单组峰值 9 个请求。
    const search = (/** @type {string} */ w) =>
      Promise.all(
        AGGREGATE_PLATFORMS.map((platform) =>
          withTimeout(
            Promise.resolve()
              .then(() => api.lxSearch(w, platform, AGGREGATE_WANT, true))
              .catch(() => null),
            LX_SEARCH_TIMEOUT_MS,
            null,
          ),
        ),
      )
    ;(async () => {
      const themes = []
      for (const theme of LX_THEMES) {
        const results = (await Promise.all(theme.words.map(search))).flat()
        themes.push({ ...theme, tracks: heatRank(results) })
        // 渐进上屏：第一组完成就替换掉骨架，不等 4 组全部回来
        if (!hadThemes) setLxThemes([...themes])
      }
      return themes
    })()
      .then((themes) => {
        setLxThemes(themes)
        setLxThemesAt(Date.now())
      })
      .catch(() => {
        // 已经上屏的组保留，不要因为后面一组异常把前面整页清空
        setLxThemes((prev) => (Array.isArray(prev) ? prev : []))
      })
      // 锁必须在 finally 中释放；否则成功有结果时锁会一直占用，
      // 刷新按钮从此永久失效。
      .finally(() => {
        setLxThemesLoading(false)
        lxThemesReqRef.current = false
      })
  }

  // 默认加载热度推荐（多热词并发搜索，按排名加权）。允许重复点击刷新。
  const loadLxHot = () => {
    const api = ElectronAPI()
    if (!api?.lxSearch || lxHotReqRef.current) return
    lxHotReqRef.current = true
    setLxHotLoading(true)
    const words = ['热门', '流行', '抖音']
    Promise.all(
      words.map((w) =>
        Promise.all(
          AGGREGATE_PLATFORMS.map((platform) =>
            withTimeout(
              Promise.resolve()
                .then(() => api.lxSearch(w, platform, AGGREGATE_WANT, true))
                .catch(() => null),
              LX_SEARCH_TIMEOUT_MS,
              null,
            ),
          ),
        ),
      ),
    )
      .then((groups) => {
        setLxHot(heatRank(groups.flat()))
        setLxHotAt(Date.now())
      })
      .catch(() => setLxHot([]))
      .finally(() => {
        setLxHotLoading(false)
        lxHotReqRef.current = false
      })
  }

  return {
    lxHot,
    setLxToplists,
    lxToplists,
    lxThemes,
    lxHotLoading,
    lxThemesLoading,
    loadLxThemes,
    loadLxHot,
    lxToplistsAt,
    setLxToplistsAt,
    lxThemesAt,
    lxHotAt,
  }
}
