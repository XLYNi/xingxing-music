/*
 * 落雪页顶部的"新鲜度条"：显示上次成功更新的时间，并提供手动刷新。
 *
 * 自己持有一个 30 秒的定时器只为刷新相对时间文案，不参与数据请求。
 */
import { useEffect, useState } from 'react'
import Icon from '../ui/Icon.jsx'
import { lxAgoLabel } from '../lib/lxFreshness.js'

/** @param {{ at: number, loading: boolean, onRefresh: () => void }} props */
export default function LxFreshBar({ at, loading, onRefresh }) {
  const [, setTick] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 30000)
    return () => clearInterval(id)
  }, [])
  return (
    <div className="lx-fresh">
      <span className="lx-fresh-text">{at ? `更新于 ${lxAgoLabel(at)}` : '正在获取最新榜单'}</span>
      <button
        type="button"
        className="lx-load-btn"
        onClick={() => onRefresh()}
        disabled={loading}
        title="重新拉取官方榜单、主题歌单与热度推荐"
      >
        <Icon name="refresh" size={12} />
        {loading ? '更新中…' : '刷新'}
      </button>
    </div>
  )
}
