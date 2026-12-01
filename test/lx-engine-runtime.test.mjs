import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { buildEngineNodeOptions } = require('../electron/lx/engine-runtime.cjs')

test('引擎子进程只接收自身权限参数，不继承外部 NODE_OPTIONS', () => {
  const previous = process.env.NODE_OPTIONS
  process.env.NODE_OPTIONS = '--require C:\\temp\\evil.cjs --experimental-loader=evil'
  try {
    const options = buildEngineNodeOptions(['C:\\App\\resources\\app.asar'])
    assert.match(options, /^--permission /)
    assert.match(options, /--allow-fs-read="C:\\App\\resources\\app\.asar"/)
    assert.equal(options.includes('--require'), false)
    assert.equal(options.includes('evil'), false)
  } finally {
    if (previous === undefined) delete process.env.NODE_OPTIONS
    else process.env.NODE_OPTIONS = previous
  }
})
