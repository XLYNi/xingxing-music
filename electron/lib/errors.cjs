/*
 * 错误文本收敛：IPC 返回值、日志与用户提示都只依赖这一份实现，
 * 避免各模块各写一份 catch 里的字符串拼装而出现口径漂移。
 */

/**
 * 把 catch 到的任意值转成可直接展示的文本。
 *
 * 口径：Error 取 message；带 message/msg 的对象取文本（上游 API 常抛这种形状，不处理就会显示 [object Object]）；
 * 字符串原样；数字/布尔 String 化；其余对象尽量 JSON 化；实在没有可读文本才用 fallback。
 *
 * @param {unknown} err
 * @param {string} [fallback]
 * @returns {string}
 */
function errorMessage(err, fallback = '') {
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

/**
 * 判断是否 ENOENT（文件不存在时多数调用方按“首次运行”处理，而不是报错）。
 * @param {unknown} err
 * @returns {boolean}
 */
function isEnoent(err) {
  return err instanceof Error && /** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT'
}

module.exports = { errorMessage, isEnoent }
