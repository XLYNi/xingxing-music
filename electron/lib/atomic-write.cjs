const fs = require('fs')
const fsp = require('fs').promises
const crypto = require('crypto')

/** @param {string} file */
function tempName(file) {
  return `${file}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`
}

/** @param {string} file @param {string} text @returns {boolean} */
function writeFileAtomic(file, text) {
  const tmp = tempName(file)
  /** @type {number | null} */
  let fd = null
  try {
    fd = fs.openSync(tmp, 'wx', 0o600)
    fs.writeFileSync(fd, text, 'utf8')
    // 先确保数据落到磁盘，再 rename；否则崩溃时可能 rename 成功但内容还在页缓存。
    try {
      fs.fsyncSync(fd)
    } catch {}
    fs.closeSync(fd)
    fd = null
    fs.renameSync(tmp, file)
    return true
  } catch (/** @type {any} */ err) {
    try {
      if (fd != null) fs.closeSync(fd)
    } catch {}
    try {
      fs.unlinkSync(tmp)
    } catch {}
    console.error('[星星Music] 状态文件写入失败:', file, err instanceof Error ? err.message : String(err))
    return false
  }
}

// 大 JSON 的普通保存走异步原子写，避免 20MB 同步写阻塞主进程事件循环。
// 调用方仍需串行化（同一文件不要并发 rename），否则旧快照可能覆盖新快照。
/**
 * @param {string} file
 * @param {string} text
 * @param {{ canCommit?: () => boolean }} [options]
 */
async function writeFileAtomicAsync(file, text, { canCommit } = {}) {
  const tmp = tempName(file)
  /** @type {import('fs').promises.FileHandle | null} */
  let fh = null
  try {
    fh = await fsp.open(tmp, 'wx', 0o600)
    await fh.writeFile(text, 'utf8')
    try {
      await fh.sync()
    } catch {}
    await fh.close()
    fh = null
    if (canCommit && !canCommit()) {
      try {
        await fsp.unlink(tmp)
      } catch {}
      return true
    }
    await fsp.rename(tmp, file)
    return true
  } catch (/** @type {any} */ err) {
    try {
      if (fh) await fh.close()
    } catch {}
    try {
      await fsp.unlink(tmp)
    } catch {}
    console.error('[星星Music] 状态文件异步写入失败:', file, err instanceof Error ? err.message : String(err))
    return false
  }
}

module.exports = { writeFileAtomic, writeFileAtomicAsync }
