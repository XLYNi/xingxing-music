/*
 * local-audio：按 Range 流式读取本地音频。Electron 25 起 registerFileProtocol 已废弃，改用 protocol.handle + 标准 Response。
 * Chromium 媒体栈会先发 bytes=0- 试探，再按需发区间请求；一律回 200 整文件会让 seek
 * 退化成整段重下，所以这里自己实现 Range / 416。
 */
const { protocol } = require('electron')
const path = require('path')
const fs = require('fs')
const fsp = require('fs').promises
const { Readable } = require('stream')
const { dataFile } = require('../data-path.cjs')

const AUDIO_EXTS = new Set([
  '.mp3',
  '.m4a',
  '.flac',
  '.wav',
  '.ogg',
  '.aac',
  '.opus',
  '.wma',
  '.mp4',
  '.m4b',
  '.aiff',
  '.aif',
])
/** @type {Record<string, string>} */
const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
}
/** @param {string} p */
const isAudioPath = (p) => AUDIO_EXTS.has(path.extname(String(p || '')).toLowerCase())
// 盘符绝对路径判定独立成纯函数，handler 与测试共用。
/** @param {string} p */
const isDriveAudioPath = (p) => /^[A-Za-z]:[\\/]/.test(path.normalize(String(p || '')))

// local-audio 只服务“用户通过对话框选过 / 已存在本地曲库里的音频”，不再让渲染层凭一条路径读取盘上任意音频或 UNC 共享。
// 允许集合按规范化小写路径保存；请求时同时比对原始路径与 realpath。
const allowedAudioPaths = new Set()
let libraryAllowlistLoaded = false

/** @param {string} p */
function normPath(p) {
  const resolved = path.resolve(String(p || ''))
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** @param {string} file */
function rememberLocalAudioPath(file) {
  if (!file || !isAudioPath(file)) return
  try {
    allowedAudioPaths.add(normPath(file))
    // 同时记住真实路径：用户通过对话框选中的若是符号链接，后续请求也能通过
    // 若原路径之后被替换成指向别处的链接，realpath 不在集合内仍会被拒绝。
    // 用 native 版本，避免 Windows 短路径（ARBITR~1）与异步 realpath 展开后的长路径对不上。
    allowedAudioPaths.add(normPath(fs.realpathSync.native(file)))
  } catch {}
}

/** @param {string[]} files */
function rememberLocalAudioPaths(files) {
  for (const file of files || []) rememberLocalAudioPath(file)
}

async function loadLibraryAllowlist() {
  if (libraryAllowlistLoaded) return
  libraryAllowlistLoaded = true
  try {
    const raw = await fsp.readFile(dataFile('xx-local-library.json'), 'utf8')
    const data = JSON.parse(raw)
    if (Array.isArray(data)) {
      for (const t of data) {
        if (t && typeof t.path === 'string') rememberLocalAudioPath(t.path)
      }
    }
  } catch {
    /* 首次安装/空库，保持空集合 */
  }
}

/** @param {string} file */
async function isAllowedAudioPath(file) {
  await loadLibraryAllowlist()
  if (allowedAudioPaths.has(normPath(file))) {
    // 允许的旧路径也可能在选完后被换成符号链接；realpath 仍必须落在允许集合内。
    try {
      const real = await fsp.realpath(file)
      if (allowedAudioPaths.has(normPath(real))) return true
      // 允许的原始路径本身是符号链接、realpath 不在集合内：说明目标被替换，拒绝。
      return false
    } catch {
      return false
    }
  }
  try {
    return allowedAudioPaths.has(normPath(await fsp.realpath(file)))
  } catch {
    return false
  }
}

/** @param {import('stream').Readable} stream */
const asBody = (stream) => /** @type {BodyInit} */ (/** @type {unknown} */ (Readable.toWeb(stream)))

function registerSchemePrivileges() {
  /*
   * 自定义协议要在 app ready 之前登记特权，否则 protocol.handle 拿到的 URL
   * 不会被当作标准 URL 解析，fetch/媒体元素的 Range 请求也走不通。
   */
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'app',
      /*
       * 生产页面用 app://bundle/index.html，而不是 file://。Vite 产物是 ES module，
       * file:// 的 null origin 会被 CORS 拒绝；标准 secure scheme 让模块脚本、相对资源
       * 与 CSP 的 'self' 都按同源处理。bundle 是固定 host，路径由 installAppProtocol 校验。
       */
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
    },
    {
      scheme: 'local-audio',
      /*
       * 不能设 standard:true：渲染层把整条 Windows 路径 encodeURIComponent 后拼在
       * local-audio:/// 后面（%5C 是反斜杠），标准 URL 解析器会判成非法 URL，实测 new URL 直接抛 Invalid URL、audio 变 error 4。保持不透明 scheme，
       * 媒体元素照旧能播，Range 仍由 protocol.handle 自己回。
       */
      privileges: { secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
    },
  ])
}

/*
 * app://bundle/* 只读 dist 静态站点；app://lyrics/* 只读 electron/ 下的桌面歌词资源。
 * 两者都走这个 handler：打包时 grantFileProtocolExtraPrivileges 是关的，file:// 读不了
 * asar 内的文件（ERR_FILE_NOT_FOUND），歌词页因此必须和主页面一样用 app:// 协议。
 */
/** @param {string} distDir @param {string} [lyricsDir] */
function installAppProtocol(distDir, lyricsDir) {
  const root = path.resolve(distDir)
  const lyricsRoot = lyricsDir ? path.resolve(lyricsDir) : ''
  protocol.handle('app', async (request) => {
    try {
      const u = new URL(request.url)
      if (u.protocol !== 'app:') return new Response(null, { status: 404 })
      const base = u.hostname === 'lyrics' ? lyricsRoot : u.hostname === 'bundle' ? root : ''
      if (!base) return new Response(null, { status: 404 })
      let rel
      try {
        rel = decodeURIComponent(u.pathname)
      } catch {
        return new Response(null, { status: 400 })
      }
      rel = rel.replace(/^[/\\]+/, '')
      const file = path.resolve(base, rel || 'index.html')
      if (file !== base && !file.startsWith(base + path.sep)) {
        return new Response(null, { status: 403 })
      }
      const stat = await fsp.stat(file)
      if (!stat.isFile()) return new Response(null, { status: 404 })
      const type = STATIC_MIME[path.extname(file).toLowerCase()] || 'application/octet-stream'
      return new Response(asBody(fs.createReadStream(file)), {
        status: 200,
        headers: { 'Content-Type': type, 'Content-Length': String(stat.size), 'Cache-Control': 'no-cache' },
      })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
}

/** @param {(url: string) => boolean} isAppUrl */
function installLocalAudioProtocol(isAppUrl) {
  /** @type {Record<string, string>} */
  const MIME = {
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.m4b': 'audio/mp4',
    '.mp4': 'audio/mp4',
    '.flac': 'audio/flac',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.opus': 'audio/ogg',
    '.aac': 'audio/aac',
    '.wma': 'audio/x-ms-wma',
    '.aiff': 'audio/aiff',
    '.aif': 'audio/aiff',
  }
  protocol.handle('local-audio', async (request) => {
    // 约定：渲染层用 encodeURIComponent 编码整条原始 Windows 路径后拼到 local-audio:/// 后。
    // 这里先去掉协议固定带的那个前导斜杠，再解码，避免把 UNC 的 \\ 当成多余斜杠抹掉。
    const raw = request.url.replace(/^local-audio:\/\//i, '').replace(/^\//, '')
    let rel
    try {
      rel = decodeURIComponent(raw)
    } catch {
      // 旧格式 URL 含字面 %（如 "50% Off.mp3"）时 decodeURIComponent 抛
      // URIError，回退原始字符串，避免请求永不返回导致文件永久挂起。
      rel = raw
    }
    const file = path.normalize(rel)
    // 协议不应对任意页面开放。浏览器带 Referer 时必须来自应用自己的入口
    // 少数媒体请求不带 Referer，仍按原逻辑放行（Chromium 媒体栈自己的请求）。
    const referer = request.headers.get('referer')
    if (referer && !isAppUrl(referer)) return new Response(null, { status: 403 })
    // 只接受盘符绝对路径；UNC/网络共享路径可由 XSS 直接读共享内容，直接拒绝。
    if (!isDriveAudioPath(file)) return new Response(null, { status: 403 })
    if (!isAudioPath(file)) return new Response(null, { status: 403 })
    if (!(await isAllowedAudioPath(file))) return new Response(null, { status: 403 })

    let stat
    try {
      stat = await fsp.stat(file)
    } catch {
      return new Response(null, { status: 404 })
    }
    if (!stat.isFile()) return new Response(null, { status: 404 })

    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream'
    const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes' }
    const range = request.headers.get('range')
    const m = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim())
    if (m && (m[1] || m[2])) {
      let start = m[1] ? Number(m[1]) : null
      let end = m[2] ? Number(m[2]) : null
      if (start == null) {
        // bytes=-N：末尾 N 字节
        const n = Math.min(end || 0, stat.size)
        start = Math.max(0, stat.size - n)
        end = stat.size - 1
      } else if (end == null || end >= stat.size) {
        end = stat.size - 1
      }
      if (start >= stat.size || start > end) {
        return new Response(null, {
          status: 416,
          headers: { ...base, 'Content-Range': `bytes */${stat.size}` },
        })
      }
      const stream = fs.createReadStream(file, { start, end })
      return new Response(asBody(stream), {
        status: 206,
        headers: {
          ...base,
          'Content-Range': `bytes ${start}-${end}/${stat.size}`,
          'Content-Length': String(end - start + 1),
        },
      })
    }
    // 多段 Range / 非法 Range 不再伪装成 200 整文件，明确回 416。
    if (range && /^bytes=/i.test(range.trim())) {
      return new Response(null, {
        status: 416,
        headers: { ...base, 'Content-Range': `bytes */${stat.size}` },
      })
    }
    return new Response(asBody(fs.createReadStream(file)), {
      status: 200,
      headers: { ...base, 'Content-Length': String(stat.size) },
    })
  })
}

module.exports = {
  registerSchemePrivileges,
  installAppProtocol,
  installLocalAudioProtocol,
  rememberLocalAudioPath,
  rememberLocalAudioPaths,
  // 导出纯路径校验，离线测试不需要启动 Electron protocol。
  isAudioPath,
  isAllowedAudioPath,
  isDriveAudioPath,
}
