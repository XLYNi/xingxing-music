/*
 * 渲染层的错误文本口径，与主进程 electron/lib/errors.cjs 保持一致：
 * Error 取 message；带 message/msg 的对象取文本；字符串原样；其余兜底。
 * 各页面/组件直接拼接 err.message 会让“上游抛对象”时显示 [object Object]。
 */

/**
 * @param {unknown} err
 * @param {string} [fallback]
 * @returns {string}
 */
export function errorText(err, fallback = '') {
  if (err == null) return fallback
  if (err instanceof Error) return err.message || fallback
  if (typeof err === 'string') return err || fallback
  if (typeof err === 'number' || typeof err === 'boolean') return String(err)
  if (typeof err === 'object') {
    const rec = /** @type {{ message?: unknown, msg?: unknown }} */ (err)
    if (typeof rec.message === 'string' && rec.message) return rec.message
    if (typeof rec.msg === 'string' && rec.msg) return rec.msg
    try {
      const text = JSON.stringify(err)
      if (text && text !== '{}' && text !== 'null') return text
    } catch {
      // 循环引用等无法序列化的对象，退回 fallback
    }
  }
  return fallback
}
