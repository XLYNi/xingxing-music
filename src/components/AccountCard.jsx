import { useState } from 'react'
import { PLATFORM } from '../lib/trackUtils.js'
import Icon from '../ui/Icon.jsx'
import { useConfirm } from '../ui/ConfirmDialog.jsx'
import qqMusicIcon from '../assets/platform-icons/qq-music.png'
import neteaseMusicIcon from '../assets/platform-icons/netease-cloud-music.png'
import qishuiMusicIcon from '../assets/platform-icons/qishui-music.png'

// 账号卡使用各平台官方 App 图标，替代文字占位。
const PLATFORM_ICON = { qq: qqMusicIcon, netease: neteaseMusicIcon, qishui: qishuiMusicIcon }
// 卡片的形状约定收敛到模块内。调用方只传 platform / status / onLogin / onLogout；
// 平台配置缺项时用中性兜底，避免访问 PLATFORM[platform].name 抛 TypeError。
const PLATFORM_FALLBACK = { name: '音乐平台' }

/**
 * @typedef {Object} AccountStatus
 * @property {boolean} [loggedIn]
 * @property {boolean} [unknown]
 * @property {string} [label]
 */

/**
 * @typedef {Object} AccountCardProps
 * @property {string} platform
 * @property {AccountStatus} [status]
 * @property {(platform: string) => void | Promise<void>} [onLogin]
 * @property {(platform: string) => void | Promise<void>} [onLogout]
 */

/** @param {AccountCardProps} props */
export default function AccountCard({ platform, status = {}, onLogin, onLogout }) {
  const confirm = useConfirm()
  // 退出是异步动作，按钮在请求期间要禁用并显示进行中，避免连点重复退出。
  const [loggingOut, setLoggingOut] = useState(false)
  const meta = /** @type {Record<string, { name: string }>} */ (PLATFORM)[platform] || PLATFORM_FALLBACK
  const icon = /** @type {Record<string, string>} */ (PLATFORM_ICON)[platform]
  return (
    <div className="account-card">
      <div className="account-icon">
        {icon ? <img src={icon} alt="" draggable={false} /> : <Icon name="music" size={20} />}
      </div>
      <div className="account-info">
        <div className="account-name">{meta.name}</div>
        <div className="account-state">
          <span className={`login-dot ${status.loggedIn ? 'on' : status.unknown ? 'unknown' : ''}`} />
          {status.loggedIn
            ? `已登录${status.label ? ` · ${status.label}` : ''}`
            : status.unknown
              ? '登录态未知（网络不可用）'
              : '未登录'}
        </div>
      </div>
      {status.loggedIn ? (
        <button
          type="button"
          className="logout-btn"
          disabled={loggingOut}
          onClick={async () => {
            // 退出登录是破坏性账号动作，先确认；取消时保持登录态。
            if (!onLogout || loggingOut) return
            const ok = await confirm({
              title: `退出${meta.name}？`,
              message: '退出后需要重新扫码登录才能同步收藏和歌单。',
              confirmText: '退出登录',
              danger: true,
            })
            if (!ok) return
            setLoggingOut(true)
            try {
              await onLogout(platform)
            } catch {
              // 具体错误由调用方统一提示；这里只保证按钮不会卡在“退出中”。
            } finally {
              setLoggingOut(false)
            }
          }}
        >
          {loggingOut ? '退出中…' : '退出'}
        </button>
      ) : (
        <button type="button" className="login-btn" onClick={() => onLogin?.(platform)}>
          扫码登录
        </button>
      )}
    </div>
  )
}
