import { baseKey } from './trackUtils.js'

/**
 * 把页面层的删除目标解析成曲库里的真实条目。
 *
 * 曲库列表会经过搜索、排序、分组和歌手/专辑焦点视图，页面下标不再等于
 * 全量曲库下标；因此优先接受稳定的 track key，只有旧调用方仍传数字时才
 * 按全量下标回退。
 */
/** @param {import('../types/models').Track[]} list @param {string | number} target */
export function resolveLibraryTrack(list, target) {
  if (!Array.isArray(list)) return null
  if (typeof target === 'string') {
    const key = baseKey(target)
    if (!key) return null
    return list.find((track) => baseKey(track?.key) === key) || null
  }
  if (Number.isInteger(target) && target >= 0) return list[target] || null
  return null
}
