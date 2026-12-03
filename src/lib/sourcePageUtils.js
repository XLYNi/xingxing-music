/*
 * 音源页小工具：总数展示、汽水「喜欢」文案、首页滚动容器定位。
 */
/** @param {{ total?: unknown } | null | undefined} v @returns {number | string} */
export const totalOf = (v) => {
  const total = Number(v?.total)
  return Number.isFinite(total) ? total : '—'
}
// 汽水车机 /playlist/detail/ 对红心歌单只回可播曲目，但歌单元数据仍有 track_cnt。
// 有 expected 且大于实际列表时明确显示“当前可播 N 首”，不把截断后的 4 首当成全部。
/** @param {{ total?: unknown, expected?: unknown } | null | undefined} v */
/** @param {{ total?: unknown, expected?: unknown } | null | undefined} v @returns {string} */
export const qishuiLikedSub = (v) => {
  const total = Number(v?.total)
  const expected = Number(v?.expected)
  return Number.isFinite(expected) && Number.isFinite(total) && expected > total
    ? `共 ${expected} 首 · 当前可播 ${total} 首`
    : `共 ${totalOf(v)} 首 · 汽水红心歌单`
}

// 音源首页（落雪用 .lx-home，其它平台用 .discover-area）才是真正滚动的那层
// 进入歌单详情后它会被卸载，所以返回时必须把 scrollTop 还给新建的同名节点。
/** @returns {HTMLElement | null} */
export function sourceHomeScroller() {
  const content = document.querySelector('.content')
  return content?.querySelector('.lx-home') || content?.querySelector('.discover-area') || null
}
