import { useEffect, useRef } from 'react'

/*
 * 滚动到底自动加载。
 *
 * 两条触发路径，各自防止重复请求：
 * 1. 滚动事件：距底 160px 内触发；加载中由 enabled 挡住，请求结束前不会二次进入。
 * 2. 条目数变化：数据追加后内容仍不足一屏时补一次，否则大窗口下第一页就滚不动，
 *    用户永远看不到第二页。
 *
 * 失败保护：不在 enabled 恢复时无条件重试。音源超时后 searchHasMore 仍是 true，
 * 若挂载即触发就会变成每轮失败都立刻重发；只允许用户继续滚动（或条目数真的变了）
 * 才再次请求，失败提示由调用方负责。
 */
const END_THRESHOLD = 160

/**
 * @param {import('react').RefObject<HTMLElement | null>} ref 滚动容器
 * @param {{ enabled?: boolean, itemCount?: number, onEnd?: (() => void) | null }} options
 */
export default function useScrollEnd(ref, { enabled = false, itemCount = 0, onEnd = null }) {
  const onEndRef = useRef(onEnd)
  onEndRef.current = onEnd
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled

  useEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const handleScroll = () => {
      if (!enabledRef.current) return
      if (el.scrollHeight - el.scrollTop - el.clientHeight <= END_THRESHOLD) onEndRef.current?.()
    }
    el.addEventListener('scroll', handleScroll, { passive: true })
    return () => el.removeEventListener('scroll', handleScroll)
  }, [ref])

  useEffect(() => {
    if (!enabledRef.current) return
    const el = ref.current
    if (!el) return
    if (el.scrollHeight <= el.clientHeight + END_THRESHOLD) onEndRef.current?.()
  }, [itemCount, ref])
}
