/*
 * 音质菜单每档的实际文件体积
 *
 * 打开菜单才去查（主进程按档位取播放地址 + HEAD），关掉或换歌立刻作废；
 * 带 token 防止慢请求把上一首的大小糊到这一首上。
 */
import { useEffect, useRef, useState } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {{ value: string, label?: string }} AudioQualityOption */

/** @param {{ qualityOpen: boolean, qualitySource: string, qualityItems: readonly AudioQualityOption[], current?: Track | null, setQualityOpen: (open: boolean) => void }} args */
export default function useQualitySizes({
  qualityOpen,
  qualitySource,
  qualityItems,
  current,
  setQualityOpen,
}) {
  const [qualitySizes, setQualitySizes] = useState(
    /** @type {Record<string, { bytes?: number }> | null} */ (null),
  )
  const [qualitySizesLoading, setQualitySizesLoading] = useState(false)
  const qualitySizesToken = useRef(0)
  useEffect(() => {
    if (!qualityOpen || !qualitySource || qualityItems.length < 2) {
      qualitySizesToken.current++
      setQualitySizes(null)
      setQualitySizesLoading(false)
      return
    }
    const api = ElectronAPI()
    if (!api?.audioQualitySizes) {
      setQualitySizes(null)
      setQualitySizesLoading(false)
      return
    }
    const token = ++qualitySizesToken.current
    setQualitySizes(null)
    setQualitySizesLoading(true)
    api
      .audioQualitySizes({
        source: qualitySource,
        track: current,
        qualities: qualityItems.map((item) => item.value),
      })
      .then((/** @type {{ ok?: boolean, sizes?: Record<string, { bytes?: number }> }} */ res) => {
        if (token !== qualitySizesToken.current) return
        setQualitySizes(res?.ok ? res.sizes || {} : null)
      })
      .catch(() => {
        if (token === qualitySizesToken.current) setQualitySizes(null)
      })
      .finally(() => {
        if (token === qualitySizesToken.current) setQualitySizesLoading(false)
      })
  }, [qualityOpen, qualitySource, current, qualityItems])
  // 其它浮层打开时收起音质菜单；音质菜单自身不进入 App 的 overlayOpen 状态。
  useEffect(() => {
    const closeQuality = () => setQualityOpen(false)
    window.addEventListener('xingxing-overlay-open', closeQuality)
    return () => window.removeEventListener('xingxing-overlay-open', closeQuality)
  }, [setQualityOpen])
  return { qualitySizes, qualitySizesLoading }
}
