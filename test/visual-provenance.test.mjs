import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  approvalProblems,
  computeSourceHash,
  screenshotProblems,
  verifyBaselineProvenance,
} from '../tools/probe/visualProvenance.mjs'

function tempRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'xingxing-visual-prov-'))
}

test('来源哈希随视觉源码内容变化，删除文件也会变化', () => {
  const root = tempRoot()
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  const file = path.join(root, 'src', 'app.css')
  fs.writeFileSync(file, 'body{color:red}')
  const before = computeSourceHash(root)
  fs.writeFileSync(file, 'body{color:blue}')
  const after = computeSourceHash(root)
  assert.notEqual(before, after)
  fs.rmSync(file)
  assert.notEqual(after, computeSourceHash(root))
  fs.rmSync(root, { recursive: true, force: true })
})

test('桌面歌词 HTML/JS 也纳入视觉来源哈希', () => {
  const root = tempRoot()
  fs.mkdirSync(path.join(root, 'electron'))
  const html = path.join(root, 'electron', 'desktop-lyrics.html')
  const js = path.join(root, 'electron', 'desktop-lyrics.js')
  fs.writeFileSync(html, '<html data-theme="dark"></html>')
  fs.writeFileSync(js, 'document.documentElement.dataset.theme = "dark"\n')
  const before = computeSourceHash(root)
  fs.writeFileSync(html, '<html data-theme="light"></html>')
  assert.notEqual(before, computeSourceHash(root))
  const afterHtml = computeSourceHash(root)
  fs.writeFileSync(js, 'document.documentElement.dataset.theme = "light"\n')
  assert.notEqual(afterHtml, computeSourceHash(root))
  fs.rmSync(root, { recursive: true, force: true })
})

test('脏工作区默认拒绝审批，显式 allowDirty 才放行', () => {
  assert.match(approvalProblems({ dirty: true }, {}).join('\n'), /未提交改动/)
  assert.deepEqual(approvalProblems({ dirty: true }, { allowDirty: true }), [])
  assert.match(approvalProblems(null).join('\n'), /缺少 provenance/)
})

test('基线源码哈希不一致时判定过期', () => {
  const root = tempRoot()
  fs.mkdirSync(path.join(root, 'src'), { recursive: true })
  fs.writeFileSync(path.join(root, 'src', 'app.js'), 'export const a = 1\n')
  const baseline = { provenance: { sourceHash: computeSourceHash(root) } }
  assert.deepEqual(verifyBaselineProvenance(baseline, root), [])
  fs.writeFileSync(path.join(root, 'src', 'app.js'), 'export const a = 2\n')
  assert.match(verifyBaselineProvenance(baseline, root).join('\n'), /源码哈希过期/)
  assert.match(verifyBaselineProvenance({}, root).join('\n'), /缺少 provenance/)
  fs.rmSync(root, { recursive: true, force: true })
})

test('审批时截图哈希必须与 PNG 文件一致', () => {
  const dir = tempRoot()
  const png = Buffer.from('fake-png')
  fs.writeFileSync(path.join(dir, 's1.png'), png)
  const hash = crypto.createHash('sha256').update(png).digest('hex').slice(0, 16)
  assert.deepEqual(screenshotProblems(dir, [{ name: 's1', hash }]), [])
  assert.match(screenshotProblems(dir, [{ name: 's1', hash: 'deadbeef' }]).join('\n'), /不一致/)
  assert.match(screenshotProblems(dir, [{ name: 'missing', hash }]).join('\n'), /不存在/)
  fs.rmSync(dir, { recursive: true, force: true })
})
