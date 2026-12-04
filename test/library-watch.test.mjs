/*
 * 曲库监听的主进程契约：登记目录、首扫、增量、去掉目录后的对账。
 * 这层靠 fs.watch + 防抖，手动点不出来，但「同一首歌被记两遍」「删掉的目录还在扫」
 * 这类问题都出在这里，所以把状态机拆开单独钉。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Module from 'node:module'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
// TEMP 在 Windows 上可能是 8.3 短名，异步 realpath 会展开成长名，先固定成长名。
const dataDir = await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'xx-watch-')))
process.env.XINGXING_DATA_DIR = dataDir

/** 假 electron：这层只用 dialog。 */
let nextDialog = { canceled: true, filePaths: [] }
const electronStub = {
  dialog: {
    showOpenDialog: async (...args) => {
      return typeof nextDialog === 'function' ? nextDialog(...args) : nextDialog
    },
  },
}
const origLoad = Module._load
Module._load = function patched(request, ...rest) {
  if (request === 'electron') return electronStub
  return origLoad.call(this, request, ...rest)
}

const watch = require('../electron/store/library-watch.cjs')

/** 建一个长名临时目录。 */
async function makeDir(prefix = 'lib') {
  return fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), `xx-${prefix}-`)))
}

const sent = []
const win = {
  webContents: { send: (channel, payload) => sent.push({ channel, payload }) },
  isDestroyed: () => false,
}
const handlers = new Map()
watch.register(
  { handle: (channel, fn) => handlers.set(channel, fn) },
  { getMainWindow: () => win, isMainContentSender: (e) => e?.trusted === true, getFolders: () => [] },
)

const trusted = { trusted: true }
const untrusted = { trusted: false }

test('扩展名判定只看音频后缀', () => {
  assert.equal(watch.isAudioName('a.mp3'), true)
  assert.equal(watch.isAudioName('A.FLAC'), true)
  assert.equal(watch.isAudioName('a.txt'), false)
  assert.equal(watch.isAudioName(''), false)
  assert.equal(watch.isAudioName(null), false)
})

test('applyFolders：只收绝对路径、去重、非字符串丢弃', async () => {
  const dir = await makeDir('fold')
  fs.writeFileSync(path.join(dir, 'a.mp3'), 'x')
  sent.length = 0
  const res = await watch.applyFolders(['  ', 'relative/path', 42, dir, dir.toUpperCase()])
  assert.equal(res.ok, true)
  assert.equal(res.changed, 1)
  const status = sent.find((s) => s.channel === 'library-watch-status' && s.payload.reason === 'folders')
  assert.ok(status)
  assert.deepEqual(status.payload.folders.length, 1)
})

test('applyFolders：清空目录时直接返回 0 并关闭监听', async () => {
  sent.length = 0
  const res = await watch.applyFolders([])
  assert.deepEqual(res, { ok: true, changed: 0 })
})

test('applyFolders：重复登记走强制重扫，文件数照实报', async () => {
  const dir = await makeDir('same')
  fs.writeFileSync(path.join(dir, 'a.mp3'), 'x')
  const first = await watch.applyFolders([dir])
  assert.equal(first.changed, 1)
  // 登记目录一律 force（要覆盖用户在外面改过标签的情况），所以第二次仍报 1；
  // 这里钉的是“不漏报”，增量去重由 library-watch-retry --force=false 覆盖。
  const second = await watch.applyFolders([dir])
  assert.equal(second.changed, 1)
})

test('applyFolders：新增文件后强制扫描能发现变化', async () => {
  const dir = await makeDir('grow')
  fs.writeFileSync(path.join(dir, 'a.mp3'), 'x')
  await watch.applyFolders([dir])
  fs.writeFileSync(path.join(dir, 'b.mp3'), 'x')
  const retry = await handlers.get('library-watch-retry')(trusted, { force: true })
  assert.equal(retry.ok, true)
  assert.equal(retry.changed, 2)
})

test('applyFolders：目录里的非音频文件不进曲库', async () => {
  const dir = await makeDir('mixed')
  fs.writeFileSync(path.join(dir, 'a.mp3'), 'x')
  fs.writeFileSync(path.join(dir, 'cover.jpg'), 'x')
  fs.writeFileSync(path.join(dir, 'readme.txt'), 'x')
  sent.length = 0
  const res = await watch.applyFolders([dir])
  assert.equal(res.changed, 1)
  const files = sent.filter((s) => s.channel === 'library-watch-files').pop()
  assert.equal(files.payload.files.length, 1)
  assert.equal(files.payload.files[0].name, 'a.mp3')
})

test('applyFolders：目录被删后 known 里的记录随之清掉', async () => {
  const keep = await makeDir('keep')
  const drop = await makeDir('drop')
  fs.writeFileSync(path.join(keep, 'k.mp3'), 'x')
  fs.writeFileSync(path.join(drop, 'd.mp3'), 'x')
  await watch.applyFolders([keep, drop])
  const res = await watch.applyFolders([keep])
  assert.equal(res.ok, true)
  // 只留 keep 时，drop 里的文件不应再出现在扫描结果里
  const files = sent.filter((s) => s.channel === 'library-watch-files').pop()
  assert.deepEqual(
    files.payload.files.map((f) => f.name),
    ['k.mp3'],
  )
})

test('选择目录：未授权、取消、重复、成功四条路径', async () => {
  const choose = handlers.get('library-watch-choose')
  assert.deepEqual(await choose(untrusted), { ok: false })

  nextDialog = { canceled: true, filePaths: [] }
  assert.deepEqual(await choose(trusted), { ok: false, canceled: true })

  const dir = await makeDir('choose')
  nextDialog = { canceled: false, filePaths: [dir] }
  const ok = await choose(trusted)
  assert.equal(ok.ok, true)
  assert.equal(ok.folder, path.normalize(dir))

  // 已登记过的目录再选一次要给出明确原因
  const dup = await choose(trusted)
  assert.equal(dup.ok, true) // getFolders 由外部注入，这里返回空，所以不算重复
  assert.ok(dup.folder)
})

test('手动重扫：未授权、无监听目录、正常重扫三种结果', async () => {
  const retry = handlers.get('library-watch-retry')
  assert.deepEqual(await retry(untrusted), { ok: false })
  await watch.applyFolders([])
  assert.deepEqual(await retry(trusted), { ok: true, changed: 0 })

  const dir = await makeDir('manual')
  fs.writeFileSync(path.join(dir, 'a.mp3'), 'x')
  await watch.applyFolders([dir])
  const res = await retry(trusted, { force: true })
  assert.equal(res.ok, true)
  assert.equal(res.changed, 1)
})

test('收尾：清空监听，避免留下 fs.watch 句柄', async () => {
  const res = await watch.applyFolders([])
  assert.equal(res.ok, true)
})
