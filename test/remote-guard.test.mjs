import test from 'node:test'
import assert from 'node:assert/strict'
import remoteGuard from '../electron/net/remote-guard.cjs'

const { isPrivateHost, isPrivateAddress, safeLookup } = remoteGuard

test('isPrivateHost：拒绝内网、回环、IPv6 与 IP 字面写法', () => {
  for (const host of [
    'localhost',
    'foo.localhost',
    'printer.local',
    'db.internal',
    '',
    '127.0.0.1',
    '127.1',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '100.64.0.1',
    '198.18.0.1',
    '8.8.8.8',
    '2130706433',
    '0x7f000001',
    '::1',
    '::ffff:127.0.0.1',
    '[::1]',
  ]) {
    assert.equal(isPrivateHost(host), true, host)
  }
  assert.equal(isPrivateHost('music.example.com'), false)
  assert.equal(isPrivateHost('a.b.c.d'), false)
})

test('isPrivateAddress：IPv4 私网/保留段与 IPv6 一律拒绝，公网 IPv4 放行', () => {
  for (const addr of [
    '10.0.0.1',
    '127.0.0.1',
    '169.254.1.1',
    '172.16.0.1',
    '192.168.0.1',
    '100.64.0.1',
    '198.19.0.1',
    '224.0.0.1',
    '::1',
    'not-an-ip',
    '300.1.1.1',
  ]) {
    assert.equal(isPrivateAddress(addr), true, addr)
  }
  assert.equal(isPrivateAddress('1.1.1.1'), false)
  assert.equal(isPrivateAddress('8.8.4.4'), false)
})

test('safeLookup：all:true 返回地址数组，单地址模式返回 address/family', async () => {
  const all = await new Promise((resolve, reject) => {
    safeLookup('8.8.8.8', { all: true, family: 0 }, (err, addresses) => {
      if (err) reject(err)
      else resolve(addresses)
    })
  })
  assert.ok(Array.isArray(all))
  assert.ok(all.length > 0)
  assert.equal(all[0].family, 4)

  const single = await new Promise((resolve, reject) => {
    safeLookup('8.8.8.8', { family: 4 }, (err, address, family) => {
      if (err) reject(err)
      else resolve({ address, family })
    })
  })
  assert.equal(single.address, '8.8.8.8')
  assert.equal(single.family, 4)
})
