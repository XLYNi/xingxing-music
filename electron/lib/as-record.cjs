/*
 * 把 unknown 收成普通对象。null 与原始值返回空对象，调用方可以安全地按字段取值；
 * 数组会被原样收下（与原实现一致，调用方只按字符串键取值）。
 * 之前 store 下三个模块各写了一份，语义必须保持一致。
 */

/**
 * @param {unknown} value
 * @returns {Record<string, unknown>}
 */
function asRecord(value) {
  return value && typeof value === 'object' ? /** @type {Record<string, unknown>} */ (value) : {}
}

module.exports = { asRecord }
