/*
 * 桌面歌词窗类型门回归：desktop-lyrics.js 是独立的 DOM 脚本，
 * 不能因为改 tsconfig/脚本而悄悄掉出质量门（它曾长期没有任何类型检查）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const config = JSON.parse(readFileSync(path.join(root, 'tsconfig.checkjs-lyrics.json'), 'utf8'))
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))

test('checkjs-lyrics 覆盖桌面歌词脚本并开启 strict + DOM', () => {
  assert.equal(config.compilerOptions?.checkJs, true)
  assert.equal(config.compilerOptions?.strict, true)
  assert.equal(config.compilerOptions?.noImplicitAny, true)
  assert.deepEqual(config.compilerOptions?.lib, ['ES2022', 'DOM', 'DOM.Iterable'])
  assert.ok(config.include.includes('electron/desktop-lyrics*.js'))
  assert.ok(config.include.includes('electron/types/lyrics-window.d.ts'))
})

test('typecheck 脚本会执行 checkjs-lyrics 配置', () => {
  assert.match(pkg.scripts.typecheck, /tsconfig\.checkjs-lyrics\.json/)
  assert.match(pkg.scripts['typecheck:lyrics'], /tsconfig\.checkjs-lyrics\.json/)
})
