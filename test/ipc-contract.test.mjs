import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const files = ['electron/preload.cjs', 'electron/lyrics-preload.cjs']

/* 渲染层到主进程的 IPC 只允许「单对象参数」。这里逐行检查，够用且不依赖解析器：带逗号的调用，逗号后必须是 `{` 或换行后的 `{`。 */
test('IPC 调用只传单个对象参数', () => {
  const bad = []
  for (const rel of files) {
    const text = readFileSync(path.join(root, rel), 'utf8')
    for (const [i, line] of text.split(/\r?\n/).entries()) {
      const m = line.match(/ipcRenderer\.(?:invoke|send|sendSync)\('([^']+)'\s*,\s*(.*)$/)
      if (!m) continue
      const rest = m[2].trim()
      if (!rest.startsWith('{')) bad.push(`${rel}:${i + 1} ${m[1]} -> ${rest.slice(0, 40)}`)
    }
  }
  assert.deepEqual(bad, [])
})

/* 每个渲染层调用都必须有主进程 handler，删通道时不会只删一半。 */
test('IPC 通道都有主进程注册', () => {
  const mainChannels = new Set()
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name)
      if (ent.isDirectory()) {
        walk(full)
        continue
      }
      if (!ent.name.endsWith('.cjs')) continue
      const text = readFileSync(full, 'utf8')
      for (const m of text.matchAll(/ipcMain\.(?:handle|on)\('([^']+)'/g)) mainChannels.add(m[1])
    }
  }
  walk(path.join(root, 'electron'))

  const missing = []
  for (const rel of files) {
    const text = readFileSync(path.join(root, rel), 'utf8')
    for (const [i, line] of text.split(/\r?\n/).entries()) {
      const m = line.match(/ipcRenderer\.(?:invoke|send|sendSync)\('([^']+)'/)
      if (m && !mainChannels.has(m[1])) missing.push(`${rel}:${i + 1} ${m[1]}`)
    }
  }
  assert.deepEqual(missing, [])
})

/* 异常出口必须在任何业务模块 register(ipcMain) 之前装上，否则后注册的 handler 拿不到兜底。 */
test('IPC 异常出口先于业务注册安装', () => {
  const main = readFileSync(path.join(root, 'electron/main.cjs'), 'utf8')
  const installAt = main.indexOf('installIpcResultContract(ipcMain')
  const firstRegisterAt = main.indexOf('.register(ipcMain')
  assert.notEqual(installAt, -1, 'main.cjs 未安装 IPC 异常出口')
  assert.notEqual(firstRegisterAt, -1, 'main.cjs 未找到业务 IPC 注册')
  assert.ok(installAt < firstRegisterAt, 'IPC 异常出口必须早于业务注册')
})
