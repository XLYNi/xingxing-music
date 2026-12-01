import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xx-download-retry-'))
process.env.XINGXING_DATA_DIR = dataDir

const qqmusic = require('../electron/qqmusic.cjs')
const qishuiSource = require('../electron/qishui-source.cjs')
const downloader = require('../electron/net/downloader.cjs')
const originalGetPlayUrl = qqmusic.getPlayUrl
const originalQishuiPlayUrl = qishuiSource.getPlayUrl
const originalDownloadTo = downloader.downloadTo
const downloadsPath = require.resolve('../electron/store/downloads.cjs')
delete require.cache[downloadsPath]

let resolveCalls = 0
let downloadCalls = 0
let failFirstDownload = true
let playUrlImpl = async () => {
  resolveCalls += 1
  return { ok: true, url: `https://cdn.example/${resolveCalls}.m4a` }
}
qqmusic.getPlayUrl = (...args) => playUrlImpl(...args)

// downloads.cjs 在 require 时解构 downloadTo，所以必须先打桩再加载。
downloader.downloadTo = async (_url, dest) => {
  downloadCalls += 1
  if (failFirstDownload && downloadCalls === 1) throw new Error('HTTP 403')
  await fsp.writeFile(dest, Buffer.from('audio'))
  return {
    finalUrl: 'https://cdn.example/final.m4a',
    contentType: 'audio/mp4',
    received: 5,
  }
}

const downloads = require(downloadsPath)

test('下载失败会重新取流并换档位重试，成功后清理 .part', async () => {
  resolveCalls = 0
  downloadCalls = 0
  failFirstDownload = true
  playUrlImpl = async (_mid, quality) => {
    resolveCalls += 1
    return { ok: true, url: `https://cdn.example/${quality}-${resolveCalls}.m4a` }
  }
  const progress = []
  const out = await downloads.downloadTrackHandler(
    { source: 'qq', mid: '0039MnYb0qxYhV', title: '测试曲', artist: '测试歌手' },
    'lossless',
    (p) => progress.push(p),
  )
  assert.equal(out.ok, true)
  assert.equal(out.preview, false)
  assert.equal(resolveCalls, 2)
  assert.equal(downloadCalls, 2)
  assert.match(out.path, /\.m4a$/)
  assert.equal(fs.existsSync(out.path), true)
  assert.ok(progress.some((p) => p.state === 'active' && p.received === 0))
  const parts = (await fsp.readdir(path.join(dataDir, 'downloads'))).filter((n) => n.endsWith('.part'))
  assert.deepEqual(parts, [])
})

test('业务性无源错误只取流一次，不空转重试', async () => {
  resolveCalls = 0
  downloadCalls = 0
  playUrlImpl = async () => {
    resolveCalls += 1
    return { ok: false, msg: '该歌曲暂无可播放音源' }
  }
  await assert.rejects(
    downloads.downloadTrackHandler({ source: 'qq', mid: 'x', title: '无源曲', artist: '测试' }, 'high', null),
    /暂无可播放音源/,
  )
  assert.equal(resolveCalls, 1)
  assert.equal(downloadCalls, 0)
})

test('重试策略：汽水 7 次，其它在线源 5 次；业务错误不重试', () => {
  assert.equal(downloads.downloadAttemptsFor('qishui'), 7)
  assert.equal(downloads.downloadAttemptsFor('qq'), 5)
  assert.equal(downloads.downloadAttemptsFor('lx'), 5)
  assert.equal(downloads.qualityForDownloadAttempt('qq', 'lossless', 1), 'high')
  assert.equal(downloads.qualityForDownloadAttempt('qq', 'lossless', 2), 'standard')
  assert.equal(downloads.qualityForDownloadAttempt('netease', 'higher', 1), 'standard')
  assert.equal(downloads.qualityForDownloadAttempt('qishui', 'standard', 6), 'standard')
  assert.equal(downloads.qualityForDownloadAttempt('qishui', 'high', 0), 'high')
  assert.equal(downloads.qualityForDownloadAttempt('qishui', 'high', 1), 'standard')
  assert.equal(downloads.isRetryableDownloadError(new Error('HTTP 503')), true)
  assert.equal(downloads.isRetryableDownloadError(new Error('暂无可播放音源')), false)
  assert.equal(downloads.isRetryableDownloadError(new Error('无版权')), false)
  assert.equal(
    downloads.isRetryableDownloadError(
      new Error('落雪聚合只接受完整音频：检测到约 30 秒的试听片段（曲目约 240 秒），已跳过'),
    ),
    false,
  )
  assert.equal(downloads.isRetryableDownloadError(new Error('ENOSPC: no space left')), false)
})

test('汽水试听文件下载成功但保留 preview 标记', async () => {
  resolveCalls = 0
  downloadCalls = 0
  failFirstDownload = false
  qishuiSource.getPlayUrl = async () => {
    resolveCalls += 1
    return { ok: true, url: 'https://cdn.example/qishui-preview.m4a', preview: true }
  }
  const out = await downloads.downloadTrackHandler(
    { source: 'qishui', mid: '7709795560991442953', title: '试听曲', artist: '测试' },
    'standard',
    null,
  )
  assert.equal(out.ok, true)
  assert.equal(out.preview, true)
  assert.equal(resolveCalls, 1)
  assert.equal(downloadCalls, 1)
})

test.after(() => {
  qqmusic.getPlayUrl = originalGetPlayUrl
  qishuiSource.getPlayUrl = originalQishuiPlayUrl
  downloader.downloadTo = originalDownloadTo
  fs.rmSync(dataDir, { recursive: true, force: true })
})
