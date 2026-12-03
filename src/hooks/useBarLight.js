/*
 * 控制栏玻璃的面高光
 *
 * 和侧栏一样，只写同一张功能玻璃上的 --bar-hx / --bar-hy，不新增元素、
 * 不加 backdrop-filter、不叠第二层玻璃。指针在条内跟着走；离开回中心，
 * 避免高光停在旧位置。几何在 pointerenter 时量一次，resize 后作废。
 */
import { useEffect, useRef } from 'react'

export default function useBarLight() {
  /*
   * 控制栏整块玻璃的面高光：和侧栏一样，只写同一张功能玻璃上的
   * --bar-hx / --bar-hy，不新增元素、不加 backdrop-filter、不叠第二层玻璃。指针在条内跟着走；离开回中心，避免高光停在旧位置。
   */
  /* 条内高光只需要相对条本身的坐标，几何在 pointerenter 时量一次即可，避免每个 pointermove 都 getBoundingClientRect 触发同步布局。 */
  const barRectRef = useRef(/** @type {DOMRect | null} */ (null))
  // 窗口大小变化后旧的条几何已经失效，下一次 pointermove 重新量。
  useEffect(() => {
    const onResize = () => {
      barRectRef.current = null
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const barLightFrameRef = useRef(0)
  /** @param {import('react').PointerEvent<HTMLElement>} e */
  const resetBarLight = (e) => {
    cancelAnimationFrame(barLightFrameRef.current)
    const bar = e.currentTarget
    bar.style.setProperty('--bar-hx', '50%')
    bar.style.setProperty('--bar-hy', '50%')
  }
  /** @param {import('react').PointerEvent<HTMLElement>} e */
  const updateBarLight = (e) => {
    const bar = e.currentTarget
    const r = barRectRef.current || bar.getBoundingClientRect()
    const x = e.clientX - r.left
    const y = e.clientY - r.top
    // pointermove 频率可达 1000Hz；每帧最多写一次 CSS 变量，避免拖动时样式重算排队。
    cancelAnimationFrame(barLightFrameRef.current)
    barLightFrameRef.current = requestAnimationFrame(() => {
      if (x < 0 || y < 0 || x > r.width || y > r.height) {
        bar.style.setProperty('--bar-hx', '50%')
        bar.style.setProperty('--bar-hy', '50%')
        return
      }
      bar.style.setProperty('--bar-hx', ((x / r.width) * 100).toFixed(1) + '%')
      bar.style.setProperty('--bar-hy', ((y / r.height) * 100).toFixed(1) + '%')
    })
  }
  return { barRectRef, resetBarLight, updateBarLight }
}
