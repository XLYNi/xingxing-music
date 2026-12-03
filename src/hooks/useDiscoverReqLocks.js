/*
 * 三路请求去重锁
 *
 * 避免 effect 因其他卡片数据回填反复重跑而重复发起慢速请求。
 * qishuiWasInPageRef 记录上一次是否停留在汽水发现页：从其它页/详情页切回时
 * 解锁账号态卡片重拉，让手机上新收藏的歌切回后立即可见。
 */
import { useRef } from 'react'
/** @typedef {Record<string, boolean>} RequestLocks */

export default function useDiscoverReqLocks() {
  // 三路请求去重锁：避免 effect 因其他卡片数据回填反复重跑而重复发起慢速请求
  /** @type {import('react').MutableRefObject<RequestLocks>} */
  const qishuiReqRef = useRef({ liked: false, recent: false, feed: false, scene: false })
  // 记录上一次是否停留在汽水发现页；从其它页/详情页切回时解锁账号态卡片重拉，让手机上新收藏的歌在切回汽水页后立即可见（无需重载应用）。
  const qishuiWasInPageRef = useRef(false)
  /** @type {import('react').MutableRefObject<RequestLocks>} */
  const neteaseReqRef = useRef({ favorite: false, heartbeat: false, roaming: false, radar: false })
  /** @type {import('react').MutableRefObject<RequestLocks>} */
  const qqReqRef = useRef({ favorite: false, recommend: false, radio: false, hot: false })
  const lxExploreReqRef = useRef(false) // 落雪榜单请求去重
  return { qishuiReqRef, qishuiWasInPageRef, neteaseReqRef, qqReqRef, lxExploreReqRef }
}
