import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { buildEngineEnv, buildEngineNodeOptions } = require('../electron/lx/engine-runtime.cjs')

test('引擎子进程环境变量只透传 OS 白名单，不泄露 token 等敏感项', () => {
  const env = buildEngineEnv(
    {
      PATH: '/usr/bin',
      HOME: '/home/u',
      SystemRoot: 'C:\\Windows',
      SECRET_TOKEN: 'hidden',
      GITHUB_TOKEN: 'ghp_x',
      HTTP_PROXY: 'http://user:pass@proxy',
      XINGXING_LX_DEBUG: '1',
      LANG: 'zh_CN.UTF-8',
      EMPTY: undefined,
    },
    '--permission',
  )
  assert.deepEqual(
    Object.keys(env).sort(),
    ['LANG', 'NODE_OPTIONS', 'PATH', 'SystemRoot', 'XINGXING_LX_DEBUG', 'HOME'].sort(),
  )
  assert.equal(env.NODE_OPTIONS, '--permission')
  assert.equal(env.SECRET_TOKEN, undefined)
  assert.equal(env.GITHUB_TOKEN, undefined)
  assert.equal(env.HTTP_PROXY, undefined)
  assert.equal(env.XINGXING_LX_DEBUG, '1')
  const withoutNodeOptions = buildEngineEnv({ PATH: '/bin' })
  assert.equal(withoutNodeOptions.NODE_OPTIONS, undefined)
  assert.equal(withoutNodeOptions.PATH, '/bin')
})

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
