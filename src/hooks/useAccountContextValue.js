/*
 * AccountContext 的值构造：登录态、发起登录与退出。
 *
 * 账号状态变化只影响账号页和需要登录提示的音源页；账号卡片由
 * AccountPage 直接引用组件，不再经 Context 传递组件类型。
 */
import { useMemo } from 'react'

/** @typedef {Record<'qq' | 'netease' | 'qishui', { loggedIn: boolean, ready: boolean, label: string, unknown?: boolean }>} LoginStatuses */

/**
 * @typedef {Object} AccountContextArgs
 * @property {LoginStatuses} statuses
 * @property {(platform?: string, type?: string) => Promise<void>} startLogin
 * @property {(platform: string) => Promise<{ ok: boolean, msg?: string }>} doLogout
 */

/** @param {AccountContextArgs} args */
export default function useAccountContextValue({ statuses, startLogin, doLogout }) {
  return useMemo(() => ({ statuses, startLogin, doLogout }), [statuses, startLogin, doLogout])
}
