/*
 * 发现页失败自动重试
 *
 * 按卡片/源独立计数，最多 3 次指数退避；预算用完后每 60 秒轻量补一次，
 * 让网络恢复、登录态刚就绪或上游限流解除后卡片能自愈。切页时清零预算。
 */
import { useCallback, useEffect, useRef, useState } from 'react'

/** @param {{ nav: string, view: string }} args */
export default function useDiscoverRetry({ nav, view }) {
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
  return { discoverRetryTick, setDiscoverRetryTick, discoverRetryRef, scheduleDiscoverRetry }
}
