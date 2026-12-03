import { useEffect, useRef, useState } from 'react'
import Icon from '../ui/Icon.jsx'
import { createDiscSpin } from '../ui/discSpin.js'

import { onImgError } from '../lib/trackUtils.js'
import { useLyricsIndex, usePlayerState, usePlayerActions } from '../ui/AppContexts.jsx'
export default function StagePage() {
  const { currentLyricIndex } = useLyricsIndex()
  const { audioRef, current, isPlaying, lyricOffset, lyricOverride, lyricRef, lyrics, meta } =
    usePlayerState()
  const {
    closeStage,
    setCurrentTime,
    setLyricCandidates,
    setLyricMsg,
    setLyricSearchKw,
    setShowLyricDialog,
  } = usePlayerActions()
  /* 唱片自转交给惯性模块：播放 = 上弦、暂停 = 泄力。类名 .spinning 的 CSS animation 一旦还在，就会盖掉 JS 写的 transform，所以这里不再加它。 */
  const discRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  const spinRef = useRef(/** @type {{ setPlaying: (on: boolean) => void, stop: () => void } | null} */ (null))
  // roving tabIndex 必须由状态保存；否则父级每秒重渲染会把焦点 Tab 序重置回第一行。
  const [lyricTab, setLyricTab] = useState(0)
  useEffect(() => {
    spinRef.current = createDiscSpin(discRef.current)
    return () => {
      spinRef.current?.stop()
      spinRef.current = null
    }
  }, [])
  useEffect(() => {
    spinRef.current?.setPlaying(!!isPlaying)
  }, [isPlaying])
  useEffect(() => {
    setLyricTab((v) => Math.min(v, Math.max(0, lyrics.length - 1)))
  }, [lyrics.length])
  // 跳转时抵消偏移，点哪句唱哪句。鼠标和键盘共用这一份。
  /** @param {any} l */
  const seekLine = (l) => {
    const t = Math.max(0, l.time - lyricOffset)
    if (audioRef.current) {
      audioRef.current.currentTime = t
      setCurrentTime(t)
    }
  }
  return (
    <div className="stage">
      <button
        type="button"
        className="stage-back"
        onClick={closeStage}
        title="收起（Esc 也可以）"
        aria-keyshortcuts="Escape"
      >
        <svg viewBox="0 0 16 16">
          <path d="M3 6l5 5 5-5" />
        </svg>
        <span>收起</span>
      </button>
      <div className="stage-inner">
        <div className="stage-art">
          <div className="stage-disc" ref={discRef} aria-hidden="true">
            <div className="stage-disc-ring" />
            {meta.image ? (
              <img className="stage-cover" src={meta.image} alt="" onError={onImgError} />
            ) : (
              <div className="stage-cover stage-cover-ph">
                <Icon name="sparkle" size={40} />
              </div>
            )}
            <span className="stage-disc-hole" />
          </div>
        </div>
        <div className="stage-info">
          <div className="stage-badges">
            {current && (
              <span className={`stage-source ${current.source}`}>
                {current.source === 'lx'
                  ? (current.platform || '落雪').toUpperCase()
                  : current.source === 'qq'
                    ? 'QQ 音乐'
                    : current.source === 'netease'
                      ? '网易云音乐'
                      : current.source === 'qishui'
                        ? '汽水音乐'
                        : '本地音乐'}
              </span>
            )}
            <span className="stage-counter">{!current ? '尚未播放' : isPlaying ? '正在播放' : '已暂停'}</span>
          </div>
          <h1 className="stage-title" title={meta.title}>
            {meta.title}
          </h1>
          <div className="stage-artist">{meta.artist}</div>

          <div className="stage-lyric-head">
            <span>
              歌词
              {lyricOverride && (
                <em className="lyric-manual-tag" title={lyricOverride.label}>
                  手动
                </em>
              )}
            </span>
            {/* 换歌词（手动搜索 / 加载本地 lrc） */}
            <button
              type="button"
              className="lyric-tool-btn"
              onClick={() => {
                setLyricMsg('')
                setLyricSearchKw(current ? `${current.title} ${current.artist || ''}`.trim() : '')
                setLyricCandidates([])
                setShowLyricDialog(true)
              }}
              title="手动搜索歌词 / 加载本地歌词"
            >
              换歌词
            </button>
            {/* 时间校准已搬到播放条常驻（App.jsx 的 .bar-calib），这里不再重复 */}
          </div>
          <div className="stage-lyrics" ref={lyricRef}>
            {lyrics.length > 0 ? (
              lyrics.map((/** @type {any} */ l, /** @type {number} */ i) => (
                <div
                  key={`${l.time}-${i}`}
                  className={`lyric-line ${i === currentLyricIndex ? 'active' : ''}`}
                  data-lyric-index={i}
                  role="button"
                  /* 只有第一行进 Tab 顺序，方向键在行间移动。不能把 tabIndex 绑在"当前唱到哪句"：高亮每几秒换一次，焦点会跟着被搬走（正在读屏/准备回车跳转的人被打断）。 */
                  tabIndex={i === lyricTab ? 0 : -1}
                  aria-current={i === currentLyricIndex ? 'true' : undefined}
                  onClick={() => seekLine(l)}
                  onFocus={() => setLyricTab(i)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      seekLine(l)
                      return
                    }
                    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
                    if (!step) return
                    e.preventDefault()
                    const list = e.currentTarget.parentElement
                    if (!list) return
                    const lines = [...list.querySelectorAll('.lyric-line')]
                    const next = lines[lines.indexOf(e.currentTarget) + step]
                    if (!next) return
                    const nextIndex = lines.indexOf(next)
                    lines.forEach((el, j) => {
                      if (el instanceof HTMLElement) el.tabIndex = j === nextIndex ? 0 : -1
                    })
                    setLyricTab(nextIndex)
                    if (next instanceof HTMLElement) next.focus()
                  }}
                >
                  <span className="lyric-text">{l.text}</span>
                  {l.trans && <span className="lyric-trans">{l.trans}</span>}
                </div>
              ))
            ) : (
              <div className="stage-lyrics-empty">
                <span>♪</span>
                <p>暂无歌词</p>
                <small>可点上方「换歌词」搜索或加载本地 .lrc</small>
              </div>
            )}
          </div>
          {/* 读屏跟随当前歌词：视觉高亮对读屏无效，这里单独播报当前一句 */}
          <p className="sr-only" aria-live="polite" aria-atomic="true">
            {lyrics[currentLyricIndex]?.text || ''}
          </p>
        </div>
      </div>
    </div>
  )
}
