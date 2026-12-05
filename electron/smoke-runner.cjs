/* 冒烟/视觉巡检：隔离曲库、真实点歌、关窗托盘与本地媒体链路验收。仅在 XINGXING_SMOKE=1 下由主进程调用。 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { errorMessage } = require('./lib/errors.cjs')
const { dataFile, dataDir } = require('./data-path.cjs')
const { rememberLocalAudioPath } = require('./net/protocols.cjs')

/** @type {string|null} */
let smokeFixture = null
// 冒烟/视觉巡检专用：生成 0.5s 8-bit 单声道静音 WAV，验证 local-audio 协议和媒体解码链路。
// 只在 XINGXING_SMOKE=1 或 XINGXING_FIXTURE=1 时调用，不参与正常启动。
function writeSmokeWav(dir = os.tmpdir()) {
  const dataSize = 16000
  const buf = Buffer.alloc(44 + dataSize, 128)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(8000, 24)
  buf.writeUInt32LE(8000, 28)
  buf.writeUInt16LE(1, 32)
  buf.writeUInt16LE(8, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  const file = path.join(dir, `xingxing-smoke-${process.pid}.wav`)
  fs.writeFileSync(file, buf)
  return file
}

// 冒烟/视觉巡检专用：把本地曲库写进隔离数据目录，启动后能从曲库页真实点歌。
function prepareSmokeLibrary() {
  if (process.env.XINGXING_SMOKE !== '1' && process.env.XINGXING_FIXTURE !== '1') return
  if (!process.env.XINGXING_DATA_DIR) return
  try {
    const dir = dataDir()
    fs.mkdirSync(dir, { recursive: true })
    smokeFixture = writeSmokeWav(dir)
    rememberLocalAudioPath(smokeFixture)
    fs.writeFileSync(
      dataFile('xx-local-library.json'),
      JSON.stringify([
        {
          source: 'local',
          key: 'local:smoke-tone',
          path: smokeFixture,
          title: 'Smoke Tone',
          artist: 'Smoke Artist',
          album: 'Smoke Album',
          duration: 0.5,
        },
      ]),
    )
  } catch (err) {
    console.warn('[smoke] prepare library failed:', errorMessage(err))
  }
}
/**
 * @param {{
 *   app: import('electron').App,
 *   win: import('electron').BrowserWindow,
 *   settings: { get: () => import('./store/settings-sanitize.cjs').AppSettings },
 *   trayApi: { isReady: () => boolean, refreshMenu: () => void, getMenuLabels: () => (string | undefined)[], clickMenuLabel: (label: string) => boolean },
 * }} ctx
 */
async function runSmokeCheck({ app, win, settings, trayApi }) {
  const finish = async () => {
    try {
      // 启动 + 真实点歌 + 关窗/托盘验收：渲染根、preload、音频出口、托盘、本地媒体与 UI 点歌链路。
      const readBoot = () =>
        win.webContents.executeJavaScript(`(() => ({
              root: !!document.querySelector('#root')?.firstElementChild,
              preload: !!window.electronAPI,
              audio: !!document.querySelector('audio'),
            }))()`)
      let boot = await readBoot()
      // did-finish-load 只代表文档加载完，React 首帧可能晚一个 tick；最多等 2s。
      for (let i = 0; i < 20 && !(boot.root && boot.preload && boot.audio); i++) {
        await new Promise((resolve) => setTimeout(resolve, 100))
        boot = await readBoot()
      }
      if (!boot.root || !boot.preload || !boot.audio) {
        console.error('[smoke] renderer check failed:', boot)
        app.exit(3)
        return
      }
      if (!trayApi.isReady()) {
        console.error('[smoke] tray not ready')
        app.exit(4)
        return
      }
      let smokeWav = ''
      try {
        smokeWav = smokeFixture || writeSmokeWav()
        rememberLocalAudioPath(smokeWav)
        const media = await win.webContents.executeJavaScript(`(() => new Promise((resolve) => {
              // 用独立 audio 元素，避免和播放器恢复现场时的 play()/src 切换互相打断。
              const audio = new Audio()
              audio.preload = 'auto'
              document.body.appendChild(audio)
              let done = false
              const finish = (result) => {
                if (done) return
                done = true
                clearTimeout(timer)
                audio.removeEventListener('playing', onPlaying)
                audio.removeEventListener('error', onError)
                try {
                  audio.pause()
                  audio.removeAttribute('src')
                  audio.load()
                  audio.remove()
                } catch {}
                resolve(result)
              }
              const onPlaying = () => finish({
                ok: true,
                duration: Number.isFinite(audio.duration) ? audio.duration : 0,
              })
              const onError = () => finish({ ok: false, reason: audio.error?.code || 'error' })
              const timer = setTimeout(() => finish({ ok: false, reason: 'timeout' }), 5000)
              audio.addEventListener('playing', onPlaying, { once: true })
              audio.addEventListener('error', onError, { once: true })
              audio.addEventListener(
                'canplay',
                () => {
                  audio.play().catch((err) => finish({ ok: false, reason: String(err?.name || err) }))
                },
                { once: true },
              )
              audio.muted = true
              audio.volume = 0
              audio.src = 'local-audio:///' + encodeURIComponent(${JSON.stringify(smokeWav)})
              audio.load()
            }))()`)
        if (!media.ok) {
          console.error('[smoke] local audio check failed:', media)
          app.exit(5)
          return
        }
        console.log(`[smoke] local audio played: ${media.duration.toFixed(2)}s`)
      } finally {
        // 曲库夹具还要给下面的真实 UI 播放用；隔离数据目录由 smoke 脚本整体清理。
        if (smokeWav && !smokeFixture) {
          try {
            fs.unlinkSync(smokeWav)
          } catch {}
        }
      }
      /*
       * CI runner 没有音频输出设备，非静音播放会失败回滚，
       * 表现为 audio.paused=true、currentTime=0、播放栏仍是「尚未播放」。
       * 冒烟要验的是「双击→队列→播放内核→audio 元素」这条链路，
       * 不要求真的出声，静音播放即可绕开设备缺失。
       */
      try {
        win.webContents.setAudioMuted(true)
      } catch {}
      // 真实播放器 UI：从本地曲库双击 Smoke Tone，验证队列/播放内核/音频元素整条链路。
      const uiPlay = await win.webContents.executeJavaScript(`(async () => {
            const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
            const waitFor = async (fn, timeout = 5000) => {
              const end = Date.now() + timeout
              while (Date.now() < end) {
                try {
                  const value = fn()
                  if (value) return value
                } catch {}
                await sleep(50)
              }
              return null
            }
            const nav = await waitFor(() =>
              document.querySelector('button[title="本地曲库"]') ||
              [...document.querySelectorAll('button')].find((el) => el.textContent.trim() === '本地曲库'),
            )
            if (!nav) return { ok: false, reason: 'library-nav' }
            nav.click()
            const row = await waitFor(() =>
              [...document.querySelectorAll('.track-row')].find((el) =>
                el.textContent.includes('Smoke Tone'),
              ),
            )
            if (!row) return { ok: false, reason: 'track-row' }
            /*
             * onDoubleClick 绑在 .track-row 的内层 div 上，事件只向上冒泡：
             * 直接打在外层容器上，内层处理器永远收不到，播放不会发生。
             * 必须落到内层元素，并带上 detail=2。
             */
            const rowInner = row.firstElementChild || row
            rowInner.dispatchEvent(
              new MouseEvent('dblclick', { bubbles: true, cancelable: true, detail: 2 }),
            )
            const audio = document.querySelector('audio')
            const playing = await waitFor(
              () =>
                audio &&
                audio.src.includes('local-audio') &&
                !audio.paused &&
                audio.currentTime > 0.05,
              6000,
            )
            return {
              ok: !!playing,
              reason: playing ? '' : 'playback',
              src: audio?.src || '',
              paused: audio?.paused ?? null,
              currentTime: audio?.currentTime ?? null,
              bar: document.querySelector('.playerbar')?.innerText || '',
            }
          })()`)
      if (!uiPlay.ok || !uiPlay.bar.includes('Smoke Tone')) {
        console.error('[smoke] player ui check failed:', uiPlay)
        app.exit(10)
        return
      }
      console.log(`[smoke] player ui played: ${uiPlay.currentTime?.toFixed(2)}s`)
      // 后面的关窗检查会隐藏窗口；先把播放器暂停，避免冒烟期间继续出声。
      await win.webContents.executeJavaScript(`(() => {
            const audio = document.querySelector('audio')
            if (audio && !audio.paused) audio.pause()
          })()`)

      // 关窗收进托盘：临时改内存设置，验证 close 事件确实 hide 而非销毁；不改盘。
      const closeAction = settings.get().closeAction
      settings.get().closeAction = 'tray'
      win.close()
      await new Promise((resolve) => setTimeout(resolve, 150))
      const hiddenByClose = !win.isDestroyed() && !win.isVisible()
      if (!win.isDestroyed()) win.show()
      settings.get().closeAction = closeAction
      trayApi.refreshMenu()
      if (!hiddenByClose) {
        console.error('[smoke] close-to-tray check failed')
        app.exit(6)
        return
      }
      console.log('[smoke] close-to-tray ok')

      // 托盘菜单：标签存在，且“显示 / 隐藏窗口”能真正切换可见性。
      const labels = trayApi.getMenuLabels()
      if (!labels.includes('显示 / 隐藏窗口') || !labels.includes('退出')) {
        console.error('[smoke] tray menu labels missing:', labels)
        app.exit(7)
        return
      }
      if (!trayApi.clickMenuLabel('显示 / 隐藏窗口')) {
        console.error('[smoke] tray menu click failed')
        app.exit(8)
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 100))
      const hiddenByMenu = !win.isVisible()
      trayApi.clickMenuLabel('显示 / 隐藏窗口')
      await new Promise((resolve) => setTimeout(resolve, 100))
      if (!hiddenByMenu || !win.isVisible()) {
        console.error('[smoke] tray menu toggle failed')
        app.exit(9)
        return
      }
      console.log('[smoke] tray menu toggle ok')

      console.log('[smoke] renderer ready: root, preload, audio')
      console.log('[smoke] tray ready')
      setTimeout(() => app.exit(0), 300)
    } catch (err) {
      console.error('[smoke] renderer check error:', errorMessage(err))
      app.exit(3)
    }
  }
  if (win?.webContents) {
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', finish)
    else void finish()
  }
  setTimeout(() => {
    console.error('[smoke] main window load timeout')
    app.exit(2)
  }, 30000)
}

module.exports = { prepareSmokeLibrary, runSmokeCheck }
