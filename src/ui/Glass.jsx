import { useEffect, useRef } from 'react'
import { applyGlass } from './glassSurface'
import { SQUIRCLE_K } from './shapeSDF'

/* 液态玻璃面板：把 applyGlass 装到宿主面板上（侧栏 / 播放条）。
   材质细节全部在 glassSurface.js 里，这里只负责挂载和清理。
   band / strength 不传时由 applyGlass 按面板尺寸自动取档；
   diffuse 是"扩散"半径（功能层专用），0 表示只做折射。
   radius 默认不传：以 CSS 的 border-radius 为唯一真值（传了就覆盖，
   之前播放条传 36 而 CSS 是 38，角上就差出 2px 的缝）。
   squircle 默认 SQUIRCLE_K —— 与 CSS `corner-shape: squircle` 同一条曲线；
   胶囊形（radius ≥ 短边一半）由 powerFor 自动退回圆弧。 */
export default function Glass({ radius, band, strength, diffuse = 0, squircle = SQUIRCLE_K }) {
  const ref = useRef(null)

  useEffect(() => {
    const host = ref.current?.parentElement
    if (!host) return
    const dispose = applyGlass(host, { radius, band, strength, diffuse, squircle })
    return dispose
  }, [radius, band, strength, diffuse, squircle])

  return <div className="glass-layer" ref={ref} aria-hidden="true" />
}
