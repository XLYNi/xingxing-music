// 内置壁纸库：三张星野/星轨/星图都保留，默认星野。
// src 由 Vite 直接产出带指纹的 URL；lum 用于浅色主题判断正文该深还是浅。
import starfield from './wall.jpg'
import stardome from './wall-stardome.jpg'
import starmap from './wall-starmap.jpg'

export const DEFAULT_WALL_PRESET = 'starfield'

export const WALL_PRESETS = [
  {
    id: 'starfield',
    name: '星野',
    desc: '淡紫银河 · 月牙山脊',
    src: starfield,
    lum: 0.78,
    veilLight: 0,
    veilDark: 0.18,
  },
  {
    id: 'stardome',
    name: '星轨',
    desc: '玻璃穹顶 · 同心星轨',
    src: stardome,
    lum: 0.79,
    veilLight: 0,
    veilDark: 0.18,
  },
  {
    id: 'starmap',
    name: '星图',
    desc: '金色星座 · 晨光山形',
    src: starmap,
    lum: 0.84,
    veilLight: 0,
    veilDark: 0.18,
  },
]

/** @param {string} id */
export function wallPresetById(id) {
  return WALL_PRESETS.find((p) => p.id === id) || WALL_PRESETS[0]
}
