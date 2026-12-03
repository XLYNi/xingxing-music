/* 下钻列表的纯映射，脱离 React 组件做回归测试。 */
export const DETAIL_FALLBACK = { listId: 'qq-hot', list: [] }

/** @param {string} kind @param {any} sources */
export function resolveDetailSource(kind, sources) {
  return sources?.[kind] || sources?.hot || DETAIL_FALLBACK
}

// 登录态失效时不能再渲染上一账号/登出前的缓存列表。
/** @param {any} source @param {boolean} needsLogin */
export function visibleDetailList(source, needsLogin) {
  return needsLogin ? [] : source?.list || []
}
