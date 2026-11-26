/* 底部播放条（原 App.jsx 内联 JSX 原样搬出，逻辑零改动）。
   抽出来的唯一目的是让 App 的渲染函数回到"只管布局"，
   条里的绑定全部通过 props 注入，React 侧行为与搬家前一致。 */
import Icon from '../ui/Icon.jsx'
import Glass from '../ui/Glass.jsx'
import LiquidSlider from '../ui/LiquidSlider.jsx'
import ProgressBar from './ProgressBar.jsx'
import { ElectronAPI, PLAY_MODES } from '../lib/trackUtils.js'

export default function PlayerBar(p) {
  const {
    current, toggleStage, view, nextUp, meta, onImgError, isBuffering,
    prevTrack, togglePlay, isPlaying, nextTrack,
    duration, seekingRef, seek,
    playMode, setPlayMode,
    muted, setMuted, volume, setVolume,
    lyricOffset, setLyricOffset,
    desktopLyrics, setDesktopLyrics,
    showPlayerSettings, openPlayerSettings, closePlayerSettings, psBtnRef,
    volHint,
  } = p

  return (
    <footer className="playerbar">
      {/* 播放条同为功能层：扩散 9px（条体较矮，比侧栏更轻）+ 折射。
          死参数 tint/tintAmt/dark 一并删除。 */}
      <Glass diffuse={9} />
      <div className="bar-info" onClick={() => current && toggleStage()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            // 拦在这里，别让同一次按键再冒泡到全局快捷键（否则会同时切播放态）
            e.stopPropagation()
            if (current) toggleStage()
          }
        }}
        tabIndex={current ? 0 : -1} role="button" aria-label={view === 'stage' ? '收起正在播放' : '打开正在播放'}
        title={current ? `${view === 'stage' ? '收起' : '打开'}正在播放${nextUp?.track ? ' · 下一首：' + nextUp.track.title : ''}` : '还没有播放任何歌曲'}>
        {meta.image
          ? <img className="bar-cover" src={meta.image} alt="" onError={onImgError} />
          : <span className="bar-cover bar-cover-ph"><Icon name="music" size={18} /></span>}
        <div className="bar-text">
          {/* N16-25：取流中徽标独立于标题，避免标题省略号把它一起截断 */}
          <div className="bar-title-row">
            <span className="bar-title">{meta.title}</span>
            {isBuffering && <span className="bar-buffering" title="正在获取播放地址与缓冲">取流中…</span>}
          </div>
          <div className="bar-artist">{meta.artist}</div>
        </div>
      </div>
      <div className="bar-center">
        <div className="controls">
          <button onClick={prevTrack} title="上一曲（←）" aria-label="上一曲"><Icon name="prev" size={24} /></button>
          <button className="play-btn" onClick={togglePlay} title="播放/暂停（空格）" aria-label={isPlaying ? '暂停' : '播放'}><Icon name={isPlaying ? 'pause' : 'play'} size={26} /></button>
          <button onClick={() => nextTrack()} title="下一曲（→）" aria-label="下一曲"><Icon name="next" size={24} /></button>
        </div>
        <div className={`bar-progress ${!duration ? 'no-duration' : ''}`}>
          <ProgressBar duration={duration} seekingRef={seekingRef} onSeek={seek} />
        </div>
      </div>
      <div className="bar-tools">
        {/* M7 分组：播放模式属于"设置类"而不是"走带"。它跟着右侧工具组走，
            不再钉在播放键左边把整组带偏 20 多像素。 */}
        <button className={`bar-icon-btn ${playMode !== 'order' ? 'on' : ''}`} onClick={() => setPlayMode(PLAY_MODES[playMode].next)}
          title={`${PLAY_MODES[playMode].label}（点击切换）`} aria-label={`播放模式：${PLAY_MODES[playMode].label}`}><Icon name={PLAY_MODES[playMode].icon} size={18} /></button>
        <div className="bar-volume">
          <button onClick={() => setMuted((v) => !v)} title="静音" aria-label={muted ? '取消静音' : '静音'}><Icon name={muted || volume === 0 ? 'volumeMute' : volume < 0.5 ? 'volumeLow' : 'volumeHigh'} size={17} /></button>
          <LiquidSlider
            className="bar-vol"
            value={muted ? 0 : volume}
            min={0}
            max={1}
            step={0.01}
            onChange={(v) => { setVolume(v); setMuted(false) }}
            ariaLabel="音量"
            ariaValueText={`${Math.round((muted ? 0 : volume) * 100)}%`}
          />
          {/* 滑杆两端各给一个图标：左端跟着实际音量走，右端是固定的"大"。iOS 的音量条就是这么读的，
              没有两端锚点，一条细轨在玻璃上会读成"装饰线"。 */}
          <Icon name="volumeHigh" size={14} className="vol-tail" />
        </div>
        {/* 歌词时间校准从浮层搬到这里：− 0.0s +（点一下 ±0.5s，非 0 时右侧出现 ↺ 重置）
            常驻在条上，不用先进浮层才能调 */}
        <div className={`bar-calib ${lyricOffset !== 0 ? 'dirty' : ''}`}
          title="歌词时间校准：负数=让歌词提前，正数=让歌词延后（每下 0.5s）">
          <button title="歌词提前 0.5 秒" aria-label="歌词提前" onClick={() => setLyricOffset((v) => Math.round((v - 0.5) * 10) / 10)}>−</button>
          {/* -0 会从 Math.round((x-0.5)*10)/10 和浮点运算里溜进来，
              直接 toFixed 会显示成 "-0.0s"；这里先归零再格式化。 */}
          <span className="val">{(() => { const v = Math.abs(lyricOffset) < 0.05 ? 0 : lyricOffset; return `${v > 0 ? '+' : ''}${v.toFixed(1)}s` })()}</span>
          <button title="歌词延后 0.5 秒" aria-label="歌词延后" onClick={() => setLyricOffset((v) => Math.round((v + 0.5) * 10) / 10)}>+</button>
          <button className="reset" title="重置偏移" aria-label="重置偏移" onClick={() => setLyricOffset(0)}>↺</button>
        </div>
        <span className="bar-div" aria-hidden="true" />
        <button className={`bar-icon-btn ${desktopLyrics ? 'on' : ''}`} onClick={() => {
          const api = ElectronAPI()
          if (desktopLyrics) { api?.desktopLyricsClose?.(); setDesktopLyrics(false) }
          else { api?.desktopLyricsOpen?.(); setDesktopLyrics(true) }
        }} title={desktopLyrics ? '关闭桌面歌词' : '开启桌面歌词'} aria-label="桌面歌词"><Icon name="lyrics" size={18} /></button>
        <button ref={psBtnRef} className={`bar-icon-btn ${showPlayerSettings ? 'on' : ''}`} onClick={() => (showPlayerSettings ? closePlayerSettings() : openPlayerSettings())} title="播放设置（倍速 / 睡眠定时 / 均衡器）" aria-label="播放设置"><Icon name="settings" size={18} /></button>
      </div>
      <span className="sr-only" role="status" aria-live="polite">{volHint}</span>
    </footer>
  )
}
