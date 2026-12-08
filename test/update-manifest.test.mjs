/*
 * 版本清单（Gitee latest.json）的解析与比较。
 * 这条链路决定“启动时有没有更新提醒”，格式松动会让错误版本号直接弹窗，
 * 所以把版本比较、地址白名单、字段收敛都单独钉住。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

// 生产实现依赖 electron.net.fetch；单测里注入 fetchImpl，这里只需要让模块能加载。
const origLoad = Module._load
Module._load = function patched(request, ...rest) {
  if (request === 'electron') return { net: { fetch: () => Promise.reject(new Error('no net in test')) } }
  return origLoad.call(this, request, ...rest)
}

const manifest = require('../electron/update-manifest.cjs')

/** @param {unknown} body */
function okResponse(body) {
  return { ok: true, status: 200, json: async () => body }
}

test('compareVersion：按数字段比较，1.0.10 大于 1.0.9', () => {
  assert.equal(manifest.compareVersion('1.0.4', '1.0.4'), 0)
  assert.equal(manifest.compareVersion('1.0.5', '1.0.4'), 1)
  assert.equal(manifest.compareVersion('1.0.4', '1.0.5'), -1)
  assert.equal(manifest.compareVersion('1.0.10', '1.0.9'), 1)
  assert.equal(manifest.compareVersion('1.1', '1.0.9'), 1)
})

test('validateManifestUrl：只放行公网 HTTPS 443、无凭据', () => {
  assert.equal(manifest.validateManifestUrl('http://gitee.com/a/b/raw/main/latest.json'), null)
  assert.equal(manifest.validateManifestUrl('https://user:pass@gitee.com/a'), null)
  assert.equal(manifest.validateManifestUrl('https://127.0.0.1/a'), null)
  assert.equal(manifest.validateManifestUrl('https://gitee.com:8443/a'), null)
  assert.equal(manifest.validateManifestUrl('not a url'), null)
  assert.equal(manifest.validateManifestUrl(manifest.DEFAULT_MANIFEST_URL), manifest.DEFAULT_MANIFEST_URL)
})

test('parseManifest：只认纯数字版本号，notes 去空白并截断', () => {
  assert.deepEqual(manifest.parseManifest({ version: ' 1.2.3 ', notes: ' 修复 A \n' }), {
    version: '1.2.3',
    notes: '修复 A',
  })
  assert.deepEqual(manifest.parseManifest({ version: '1.2' }), { version: '1.2', notes: '' })
  assert.throws(() => manifest.parseManifest({ version: 'v1.2.3' }), /version/)
  assert.throws(() => manifest.parseManifest({ version: '1.2.3-beta' }), /version/)
  assert.throws(() => manifest.parseManifest({}), /version/)
  const long = manifest.parseManifest({ version: '1.0.0', notes: 'x'.repeat(500) })
  assert.equal(long.notes.length, 400)
})

test('fetchManifest：读到合法 JSON 时返回版本与说明', async () => {
  const calls = []
  /** @type {any} */
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    return okResponse({ version: '1.0.5', notes: '新增夸克网盘入口' })
  }
  const r = await manifest.fetchManifest({ fetchImpl })
  assert.deepEqual(r, { version: '1.0.5', notes: '新增夸克网盘入口' })
  assert.equal(calls[0].url, manifest.DEFAULT_MANIFEST_URL)
  assert.equal(calls[0].init.cache, 'no-store')
  assert.equal(calls[0].init.headers.accept, 'application/json')
})

test('fetchManifest：HTTP 失败与非 JSON 都抛错，交给调用方静默处理', async () => {
  await assert.rejects(
    manifest.fetchManifest({ fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }) }),
    /HTTP 404/,
  )
  await assert.rejects(
    manifest.fetchManifest({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token')
        },
      }),
    }),
    /Unexpected token/,
  )
})

test('checkManifestUpdate：新版才有 hasUpdate，同版/旧版都算最新', async () => {
  const newer = await manifest.checkManifestUpdate('1.0.4', {
    fetchImpl: async () => okResponse({ version: '1.0.5' }),
  })
  assert.equal(newer.ok, true)
  assert.equal(newer.hasUpdate, true)
  assert.equal(newer.current, '1.0.4')

  const same = await manifest.checkManifestUpdate('1.0.5', {
    fetchImpl: async () => okResponse({ version: '1.0.5' }),
  })
  assert.equal(same.hasUpdate, false)

  const older = await manifest.checkManifestUpdate('1.0.6', {
    fetchImpl: async () => okResponse({ version: '1.0.5' }),
  })
  assert.equal(older.hasUpdate, false)
})
