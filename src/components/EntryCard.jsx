/* 入口卡片（我的收藏 / 热歌榜）与列表页头、空态提示。纯展示，不改行为。 */
import { memo } from 'react'
import Icon, { glyphName } from '../ui/Icon.jsx'
import { onImgError, thumbUrl } from '../lib/trackUtils.js'

/**
 * @typedef {Object} EntryCardBadge
 * @property {string} text
 * @property {string} [tone]
 */

/**
 * @typedef {Object} EntryCardProps
 * @property {string} [icon]
 * @property {string} title
 * @property {string} [sub]
 * @property {string | null} [cover]
 * @property {string} [tone]
 * @property {() => void} [onOpen]
 * @property {EntryCardBadge} [badge]
 * @property {boolean} [showOpen]
 * @property {boolean} [pending]
 */

// 入口卡片（我的收藏 / 热歌榜）：点击整卡打开列表
/** @type {import('react').NamedExoticComponent<EntryCardProps>} */
export const EntryCard = memo(function EntryCard(/** @type {EntryCardProps} */ props) {
  const { icon, title, sub, cover, tone, onOpen, badge, showOpen = true, pending = false } = props
  // 登录态还没回来（pending）：走骨架，不先画「扫码登录后可查看」再翻成真实曲目数。
  if (pending) {
    return (
      <div className="entry-card entry-skeleton" aria-busy="true" aria-label={`${title}加载中`}>
        <div className={`entry-cover sk-cover ${tone || ''}`} />
        <div className="entry-meta">
          <span className="sk-line sk-title" />
          <span className="sk-line sk-sub" />
        </div>
      </div>
    )
  }
  return (
    <div
      className="entry-card"
      onClick={onOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.repeat) return
        /* role=button 只在鼠标上有效：Enter/Space 必须自己接，否则键盘聚焦后按了没反应 */
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen?.()
        }
      }}
    >
      <div className={`entry-cover ${tone || ''}`}>
        {/* 卡片封面显示位约 108px（dpr1.5 ≈ 162），300 档足够；原图实测 914–2981px */}
        {cover ? (
          <img src={thumbUrl(cover, 300)} alt="" loading="lazy" decoding="async" onError={onImgError} />
        ) : (
          <span className="entry-cover-icon">
            <Icon name={glyphName(icon || '')} size={24} />
          </span>
        )}
        {badge ? <span className={`entry-badge ${badge.tone || ''}`}>{badge.text}</span> : null}
        {showOpen ? (
          <span className="entry-open">
            查看列表
            <Icon name="chevronRight" size={12} />
          </span>
        ) : null}
      </div>
      <div className="entry-meta">
        <h3>{title}</h3>
        <span>{sub}</span>
      </div>
    </div>
  )
})

/**
 * @typedef {Object} ContentHeadProps
 * @property {string} title
 * @property {string} [sub]
 * @property {import('react').ReactNode} [children]
 * @property {string | null} [cover]
 */

/** @param {ContentHeadProps} props */
export function ContentHead(props) {
  const { title, sub, children = null, cover = null } = props
  return (
    <div className="content-head">
      {cover ? <img className="content-head-cover" src={cover} alt="" /> : null}
      <div>
        <h2>{title}</h2>
        <span className="content-sub">{sub}</span>
      </div>
      {children && <div className="head-actions">{children}</div>}
    </div>
  )
}

/**
 * @typedef {Object} EmptyProps
 * @property {string} icon
 * @property {string} text
 * @property {string} [hint]
 * @property {import('react').ReactNode} [action]
 * @property {import('react').HTMLAttributes<HTMLDivElement>} [dropProps] 让空态本身当拖拽落点
 */

/** @param {EmptyProps} props */
export function Empty(props) {
  const { icon, text, hint, action = null, dropProps } = props
  return (
    <div className="empty-hint" {...dropProps}>
      <div className="empty-icon">
        <Icon name={glyphName(icon)} size={24} />
      </div>
      <p>{text}</p>
      <span>{hint}</span>
      {action}
    </div>
  )
}
