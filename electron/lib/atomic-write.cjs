/*
 * 状态文件一律原子写：先写唯一 .tmp 再 fsync + rename，避免写到一半崩溃留下截断的 JSON。固定 .tmp 会让两个并发保存互相覆盖/rename 失败，所以临时文件名带 pid +
 * 随机串。
 */
const fs = require('fs')
const fsp = require('fs').promises
const crypto = require('crypto')

function tempName(file) {
  return `${file}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`
}

function writeFileAtomic(file, text) {
  const tmp = tempName(file)
  let fd = null
  try {
    fd = fs.openSync(tmp, 'wx', 0o600)
    fs.writeFileSync(fd, text, 'utf8')
    // 先确保数据落到磁盘，再 rename；否则崩溃时可能 rename 成功但内容还在页缓存。
    try {
      fs.fsyncSync(fd)
    } catch (_) {}
    fs.closeSync(fd)
    fd = null
    fs.renameSync(tmp, file)
    return true
  } catch (err) {
    try {
      if (fd != null) fs.closeSync(fd)
    } catch (_) {}
    try {
      fs.unlinkSync(tmp)
    } catch (_) {}
    console.error('[星星Music] 状态文件写入失败:', file, err && err.message)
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
  let fh = null
  try {
    fh = await fsp.open(tmp, 'wx', 0o600)
    await fh.writeFile(text, 'utf8')
    try {
      await fh.sync()
    } catch (_) {}
    await fh.close()
    fh = null
    // 允许调用方在 rename 前放弃：旧快照写完后若已有更新的同步保存落盘，就不能再把旧内容 rename 到目标文件上。
    if (canCommit && !canCommit()) {
      try {
        await fsp.unlink(tmp)
      } catch (_) {}
      return true
    }
    await fsp.rename(tmp, file)
    return true
  } catch (err) {
    try {
      if (fh) await fh.close()
    } catch (_) {}
    try {
      await fsp.unlink(tmp)
    } catch (_) {}
    console.error('[星星Music] 状态文件异步写入失败:', file, err && err.message)
    return false
  }
}

module.exports = { writeFileAtomic, writeFileAtomicAsync }
