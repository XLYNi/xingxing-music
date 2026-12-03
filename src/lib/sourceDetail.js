/* 下钻列表的纯映射，脱离 React 组件做回归测试。 */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {{ listId: string, list: Track[] }} DetailSource */
export const DETAIL_FALLBACK = { listId: 'qq-hot', list: /** @type {Track[]} */ ([]) }

/** @param {string} kind @param {Record<string, DetailSource>} sources @returns {DetailSource} */
export function resolveDetailSource(kind, sources) {
  return sources?.[kind] || sources?.hot || DETAIL_FALLBACK
}

// 登录态失效时不能再渲染上一账号/登出前的缓存列表。
/** @param {{ list?: Track[] } | null | undefined} source @param {boolean} needsLogin @returns {Track[]} */
export function visibleDetailList(source, needsLogin) {
  return needsLogin ? [] : source?.list || []
}
