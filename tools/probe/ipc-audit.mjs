/* IPC 通道对账：main 注册的 handle/on vs preload 暴露给渲染层的 invoke/send */
import fs from 'node:fs'

const main = fs
  .readdirSync('electron')
  .filter((f) => f.endsWith('.cjs'))
  .map((f) => fs.readFileSync(`electron/${f}`, 'utf8'))
  .join('\n')
const preload = fs.readFileSync('electron/preload.cjs', 'utf8')
const src = fs
  .readdirSync('src', { recursive: true })
  .filter((f) => /\.(jsx?|mjs)$/.test(String(f)))
  .map((f) => fs.readFileSync(String(f).startsWith('src') ? String(f) : `src/${f}`, 'utf8'))
  .join('\n')

const handled = new Set([...main.matchAll(/ipcMain\.(?:handle|on)\(\s*'([^']+)'/g)].map((m) => m[1]))
const exposed = new Set([...preload.matchAll(/(?:invoke|send)\(\s*'([^']+)'/g)].map((m) => m[1]))
/* preload 里也可能 createWrapper('ch') 之类，先把字符串通道全抓一遍 */
const allInPreload = new Set([...preload.matchAll(/'([a-z][a-z0-9:-]{3,})'/gi)].map((m) => m[1]))

const exposedNotHandled = [...exposed].filter((c) => !handled.has(c))
const handledNotExposed = [...handled].filter((c) => !allInPreload.has(c))

console.log('main 注册通道 =', handled.size)
console.log('preload 暴露通道 =', exposed.size)
console.log('\n[A] preload 暴露但 main 没注册（调用会挂）:', exposedNotHandled.length)
exposedNotHandled.forEach((c) => console.log('   ', c))
console.log('\n[B] main 注册但 preload 没提到（可能是主进程内部事件，需人工判）:', handledNotExposed.length)
handledNotExposed.forEach((c) => console.log('   ', c))
console.log('\npreload 里出现的全部字符串通道（抽样）:', [...exposed].join(' '))
console.log(
  '\n渲染层直接用的通道名（若绕过 preload 会报错）:',
  src
    .match(/['"](?:to-|from-)[a-z-]+['"]/gi)
    ?.slice(0, 10)
    ?.join(' ') || '（无）',
)
