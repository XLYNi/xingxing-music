// 由 scripts/extract-pages.cjs 从 App.jsx 原样搬运（纯镜像，逻辑零改动）
// 页面依赖通过单个 props 对象注入，函数体内 destructure 还原成同名变量
import { useEffect, useRef } from 'react'
import Icon from '../ui/Icon.jsx'
import { createDiscSpin } from '../ui/discSpin.js'

import { onImgError } from '../lib/trackUtils.js'
export default function StagePage(p) {
  const { audioRef, closeStage, current, currentLyricIndex, isPlaying, lyricOffset, lyricOverride, lyricRef, lyrics, meta, setCurrentTime, setLyricCandidates, setLyricMsg, setLyricSearchKw, setShowLyricDialog } = p
  /* 唱片自转交给惯性模块：播放 = 上弦、暂停 = 泄力。
     类名 .spinning 的 CSS animation 一旦还在，就会盖掉 JS 写的 transform，所以这里不再加它。 */
  const discRef = useRef(null)
  const spinRef = useRef(null)
  useEffect(() => {
    spinRef.current = createDiscSpin(discRef.current)
    return () => { spinRef.current?.stop(); spinRef.current = null }
  }, [])
  useEffect(() => { spinRef.current?.setPlaying(!!isPlaying) }, [isPlaying])
  // U14：跳转时抵消偏移，点哪句唱哪句。鼠标和键盘共用这一份。
  const seekLine = (l) => {
    const t = Math.max(0, l.time - lyricOffset)
    if (audioRef.current) { audioRef.current.currentTime = t; setCurrentTime(t) }
  }
  return (
    <div className="stage">
      <button className="stage-back" onClick={closeStage} title="收起（Esc 也可以）">
        <svg viewBox="0 0 16 16"><path d="M3 6l5 5 5-5" /></svg>
        <span>收起</span>
      </button>
      <div className="stage-inner">
        <div className="stage-art">
          <div className="stage-disc" ref={discRef} onClick={closeStage} role="button" tabIndex={0}
            aria-label="收起播放详情"
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); closeStage() } }}
            title="收起播放详情">
            <div className="stage-disc-ring" />
            {meta.image
              ? <img className="stage-cover" src={meta.image} alt="" onError={onImgError} />
              : <div className="stage-cover stage-cover-ph"><Icon name="sparkle" size={40} /></div>}
            <span className="stage-disc-hole" />
          </div>
        </div>
        <div className="stage-info">
          <div className="stage-badges">
            {current && <span className={`stage-source ${current.source}`}>
              {current.source === 'lx' ? (current.platform || '落雪').toUpperCase() : current.source === 'qq' ? 'QQ 音乐' : current.source === 'netease' ? '网易云音乐' : current.source === 'qishui' ? '汽水音乐' : '本地音乐'}
            </span>}
            <span className="stage-counter">{!current ? '尚未播放' : isPlaying ? '正在播放' : '已暂停'}</span>
          </div>
          <h1 className="stage-title" title={meta.title}>{meta.title}</h1>
          <div className="stage-artist">{meta.artist}</div>

          <div className="stage-lyric-head">
            <span>歌词{lyricOverride && <em className="lyric-manual-tag" title={lyricOverride.label}>手动</em>}</span>
            {/* P2-13：换歌词（手动搜索 / 加载本地 lrc） */}
            <button className="lyric-tool-btn" onClick={() => { setLyricMsg(''); setLyricSearchKw(current ? `${current.title} ${current.artist || ''}`.trim() : ''); setLyricCandidates([]); setShowLyricDialog(true) }} title="手动搜索歌词 / 加载本地歌词">换歌词</button>
            {/* 时间校准已搬到播放条常驻（App.jsx 的 .bar-calib），这里不再重复 */}
          </div>
          <div className="stage-lyrics" ref={lyricRef}>
            {lyrics.length > 0
              ? lyrics.map((l, i) => (
                <div key={i} className={`lyric-line ${i === currentLyricIndex ? 'active' : ''}`}
                  role="button"
                  /* 只让"当前这句"进 Tab 顺序：歌词动辄几十行，全给 tabIndex=0 会变成一串 Tab 陷阱 */
                  tabIndex={i === currentLyricIndex ? 0 : -1}
                  aria-current={i === currentLyricIndex ? 'true' : undefined}
                  onClick={() => seekLine(l)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); seekLine(l) }
                  }}>
                    <span className="lyric-text">{l.text}</span>
                    {l.trans && <span className="lyric-trans">{l.trans}</span>}
                  </div>
                ))
              : <div className="stage-lyrics-empty">
                  <span>♪</span>
                  <p>暂无歌词</p>
                  <small>可点上方「换歌词」搜索或加载本地 .lrc</small>
                </div>}
          </div>
        </div>
      </div>
    </div>
  )
}
