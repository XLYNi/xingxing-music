/* 只允许应用自己的入口文档。dev 只放行 Vite 入口，生产放行 app://bundle/index.html（或旧 file 入口）。协议、导航、封面代理共用这一条判定。 */
const path = require('path')
const { fileURLToPath } = require('url')

/**
 * @param {{ isDev: boolean, distIndex: string, appUrl: string }} args
 * @returns {(raw: string) => boolean}
 */
function createAppUrlGuard({ isDev, distIndex, appUrl }) {
  const index = appUrl ? null : path.resolve(distIndex)
  return function isAppUrl(raw) {
    try {
      if (isDev) {
        const u = new URL(raw)
        const hostOk =
          u.protocol === 'http:' &&
          (u.hostname === 'localhost' || u.hostname === '127.0.0.1') &&
          u.port === '5173'
        return hostOk && (u.pathname === '/' || u.pathname === '/index.html') && !u.search && !u.hash
      }
      const u = new URL(raw)
      if (appUrl) {
        return (
          u.protocol === 'app:' &&
          u.hostname === 'bundle' &&
          (u.pathname === '/' || u.pathname === '/index.html') &&
          !u.search &&
          !u.hash
        )
      }
      if (u.protocol !== 'file:' || u.search || u.hash) return false
      return path.resolve(fileURLToPath(u)) === index
    } catch {
      return false
    }
  }
}

module.exports = { createAppUrlGuard }
