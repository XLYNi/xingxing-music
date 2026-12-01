import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import cspModule from '../electron/net/csp.cjs'
import headers from '../electron/net/headers.cjs'

const { buildCsp, injectCsp, CSP_PLACEHOLDER } = cspModule
const normalize = (s) => s.replace(/\s+/g, ' ').trim()

test('index.html 只留 CSP 占位符，注入后的 meta 与主进程生产 CSP 一致', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  assert.ok(html.includes(CSP_PLACEHOLDER), 'index.html 缺少 CSP 占位符')
  const injected = injectCsp(html, false)
  const m = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(injected)
  assert.ok(m, '注入后缺少 meta CSP')
  assert.equal(normalize(buildCsp(false)), normalize(m[1]))
  // headers.cjs 必须复用同一份策略，不能自己再维护一份。
  assert.equal(headers.buildCsp(false), buildCsp(false))
})

test('开发 CSP 只额外放开 Vite 内联 preamble 与本地 HMR ws', () => {
  const dev = buildCsp(true)
  assert.ok(dev.includes("script-src 'self' 'unsafe-inline'"))
  assert.ok(dev.includes('ws://127.0.0.1:5173'))
  assert.ok(!dev.includes("'unsafe-eval'"))
})

test('生产 CSP 不放行 inline script / eval', () => {
  const policy = buildCsp(false)
  assert.ok(!policy.includes("script-src 'self' 'unsafe-inline'"))
  assert.ok(!policy.includes("'unsafe-eval'"))
})

test('img-src 不放行任意 http(s) / file:', () => {
  const policy = buildCsp(false)
  const img = policy.split('; ').find((part) => part.startsWith('img-src ')) || ''
  assert.ok(!/(^|\s)https:(\s|$)/.test(img), 'img-src 不能放行任意 https:')
  assert.ok(!/(^|\s)http:(\s|$)/.test(img), 'img-src 不能放行任意 http:')
  assert.ok(!/(^|\s)file:(\s|$)/.test(img), 'img-src 不能放行任意 file:')
  assert.ok(img.includes('https://*.126.net'), '应保留网易封面 CDN')
  assert.ok(img.includes('wall-asset:'), '应保留本地壁纸协议')
})
