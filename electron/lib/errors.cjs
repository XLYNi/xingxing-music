/*
 * 错误文本收敛：IPC 返回值、日志与用户提示都只依赖这一份实现，
 * 避免各模块各写一份 catch 里的字符串拼装而出现口径漂移。
 */

/**
 * 把 catch 到的任意值转成可直接展示的文本。
 * @param {unknown} err
 * @returns {string}
 */
function errorMessage(err) {
  return err instanceof Error ? err.message : String(err ?? '')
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
