/*
 * 发现页请求作用域
 *
 * nav/view/登录态变化才作废旧响应；重试 tick 不换代次，否则一个源失败触发的
 * 重试会丢弃另一个仍在途源的合法结果。optional 把缺失 API 统一成失败结果。
 */
import { useCallback, useRef } from 'react'
import { normalizeFeedResult } from '../lib/discoverFeeds.js'

/** @typedef {import('../types/models').FeedResult} FeedResult */
/** @typedef {{ key: string, epoch: number }} ScopeRecord */

export default function useDiscoverScope() {
  // 请求作用域代次：nav/view/登录态变化才作废旧响应；重试 tick 不换代次，否则一个源失败触发的重试会丢弃另一个仍在途源的合法结果。
  const scopeRefs = useRef(
    /** @type {Record<string, ScopeRecord>} */ ({
      qq: { key: '', epoch: 0 },
      netease: { key: '', epoch: 0 },
      qishui: { key: '', epoch: 0 },
      // 汽水推荐流/场景电台是匿名内容流，只跟页面作用域绑定；登录态变化不能把它们
      // 判成旧响应，否则登录状态一就绪就会把仍在途的首屏请求丢弃并重发一份，底层 feed 又是串行的，首屏会被硬生生拖成 30 秒以上。
      qishuiPage: { key: '', epoch: 0 },
    }),
  )
  const enterScope = useCallback(
    /** @param {string} name @param {string} key @returns {number} */
    (name, key) => {
      const rec = scopeRefs.current[name]
      if (rec.key !== key) {
        rec.key = key
        rec.epoch += 1
      }
      return rec.epoch
    },
    [],
  )
  // 可选 API 统一包一层：方法缺失时返回 null，避免对 undefined 调用 .catch。
  const optional = useCallback(
    /** @param {CallableFunction | undefined} fn @param {...unknown} args @returns {Promise<FeedResult>} */
    (fn, ...args) =>
      typeof fn === 'function'
        ? Promise.resolve(fn(...args)).then(normalizeFeedResult)
        : Promise.resolve({ ok: false, msg: '当前版本不支持该接口' }),
    [],
  )
  return { scopeRefs, enterScope, optional }
}
