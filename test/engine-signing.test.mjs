import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { verifyEngineSignature } = require('../electron/lx/engine-signing.cjs')
const { isAllowedEngineHost } = require('../electron/lx/host-allowlist.cjs')

const signature = 'UENrJ4W5P9dJF8EV+IfxLG5SpcVpE3OCTB6qC/+ipPz5LtWPKzJWM8lQPM1N9GTiMj/p5AQ5FjIQl7YrUm0PCA=='
const entry = { id: 'ccnet', version: '3.7.0', sha256: 'a'.repeat(64), signature }

test('Ed25519 引擎签名可验证，篡改版本/哈希/签名均拒绝', () => {
  assert.equal(verifyEngineSignature(entry), true)
  assert.equal(verifyEngineSignature({ ...entry, version: '3.7.1' }), false)
  assert.equal(verifyEngineSignature({ ...entry, sha256: 'b'.repeat(64) }), false)
  assert.equal(verifyEngineSignature({ ...entry, signature: '' }), false)
  assert.equal(verifyEngineSignature({ ...entry, signature: 'AAAA' }), false)
})

test('引擎域名白名单支持精确域名与子域通配，拒绝未知域', () => {
  const allowed = ['api.example.com', '*.qq.com', '*.kugou.com']
  assert.equal(isAllowedEngineHost('api.example.com', allowed), true)
  assert.equal(isAllowedEngineHost('y.qq.com', allowed), true)
  assert.equal(isAllowedEngineHost('qq.com', allowed), true)
  assert.equal(isAllowedEngineHost('evilqq.com', allowed), false)
  assert.equal(isAllowedEngineHost('kugou.com.evil.example', allowed), false)
  assert.equal(isAllowedEngineHost('unknown.example', allowed), false)
})
