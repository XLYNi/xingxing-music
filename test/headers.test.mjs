import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { isQishuiCdn } = require('../electron/net/headers.cjs')

test('字节 CDN Referer 改写按 hostname 后缀匹配，不误伤伪装域名', () => {
  assert.equal(isQishuiCdn('https://365yg.com/video/a.mp4'), true)
  assert.equal(isQishuiCdn('https://a.douyinpic.com/cover.jpg'), true)
  assert.equal(isQishuiCdn('https://365yg.com.evil.example/a.mp4'), false)
  assert.equal(isQishuiCdn('https://not365yg.com/a.mp4'), false)
  assert.equal(isQishuiCdn('not a url'), false)
})
