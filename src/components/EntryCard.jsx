/* 入口卡片（我的收藏 / 热歌榜）与列表页头、空态提示。
   拆分第 4 步：从 App.jsx 搬出，纯展示，不改行为。 */
import { memo } from 'react'
import Icon, { glyphName } from '../ui/Icon.jsx'
import { onImgError, thumbUrl } from '../lib/trackUtils.js'

// 入口卡片（我的收藏 / 热歌榜）：点击整卡打开列表
export const EntryCard = memo(function EntryCard({ icon, title, sub, cover, tone, onOpen, badge }) {
  return (
    <div className="entry-card" onClick={onOpen} role="button" tabIndex={0}
      onKeyDown={(e) => {
        /* role=button 只在鼠标上有效：Enter/Space 必须自己接，否则键盘聚焦后按了没反应 */
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen?.() }
      }}>
      <div className={`entry-cover ${tone || ''}`}>
        {/* 卡片封面显示位约 108px（dpr1.5 ≈ 162），300 档足够；原图实测 914–2981px */}
        {cover ? <img src={thumbUrl(cover, 300)} alt="" loading="lazy" decoding="async" onError={onImgError} /> : <span className="entry-cover-icon"><Icon name={glyphName(icon)} size={24} /></span>}
        {badge ? <span className={`entry-badge ${badge.tone || ''}`}>{badge.text}</span> : null}
        <span className="entry-open">查看列表<Icon name="chevronRight" size={12} /></span>
      </div>
      <div className="entry-meta">
        <h3>{title}</h3>
        <span>{sub}</span>
      </div>
    </div>
  )
})

export function ContentHead({ title, sub, children }) {
  return (
    <div className="content-head">
      <div><h2>{title}</h2><span className="content-sub">{sub}</span></div>
      {children && <div className="head-actions">{children}</div>}
    </div>
  )
}

export function Empty({ icon, text, hint, action }) {
  return (
    <div className="empty-hint">
      <div className="empty-icon"><Icon name={glyphName(icon)} size={24} /></div>
      <p>{text}</p>
      <span>{hint}</span>
      {action}
    </div>
  )
}
