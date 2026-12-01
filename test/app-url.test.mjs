import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import appUrl from '../electron/net/app-url.cjs'

const { createAppUrlGuard } = appUrl
const distIndex = path.resolve('dist/index.html')

test('createAppUrlGuard：开发态只放行 Vite 入口，不放行任意源码路径', () => {
  const isAppUrl = createAppUrlGuard({ isDev: true, distIndex })
  assert.equal(isAppUrl('http://localhost:5173/'), true)
  assert.equal(isAppUrl('http://localhost:5173/index.html'), true)
  assert.equal(isAppUrl('http://127.0.0.1:5173/'), true)
  for (const url of [
    'http://localhost:5174/',
    'https://localhost:5173/',
    'http://localhost:5173/src/main.jsx',
    'http://localhost:5173.evil.example/',
    'file:///C:/dist/index.html',
    'not a url',
  ]) {
    assert.equal(isAppUrl(url), false, url)
  }
})

test('createAppUrlGuard：生产态只放行精确的 dist/index.html', () => {
  const isAppUrl = createAppUrlGuard({ isDev: false, distIndex })
  assert.equal(isAppUrl(pathToFileURL(distIndex).href), true)
  assert.equal(isAppUrl(pathToFileURL(path.resolve('dist/other.html')).href), false)
  assert.equal(isAppUrl('http://localhost:5173/'), false)
  assert.equal(isAppUrl('file:///etc/passwd'), false)
})

test('createAppUrlGuard：生产态 app:// 只放行 bundle 入口', () => {
  const appUrl = 'app://bundle/index.html'
  const isAppUrl = createAppUrlGuard({ isDev: false, distIndex: appUrl, appUrl })
  assert.equal(isAppUrl('app://bundle/index.html'), true)
  assert.equal(isAppUrl('app://bundle/'), true)
  for (const url of [
    'app://bundle/assets/index.js',
    'app://evil/index.html',
    'app://bundle/index.html?x=1',
    'http://localhost:5173/',
    'file:///C:/dist/index.html',
  ]) {
    assert.equal(isAppUrl(url), false, url)
  }
})
