import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { checkNodeVersion } = require('../scripts/check-node-version.cjs')

test('Node 24.x 通过版本护栏', () => {
  assert.equal(checkNodeVersion('24.22.1').ok, true)
  assert.equal(checkNodeVersion('24.0.0').ok, true)
})

test('Node 22 与 25 被版本护栏拒绝', () => {
  const old = checkNodeVersion('22.23.2')
  assert.equal(old.ok, false)
  assert.match(old.message, /需要 Node 24\.x/)

  const next = checkNodeVersion('25.0.0')
  assert.equal(next.ok, false)
  assert.match(next.message, /需要 Node 24\.x/)
})

test('无法识别的版本被拒绝', () => {
  assert.equal(checkNodeVersion('').ok, false)
  assert.equal(checkNodeVersion('not-a-version').ok, false)
})
