/*
 * QRC 解密是同步 CPU 运算（DES + inflate），长歌词在主进程直接跑会卡住
 * 窗口动画与 IPC。移到独立 worker 线程，主进程只等待结构化结果。
 */
const { parentPort } = require('worker_threads')
const { decryptQrc } = require('./qrc-codec.cjs')

const port = parentPort
if (!port) throw new Error('QRC worker 必须在 worker_threads 中运行')

port.on('message', (message) => {
  const id = message && message.id
  try {
    const text = decryptQrc(String(message?.hex || ''))
    port.postMessage({ id, ok: true, text })
  } catch (/** @type {any} */ err) {
    port.postMessage({
      id,
      ok: false,
      msg: err instanceof Error && err.message ? err.message : 'QRC 解密失败',
    })
  }
})
