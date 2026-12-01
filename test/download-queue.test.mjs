import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
process.env.XINGXING_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'xx-download-queue-'))
const downloads = require('../electron/store/downloads.cjs')
const {
  MAX_CONCURRENT_DOWNLOADS,
  createDownloadJob,
  acquireDownloadSlot,
  releaseDownloadSlot,
  cancelDownloadJob,
  downloadJobs,
} = downloads
const { isCancelledError } = require('../electron/net/downloader.cjs')

test('下载队列：最多 3 路并发，排队任务可取消且不占槽位', async () => {
  const jobs = []
  for (let i = 0; i < MAX_CONCURRENT_DOWNLOADS; i++) {
    const job = createDownloadJob('slot-' + i)
    jobs.push(job)
    await acquireDownloadSlot(job)
    assert.equal(job.slotAcquired, true)
  }

  const queued = createDownloadJob('slot-queued')
  const queuedPromise = acquireDownloadSlot(queued)
  assert.equal(queued.slotAcquired, false)

  assert.equal(cancelDownloadJob('slot-queued'), true)
  await assert.rejects(queuedPromise, (e) => isCancelledError(e))
  assert.equal(queued.slotAcquired, false)

  // 释放一个活动槽位后，新的任务应立刻拿到槽位。
  cancelDownloadJob('slot-0')
  releaseDownloadSlot()
  const next = createDownloadJob('slot-next')
  await acquireDownloadSlot(next)
  assert.equal(next.slotAcquired, true)

  for (const id of ['slot-1', 'slot-2', 'slot-next']) {
    releaseDownloadSlot()
  }
  for (const id of ['slot-0', 'slot-1', 'slot-2', 'slot-queued', 'slot-next']) downloadJobs.delete(id)
  assert.equal(downloadJobs.size, 0)
})
