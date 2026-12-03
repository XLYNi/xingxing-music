/*
 * 在线音频能否安全接入 Web Audio 的能力探测。
 *
 * createMediaElementSource 接管跨域且没有 CORS 头的媒体后，输出会被静音；
 * 这里让主进程只读响应头（不受渲染层 CSP/CORS 限制），再按 origin 缓存结果。
 * local-audio / blob / file 等本地源不需要探测。
 */
import { ElectronAPI } from './trackUtils.js'

const CACHE_TTL_MS = 5 * 60 * 1000
const cache = new Map()

/** @param {string} [url] */
export async function canUseWebAudio(url) {
  const raw = String(url || '')
  if (!/^https?:/i.test(raw)) return true
  let origin = ''
  try {
    origin = new URL(raw).origin
  } catch (_) {
    return false
  }
  const hit = cache.get(origin)
  if (hit && hit.until > Date.now()) return hit.allow
  const api = ElectronAPI()
  if (typeof api?.checkMediaCors !== 'function') return false
  let allow = false
  try {
    const res = await api.checkMediaCors(raw)
    allow = !!res?.allow
  } catch (_) {
    allow = false
  }
  cache.set(origin, { allow, until: Date.now() + CACHE_TTL_MS })
  return allow
}
