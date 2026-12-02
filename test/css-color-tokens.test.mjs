/*
 * 语义色 token 回归：所有组件颜色都必须收敛到 tokens.css，
 * 防止后续又写回裸值，导致深色/亮色主题下的状态色再次分叉。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tokensPath = path.join(root, 'src', 'design', 'tokens.css')
const tokens = readFileSync(tokensPath, 'utf8')

const REQUIRED_TOKENS = {
  '--success': '#5cc07a',
  '--switch-on': '#34c759',
  '--like': '#d4475c',
  '--like-strong': '#ff8794',
  '--brand-orange': '#e0745a',
  '--brand-qq': '#31c27c',
  '--brand-lx': '#4a8f7a',
  '--brand-qishui': '#2f7ec4',
  '--brand-netease': '#d4384c',
  '--danger': '#b3402e',
  '--danger-hover': '#9c3325',
  '--danger-error-dot': '#c4553f',
  '--bar-ink': '#2f2a3d',
  '--icon-muted': '#8a8a98',
  '--placeholder': '#9a9aa8',
}

const RETIRED_HEX = Object.values(REQUIRED_TOKENS).concat(['#e8917f', '#f2a795', '#b7b6c6', '#0a84ff'])

function walkCss(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkCss(full, out)
    else if (entry.name.endsWith('.css')) out.push(full)
  }
  return out
}

test('语义色 token 值保持不变', () => {
  for (const [name, value] of Object.entries(REQUIRED_TOKENS)) {
    assert.match(tokens, new RegExp(`${name}:\\s*${value};`), `${name} 应保持 ${value}`)
  }
})

test('组件 CSS 不再写回已收敛的裸色值', () => {
  for (const file of walkCss(path.join(root, 'src'))) {
    if (file === tokensPath) continue
    const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    for (const hex of RETIRED_HEX) {
      assert.equal(css.toLowerCase().includes(hex), false, `${path.relative(root, file)} 仍含 ${hex}`)
    }
  }
})

test('组件 CSS 不再出现任何裸十六进制颜色', () => {
  for (const file of walkCss(path.join(root, 'src'))) {
    if (file === tokensPath) continue
    const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const hexes = [...new Set(css.match(/#[0-9a-fA-F]{3,8}\b/g) || [])]
    assert.equal(hexes.length, 0, `${path.relative(root, file)} 仍有裸 hex: ${hexes.join(', ')}`)
  }
})
