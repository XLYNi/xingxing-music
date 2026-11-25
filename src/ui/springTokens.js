/* 弹簧参数唯一入口：从 design/tokens.css 读 --ios-spring-<组>-k / -z。

   为什么不让组件直接 createSpring({stiffness: 380, damping: 26})：
   1. 同一个"手感"被 4 个文件各写一遍，改一处必漏三处；
   2. damping 是绝对值，脱离 k 就没有意义 —— 380/26 与 250/19 必须成对理解；
   3. 口径要能验收：只有 k + ζ 才能在页面上直接算出"过冲 4.5% / 9.5%"。

   读完缓存：CSS 变量是静态的（主题切换也不改弹簧），每次 getComputedStyle
   都会强制一次样式解析，组件初始化时一次就够。读不到时退回调用方给的默认值，
   且数值与原代码完全一致，所以部署顺序错了也不会改变手感。 */

import { dampingFor } from './spring.js'

const cache = new Map()

function raw(name) {
  if (typeof document === 'undefined') return ''
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  } catch (_) {
    return ''
  }
}

/**
 * 取一组弹簧参数。
 * @param {string} group  tokens 里的组名（press / release / slider / knob / pill）
 * @param {number} kFallback 读不到时用的刚度
 * @param {number} zFallback 读不到时用的阻尼比
 * @returns {{stiffness:number, damping:number, zeta:number}}
 */
export function springPair(group, kFallback, zFallback) {
  const hit = cache.get(group)
  if (hit) return hit

  const kRaw = raw(`--ios-spring-${group}-k`)
  const zRaw = raw(`--ios-spring-${group}-z`)
  const kNum = Number(kRaw)
  const zNum = Number(zRaw)

  const stiffness = Number.isFinite(kNum) && kNum > 0 ? kNum : kFallback
  const zeta = Number.isFinite(zNum) && zNum > 0 && zNum < 1 ? zNum : zFallback

  const rec = { stiffness, damping: dampingFor(stiffness, zeta), zeta }
  cache.set(group, rec)
  return rec
}

/* 只给 DEV 探针用：清缓存后能读到改过的 tokens（热更新时 CSS 变量会变）。 */
export function resetSpringTokens() {
  cache.clear()
}
