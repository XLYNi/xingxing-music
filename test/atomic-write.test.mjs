import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import atomic from '../electron/lib/atomic-write.cjs'

const { writeFileAtomic, writeFileAtomicAsync } = atomic

test('writeFileAtomicAsync：异步原子写完成后内容正确且不残留 .tmp', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xx-atomic-'))
  const file = path.join(dir, 'state.json')
  try {
    assert.equal(await writeFileAtomicAsync(file, '{"ok":1}'), true)
    assert.equal(fs.readFileSync(file, 'utf8'), '{"ok":1}')
    const leftovers = fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'))
    assert.deepEqual(leftovers, [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('writeFileAtomic：同步原子写完成后内容正确且不残留 .tmp', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xx-atomic-sync-'))
  const file = path.join(dir, 'state.json')
  try {
    assert.equal(writeFileAtomic(file, '{"ok":2}'), true)
    assert.equal(fs.readFileSync(file, 'utf8'), '{"ok":2}')
    const leftovers = fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'))
    assert.deepEqual(leftovers, [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('writeFileAtomicAsync：canCommit=false 时不覆盖旧文件并清掉临时文件', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xx-atomic-skip-'))
  const file = path.join(dir, 'state.json')
  try {
    assert.equal(writeFileAtomic(file, 'old'), true)
    assert.equal(await writeFileAtomicAsync(file, 'new', { canCommit: () => false }), true)
    assert.equal(fs.readFileSync(file, 'utf8'), 'old')
    assert.deepEqual(
      fs.readdirSync(dir).filter((n) => n.endsWith('.tmp')),
      [],
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
