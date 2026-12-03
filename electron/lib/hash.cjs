/* SHA-256 字符串格式的唯一判断口径：64 位十六进制，大小写均可。 */
/** @param {unknown} value */
function isSha256(value) {
  return /^[a-f0-9]{64}$/i.test(String(value || ''))
}

module.exports = { isSha256 }
