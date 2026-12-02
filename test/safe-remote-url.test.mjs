import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const {
  isPrivateAddress,
  isPrivateMediaHost,
  resolveSafeRemoteUrl,
} = require('../electron/lib/safe-remote-url.cjs')

test('安全远端地址：拒绝本机、私网、链路本地与 IPv4-mapped IPv6', () => {
  for (const ip of [
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.1.1',
    '100.64.0.1',
    '0.0.0.1',
    '::1',
    '::ffff:127.0.0.1',
    'fe80::1',
    'fd00::1',
  ]) {
    assert.equal(isPrivateAddress(ip), true, ip)
  }
  assert.equal(isPrivateAddress('1.1.1.1'), false)
  assert.equal(isPrivateAddress('2606:4700:4700::1111'), false)
})

test('安全远端地址：拒绝 localhost 尾点、凭据、非标准端口与非法协议', async () => {
  for (const url of [
    'http://localhost./a',
    'http://user:pass@example.com/a',
    'http://example.com:8080/a',
    'file:///C:/a.mp3',
    'ftp://example.com/a',
    'http://127.0.0.1/a',
  ]) {
    await assert.rejects(resolveSafeRemoteUrl(url), undefined, url)
  }
})

test('安全远端地址：公网字面量返回固定解析结果', async () => {
  const safe = await resolveSafeRemoteUrl('https://1.1.1.1/a.mp3')
  assert.equal(safe.address, '1.1.1.1')
  assert.equal(safe.family, 4)
})

test('安全远端地址：hostname 判断覆盖 .local/.internal 与尾点', () => {
  assert.equal(isPrivateMediaHost('localhost.'), true)
  assert.equal(isPrivateMediaHost('printer.local'), true)
  assert.equal(isPrivateMediaHost('metadata.internal'), true)
  assert.equal(isPrivateMediaHost('audio.example.com'), false)
})
