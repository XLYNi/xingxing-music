/*
 * 主进程侧“已由目录选择器确认”的路径集合。渲染层可以传绝对路径，但只有这里登记过的目录才允许成为下载根或曲库监听根。启动时 settings.load 会把已持久化的合法目录重新登记，保证重启后仍可用；
 * 新目录必须走主进程的 dialog 选择器，不能由 set-ui-settings 直接注入。
 */
const path = require('path')

const approved = new Set()

function normalize(/** @type {string} */ value) {
  if (typeof value !== 'string') return ''
  const raw = value.trim().replace(/\0/g, '')
  if (!raw || !path.isAbsolute(raw)) return ''
  const resolved = path.resolve(raw)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function approve(/** @type {string} */ value) {
  const key = normalize(value)
  if (!key) return ''
  approved.add(key)
  return value
}

function isApproved(/** @type {string} */ value) {
  const key = normalize(value)
  return !!key && approved.has(key)
}

function clear() {
  approved.clear()
}

module.exports = { approve, isApproved, clear }
