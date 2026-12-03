/* 崩溃日志：轮转保留，避免无限增长；主进程异常与子进程退出都写同一份文件。 */
const fs = require('fs')
const { dataFile } = require('../data-path.cjs')

const CRASH_LOG_MAX = 2 * 1024 * 1024

/** @param {string} file */
function rotateCrashLogIfNeeded(file) {
  try {
    if (fs.statSync(file).size < CRASH_LOG_MAX) return
    fs.renameSync(file, file + '.1') // 上一份 .1 直接覆盖
  } catch (_) {}
}

/** @param {string} kind @param {unknown} detail */
function appendCrashLog(kind, detail) {
  try {
    const file = dataFile('crash.log')
    rotateCrashLogIfNeeded(file)
    fs.appendFileSync(file, `[${new Date().toISOString()}] ${kind}\n${detail || ''}\n\n`)
  } catch (_) {}
}

function installCrashLogging() {
  // / S：兜底捕获未处理的 Promise 拒绝，避免第三方音源脚本异常导致进程告警/崩溃
  process.on('unhandledRejection', (err) => {
    const detail =
      err instanceof Error ? err.stack || err.message : typeof err === 'string' ? err : String(err ?? '')
    appendCrashLog('unhandledRejection', detail)
    console.error('[星星Music] 未处理的 Promise 拒绝:', detail)
  })
  process.on('uncaughtExceptionMonitor', (err, origin) => {
    appendCrashLog('uncaughtException:' + origin, err && (err.stack || err.message || err))
  })
}

module.exports = { installCrashLogging, appendCrashLog }
