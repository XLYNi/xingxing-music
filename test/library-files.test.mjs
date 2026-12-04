/*
 * 本地文件通道的主进程契约：定位、选歌词、选音频、扫文件夹。
 * 这层直接面向文件系统与系统对话框，只靠手点是测不到的；
 * 这里用假的 electron / 临时目录把边界（越权、越界路径、超大文件、取消）钉死。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Module from 'node:module'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
// Windows 的 TEMP 常带 8.3 短名（ARBITR~1），异步 realpath 会把短名展开成长名，
// 让「是否在下载目录内」的判定在测试里假失败；建目录时就先把长名固定下来。
const dataDir = await fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), 'xx-libfiles-')))
process.env.XINGXING_DATA_DIR = dataDir

/** 假 electron：只实现这层用到的 dialog / shell。 */
const calls = { open: [], reveal: [], sent: [] }
/** @type {{ canceled: boolean, filePaths: string[] } | (() => any)} */
let nextDialog = { canceled: true, filePaths: [] }
const electronStub = {
  dialog: {
    showOpenDialog: async (...args) => {
      calls.open.push(args)
      return typeof nextDialog === 'function' ? nextDialog() : nextDialog
    },
  },
  shell: {
    showItemInFolder: (p) => calls.reveal.push(p),
  },
}

const origLoad = Module._load
Module._load = function patched(request, ...rest) {
  if (request === 'electron') return electronStub
  return origLoad.call(this, request, ...rest)
}

const { register } = require('../electron/store/library-files.cjs')

/** @type {Map<string, Function>} */
const handlers = new Map()
const ipcMain = { handle: (channel, fn) => handlers.set(channel, fn) }
const win = {
  webContents: { send: (channel, payload) => calls.sent.push({ channel, payload }) },
  isDestroyed: () => false,
}
register(ipcMain, {
  getMainWindow: () => win,
  isMainContentSender: (e) => e?.trusted === true,
  getDownloadDir: () => path.join(dataDir, 'downloads'),
})

const trusted = { trusted: true }
const untrusted = { trusted: false }

/** 建一个临时目录，按需写入文件。 */
async function makeDir(prefix = 'case') {
  return fs.promises.realpath(await fs.promises.mkdtemp(path.join(os.tmpdir(), `xx-${prefix}-`)))
}

test('全部通道都在 register 时登记', () => {
  for (const ch of ['reveal-in-folder', 'open-lyric-file', 'open-audio-files', 'open-audio-folder']) {
    assert.equal(typeof handlers.get(ch), 'function', ch)
  }
})

test('reveal：非授权发送者、相对路径、目录外文件一律拒绝', async () => {
  const reveal = handlers.get('reveal-in-folder')
  assert.deepEqual(await reveal(untrusted, { filePath: 'C:\\a.mp3' }), { ok: false })
  assert.deepEqual(await reveal(trusted, { filePath: 'relative.mp3' }), { ok: false })
  assert.deepEqual(await reveal(trusted, {}), { ok: false })

  const downloads = path.join(dataDir, 'downloads')
  fs.mkdirSync(downloads, { recursive: true })
  const outside = path.join(dataDir, 'outside.mp3')
  fs.writeFileSync(outside, 'x')
  assert.deepEqual(await reveal(trusted, { filePath: outside }), { ok: false })

  // 目录内的目录也不行：只认普通文件
  const sub = path.join(downloads, 'sub')
  fs.mkdirSync(sub, { recursive: true })
  assert.deepEqual(await reveal(trusted, { filePath: sub }), { ok: false })
})

test('reveal：下载目录内的普通文件才会交给系统', async () => {
  const downloads = path.join(dataDir, 'downloads')
  fs.mkdirSync(downloads, { recursive: true })
  const file = path.join(downloads, 'song.mp3')
  fs.writeFileSync(file, 'x')
  assert.deepEqual(await handlers.get('reveal-in-folder')(trusted, { filePath: file }), { ok: true })
  assert.equal(calls.reveal.length, 1)
  assert.equal(calls.reveal[0], fs.realpathSync(file))
})

test('歌词：取消、超大、正常读取三种结果', async () => {
  const open = handlers.get('open-lyric-file')
  assert.deepEqual(await open(untrusted), { ok: false, msg: '拒绝未授权的文件选择' })

  nextDialog = { canceled: true, filePaths: [] }
  assert.deepEqual(await open(trusted), { ok: false, canceled: true })

  const dir = await makeDir('lyric')
  const big = path.join(dir, 'big.lrc')
  fs.writeFileSync(big, Buffer.alloc(3 * 1024 * 1024))
  nextDialog = { canceled: false, filePaths: [big] }
  const tooBig = await open(trusted)
  assert.equal(tooBig.ok, false)
  assert.match(tooBig.msg, /过大/)

  // 带 BOM 的 UTF-8 要去掉 BOM
  const ok = path.join(dir, 'ok.lrc')
  fs.writeFileSync(ok, '\ufeff[00:01]hi', 'utf8')
  nextDialog = { canceled: false, filePaths: [ok] }
  const res = await open(trusted)
  assert.equal(res.ok, true)
  assert.equal(res.name, 'ok.lrc')
  assert.equal(res.content, '[00:01]hi')
  assert.equal(res.content.charCodeAt(0) === 0xfeff, false)

  // 目录冒充歌词文件
  nextDialog = { canceled: false, filePaths: [dir] }
  assert.equal((await open(trusted)).ok, false)
})

test('选音频：取消返回空，正常返回候选并推扫描进度', async () => {
  const open = handlers.get('open-audio-files')
  assert.deepEqual(await open(untrusted), [])
  nextDialog = { canceled: true, filePaths: [] }
  assert.deepEqual(await open(trusted), [])

  const dir = await makeDir('audio')
  const a = path.join(dir, 'a.mp3')
  const b = path.join(dir, 'b.flac')
  fs.writeFileSync(a, 'x')
  fs.writeFileSync(b, 'x')
  calls.sent.length = 0
  nextDialog = { canceled: false, filePaths: [a, b] }
  const files = await open(trusted)
  assert.equal(files.length, 2)
  assert.deepEqual(files.map((f) => f.name).sort(), ['a.mp3', 'b.flac'])
  // 至少有一条 done 的进度，且带总数
  const done = calls.sent.find((s) => s.channel === 'audio-scan-progress' && s.payload.done)
  assert.ok(done)
})

test('扫文件夹：递归收音频、跳过非音频、进度节流后仍有 done', async () => {
  const open = handlers.get('open-audio-folder')
  assert.deepEqual(await open(untrusted), [])

  const root = await makeDir('folder')
  fs.mkdirSync(path.join(root, 'sub'), { recursive: true })
  fs.writeFileSync(path.join(root, 'one.mp3'), 'x')
  fs.writeFileSync(path.join(root, 'two.ogg'), 'x')
  fs.writeFileSync(path.join(root, 'notes.txt'), 'x')
  fs.writeFileSync(path.join(root, 'sub', 'three.m4a'), 'x')

  nextDialog = { canceled: false, filePaths: [root] }
  calls.sent.length = 0
  const res = await open(trusted)
  assert.equal(res.truncated, false)
  assert.deepEqual(res.files.map((f) => f.name).sort(), ['one.mp3', 'three.m4a', 'two.ogg'])
  assert.ok(calls.sent.some((s) => s.channel === 'audio-scan-progress' && s.payload.done))
})

test('扫文件夹：空目录返回空且不算截断', async () => {
  const root = await makeDir('empty')
  nextDialog = { canceled: false, filePaths: [root] }
  const res = await handlers.get('open-audio-folder')(trusted)
  assert.deepEqual(res.files, [])
  assert.equal(res.truncated, false)
})

test('扫文件夹：超过深度上限记为 depth 截断', async () => {
  let root = await makeDir('deep')
  const top = root
  for (let i = 0; i < 14; i++) root = path.join(root, `d${i}`)
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, 'deep.mp3'), 'x')
  nextDialog = { canceled: false, filePaths: [top] }
  const res = await handlers.get('open-audio-folder')(trusted)
  assert.equal(res.truncated, true)
  assert.equal(res.reason, 'depth')
})

test('扫文件夹：取消返回空', async () => {
  nextDialog = { canceled: true, filePaths: [] }
  assert.deepEqual(await handlers.get('open-audio-folder')(trusted), [])
})

test('窗口已销毁时进度不再发送，但不影响扫描结果', async () => {
  const deadWin = {
    webContents: { send: () => assert.fail('不该向已销毁窗口发送') },
    isDestroyed: () => true,
  }
  const localHandlers = new Map()
  register(
    { handle: (ch, fn) => localHandlers.set(ch, fn) },
    { getMainWindow: () => deadWin, isMainContentSender: (e) => e?.trusted === true },
  )
  const dir = await makeDir('dead')
  fs.writeFileSync(path.join(dir, 'a.mp3'), 'x')
  nextDialog = { canceled: false, filePaths: [dir] }
  const res = await localHandlers.get('open-audio-folder')(trusted)
  assert.equal(res.files.length, 1)
})
