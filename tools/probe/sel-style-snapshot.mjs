/* 逐元素样式快照：把「某个选择器命中的每一个元素」的关键属性全量取出来，用来证明
   「把规则挪个位置、合并成一条」没有让任何元素的计算值发生变化。
   和 computed.mjs 的区别：computed 只取每个选择器的第一个元素、取全属性；
   这个取每个选择器命中的全部元素、只取合并涉及的属性（+一组核心属性），专治级联翻盘。

   用法：
     node tools/probe/sel-style-snapshot.mjs <out.json> [导航文字] [theme] [transparency] [名单路径]
   观察名单默认读 _probe/merge-plan.json（由 css-merge-dup.mjs 生成）；
   做前后对照时请显式传同一份名单（一般是 _probe/watch-plan.json，css-merge-dup --watch 生成）。
*/
import fs from 'node:fs'

const out = process.argv[2] || '_probe/sel-snap.json'
const navTo = process.argv[3] || '本地曲库'
const theme = process.argv[4] || 'light'
const transp = process.argv[5] || 'clear'

const planPath = process.argv[6] || '_probe/merge-plan.json'
const plan = fs.existsSync(planPath) ? JSON.parse(fs.readFileSync(planPath, 'utf8')) : { selectors: [], props: [] }
const CORE = ['display', 'position', 'z-index', 'opacity', 'color', 'background-color',
  'border-top-color', 'border-top-width', 'border-top-style', 'box-shadow', 'filter',
  'transform', 'visibility', 'overflow-x', 'overflow-y', 'font-size', 'font-weight']
const PROPS = [...new Set([...CORE, ...plan.props])]

const list = await (await fetch('http://127.0.0.1:9222/json/list')).json()
const page = list.find((t) => t.type === 'page' && String(t.url).includes('5173'))
const ws = new WebSocket(page.webSocketDebuggerUrl)
let seq = 0
const pending = new Map()
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data)
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
})
const send = (method, params) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })) })
await new Promise((r) => ws.addEventListener('open', r, { once: true }))
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
  return r.result?.result?.value
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/* 用 JS 的 el.click() 切页：CDP 鼠标事件打到 .nav-item 中心时会被子元素吞掉或落到别处，
   曾经出现过"nav 返回 true 但页面没切"，快照就抓错页。 */
const clickNav = async (text) => {
  const ok = await ev(`(() => {
    const el = [...document.querySelectorAll('.side-nav .nav-item')].find(e => e.textContent.trim() === ${JSON.stringify(text)})
    if (!el) return false
    el.click()
    return true
  })()`)
  await sleep(800)
  return ok
}
const activeNav = async () => ev(`(
  [...document.querySelectorAll('.side-nav .nav-item')].filter(e => e.className.includes('active')).map(e => e.textContent.trim()).join(',')
)`)

console.log('nav', navTo, await clickNav(navTo), '当前页 =', await activeNav())
const stateExpr = `(() => {`
  + `document.documentElement.dataset.theme = ${JSON.stringify(theme)};`
  + `document.documentElement.dataset.transparency = ${JSON.stringify(transp)};`
  + `return document.documentElement.dataset.theme + '/' + document.documentElement.dataset.transparency })()`
console.log('state =', await ev(stateExpr))
await sleep(4200)

const data = await ev(`(() => {
  const sels = ${JSON.stringify(plan.selectors)}
  const props = ${JSON.stringify(PROPS)}
  const out = {}
  for (const sel of sels) {
    let els = []
    try { els = [...document.querySelectorAll(sel)] } catch (e) { continue }
    if (!els.length) { out[sel] = { count: 0 }; continue }
    const rows = []
    for (const el of els.slice(0, 40)) {
      const cs = getComputedStyle(el)
      const v = {}
      for (const p of props) { const val = cs.getPropertyValue(p); if (val) v[p] = val }
      const b = el.getBoundingClientRect()
      rows.push({ rect: [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)], v })
    }
    out[sel] = { count: els.length, rows }
  }
  return out
})()`)

fs.writeFileSync(out, JSON.stringify(data))
const withEls = Object.keys(data).filter(k => data[k].count > 0)
console.log('saved', out, '选择器有元素 =', withEls.length, '/', plan.selectors.length, ' 元素总数 =', withEls.reduce((a, k) => a + data[k].count, 0))
ws.close()
