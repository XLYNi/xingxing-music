/*
 * 引擎文件摘要：自定义音源导入与更新校验必须用同一套 hex 口径，
 * 否则同一次下载在两处算出的指纹可能不同。
 */
const crypto = require('crypto')

/**
 * @param {Buffer} buf
 * @returns {string}
 */
function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

module.exports = { sha256 }
