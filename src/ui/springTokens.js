/*
 * 弹簧参数的唯一入口：从 design/tokens.css 读取 --ios-spring-<组>-k / -z。
 * 组件不直接写 createSpring({ stiffness, damping })：
 * 1. 同一套手感散在多个文件里，改一处容易漏；
 * 2. damping 是绝对值，脱离 k 没有意义，380/26 与 250/19 必须成对理解；
 * 3. 只有 k + ζ 才能在页面上直接算出“过冲 4.5% / 9.5%”，参数才可验证。
 * 读取结果缓存：CSS 变量是静态的（主题切换不改弹簧），每次 getComputedStyle
 * 都会强制样式解析，组件初始化时读一次即可。读不到时退回调用方给的默认值，
 * 数值与令牌一致，部署顺序错了也不会改变手感。
 */

import { dampingFor } from './spring.js'

const cache = new Map()

/** @param {string} name */
function raw(name) {
  if (typeof document === 'undefined') return ''
  try {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  } catch (_) {
    return ''
  }
}

/**
 * 取一组弹簧参数。@param {string} group tokens 里的组名（press / release / slider / knob / pill）
 * @param {number} kFallback 读不到时用的刚度
 * @param {number} zFallback 读不到时用的阻尼比
 * @returns {{stiffness:number, damping:number, zeta:number}}
 */
/** @param {string} group @param {number} kFallback @param {number} zFallback */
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
