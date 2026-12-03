/*
 * 后台补页：首屏先给一小批，剩下的慢请求回来后按 key 去重合并进同一个池。
 * 失败静默——补页只是把池子做大，失败不影响已经画出来的卡片。
 * base 是首屏那一次写进池子的响应对象本身：只有池子还是它才合并，用对象身份判断而不是 epoch。
 */
import { useCallback } from 'react'
import { normalizeFeedResult } from '../lib/discoverFeeds.js'

/** @typedef {import('../types/models').FeedResult} FeedResult */
/** @typedef {import('../types/models').DiscoverState} DiscoverState */

/** @param {{ setDiscover: import('react').Dispatch<import('react').SetStateAction<DiscoverState>> }} args */
export default function useDiscoverMergedTracks({ setDiscover }) {
  // 后台补页：首屏先给一小批，剩下的慢请求回来后按 key 去重合并进同一个池。
  // 失败静默——补页只是把池子做大，失败不影响已经画出来的卡片。
  // base 是首屏那一次写进池子的响应对象本身：只有池子还是它（没被重拉/换账号覆盖）才合并，用对象身份判断而不是 epoch——effect 因登录态等依赖重跑会换代次，但那时不该丢掉在途补页。
  /** @type {(key: string, base: FeedResult, run: () => Promise<FeedResult>) => void} */
  const mergeTracks = useCallback(
    (key, base, run) => {
      run()
        .then((res) => {
          res = normalizeFeedResult(res)
          const nextList = res.list
          if (!res?.ok || !Array.isArray(nextList) || !nextList.length) return
          setDiscover((d) => {
            const cur = d[key]
            if (!cur || cur !== base) return d
            const list = cur.list || []
            const seen = new Set(list.map((t) => String(t.key || t.mid || t.id || '')))
            const add = nextList
              .filter(Boolean)
              .filter((t) => !seen.has(String(t.key || t.mid || t.id || '')))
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
  return mergeTracks
}
