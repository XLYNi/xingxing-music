/* * 发现页响应的统一整形 * * ok:true 却没有 list、list 里混入无标识对象时，不能把空数组当“成功空态” * 写进卡片，否则页面既不显示内容也不报错。 */ /** @typedef {import('../types/models').Track} Track */ /** @typedef {import('../types/models').FeedResult} FeedResult */ // 统一发现页响应形状：ok:true 却没有 list、list 里混入无标识对象时，
// 不能把空数组当“成功空态”写进卡片，否则页面既不显示内容也不报错。
/** @param {unknown} res @returns {FeedResult} */
export function normalizeFeedResult(res) {
  if (!res || typeof res !== 'object') return { ok: false, msg: '加载失败', list: [] }
  const raw = /** @type {FeedResult} */ (res)
  if (raw.ok !== true) return raw
  if (!Array.isArray(raw.list)) {
    return { ...raw, ok: false, msg: raw.msg || '接口返回格式异常', list: [] }
  }
  const list = raw.list
    .filter((t) => t && typeof t === 'object')
    .map((t) => {
      const id = t.key || t.mid || t.id
      return id ? (t.key ? t : { ...t, key: String(id) }) : null
    })
    .filter(Boolean)
  return { ...raw, list: /** @type {Track[]} */ (list) }
}
