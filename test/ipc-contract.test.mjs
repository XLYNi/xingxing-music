import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const files = ['electron/preload.cjs', 'electron/lyrics-preload.cjs', 'electron/lyrics-menu-preload.cjs']

/* 按调用位置扫描，而不是按行匹配：lyrics-preload 的 fit 把通道名写在下一行，单行正则永远看不到。 */
function readIpcCalls(rel) {
  const text = readFileSync(path.join(root, rel), 'utf8')
  const calls = []
  const re = /ipcRenderer\.(?:invoke|send|sendSync)\(/g
  let match
  while ((match = re.exec(text))) {
    let i = re.lastIndex
    while (i < text.length && /\s/.test(text[i])) i += 1
    if (text[i] !== "'") continue
    const end = text.indexOf("'", i + 1)
    if (end < 0) continue
    calls.push({
      rel,
      line: text.slice(0, match.index).split(/\r?\n/).length,
      channel: text.slice(i + 1, end),
    })
    re.lastIndex = end + 1
  }
  return calls
}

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
      for (const m of text.matchAll(/ipcMain\.(?:handle|on)\(\s*'([^']+)'/g)) mainChannels.add(m[1])
    }
  }
  walk(path.join(root, 'electron'))

  const allCalls = files.flatMap(readIpcCalls)
  // 明确守住跨行调用：正是这一行曾让 desktop-lyrics-fit 逃过断言。
  assert.ok(
    allCalls.some((call) => call.channel === 'desktop-lyrics-fit'),
    'IPC 调用扫描必须覆盖跨行写法 desktop-lyrics-fit',
  )

  const missing = allCalls
    .filter((call) => !mainChannels.has(call.channel))
    .map((call) => `${call.rel}:${call.line} ${call.channel}`)
  assert.deepEqual(missing, [])
})

/*
 * 反向契约：`ipcMain.on` 注册了却没人调用的通道就是暴露面多出来的孤儿。
 * 正向测试查不出这类问题（它只保证「调用的有 handler」），所以单独扫一遍反向差集。
 * 只扫 `on`：`handle` 方向由上面那条测试覆盖，这里重复扫会掩盖真正的双向不一致。
 */
test('ipcMain.on 注册的通道都有渲染层调用方', () => {
  // 确有保留理由的通道写在这里，并注明原因；空集合是正常状态。
  const ALLOW = new Set()
  const onChannels = new Set()
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name)
      if (ent.isDirectory()) {
        walk(full)
        continue
      }
      if (!ent.name.endsWith('.cjs')) continue
      const text = readFileSync(full, 'utf8')
      for (const m of text.matchAll(/ipcMain\.on\(\s*'([^']+)'/g)) onChannels.add(m[1])
    }
  }
  walk(path.join(root, 'electron'))

  const called = new Set(files.flatMap(readIpcCalls).map((call) => call.channel))
  const orphan = [...onChannels].filter((channel) => !called.has(channel) && !ALLOW.has(channel))
  assert.deepEqual(orphan, [])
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
