/* 底部播放条（原 App.jsx 内联 JSX 原样搬出，逻辑零改动）。抽出来的唯一目的是让 App 的渲染函数回到"只管布局"，条里的绑定全部通过 props 注入，React 侧行为与搬家前一致。 */
import Icon from '../ui/Icon.jsx'
import Glass from '../ui/Glass.jsx'
import LiquidSlider from '../ui/LiquidSlider.jsx'
import ProgressBar from './ProgressBar.jsx'
import QualityMenu from './QualityMenu.jsx'
import { useCallback, useEffect, useRef, useState } from 'react'
import { audioQualityLabel } from '../lib/audioQuality.ts'
import { ElectronAPI } from '../lib/trackUtils.js'
import {
  EMPTY_LYRICS,
  EMPTY_MODE,
  EMPTY_SETTINGS,
  EMPTY_TRACK,
  EMPTY_TRANSPORT,
  EMPTY_VOLUME,
  NO_QUALITY_ITEMS,
  PLAY_MODE_MAP,
  QUALITY_BY_SOURCE,
  QUALITY_SOURCE_NAMES,
} from './playerBarDefaults.js'
import useQualitySizes from '../hooks/useQualitySizes.js'
import useVolumePreview from '../hooks/useVolumePreview.js'
import useBarLight from '../hooks/useBarLight.js'
import { LYRIC_OFFSET_LIMIT, stepLyricOffset } from '../lib/lyricsOffset.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../lib/audioQuality.ts').AudioQualityOption} AudioQualityOption */
/** @typedef {import('../lib/audioQuality.ts').AudioSource} AudioSource */

/** @typedef {Object} PlayerTrackGroup
 * @property {Track | null} [current]
 * @property {{ track: Track | null, label: string } | null} [nextUp]
 * @property {{ title: string, artist: string, image?: string | null }} meta
 * @property {(event: import('react').SyntheticEvent<HTMLImageElement>) => void} [onImgError]
 * @property {boolean} [isBuffering]
 * @property {boolean} [liked]
 * @property {() => void} [onToggleLike]
 */

/** @typedef {Object} PlayerTransportGroup
 * @property {string} view
 * @property {() => void} toggleStage
 * @property {() => void} prevTrack
 * @property {() => void} togglePlay
 * @property {boolean} isPlaying
 * @property {() => void} nextTrack
 * @property {number} duration
 * @property {{ current: boolean }} seekingRef
 * @property {(value: number) => void} seek
 */

/** @typedef {Object} PlayerModeGroup
 * @property {string} playMode
 * @property {(value: string) => void} setPlayMode
 * @property {Partial<Record<AudioSource, string>>} audioQuality
 * @property {(source: string, value: string) => void} [onChangeQuality]
 */

/** @typedef {Object} PlayerVolumeGroup
 * @property {boolean} muted
 * @property {import('react').Dispatch<import('react').SetStateAction<boolean>>} setMuted
 * @property {number} volume
 * @property {(value: number) => void} setVolume
 * @property {(value: number) => void} [onVolumePreview]
 * @property {import('react').ReactNode} [volHint]
 */

/** @typedef {Object} PlayerLyricsGroup
 * @property {number} lyricOffset
 * @property {import('react').Dispatch<import('react').SetStateAction<number>>} setLyricOffset
 * @property {boolean} desktopLyrics
 * @property {import('react').Dispatch<import('react').SetStateAction<boolean>>} setDesktopLyrics
 */

/** @typedef {Object} PlayerSettingsGroup
 * @property {boolean} showPlayerSettings
 * @property {() => void} openPlayerSettings
 * @property {() => void} closePlayerSettings
 * @property {import('react').Ref<HTMLButtonElement>} psBtnRef
 */

/**
 * @typedef {Object} PlayerBarProps
 * @property {Partial<PlayerTrackGroup>} [track]
 * @property {Partial<PlayerTransportGroup>} [transport]
 * @property {Partial<PlayerModeGroup>} [playbackMode]
 * @property {Partial<PlayerVolumeGroup>} [volumeControl]
 * @property {Partial<PlayerLyricsGroup>} [lyrics]
 * @property {Partial<PlayerSettingsGroup>} [settings]
 * @property {import('react').Ref<HTMLElement>} [barRef]
 */

/** @param {PlayerBarProps} props */
export default function PlayerBar({
  track,
  transport,
  playbackMode,
  volumeControl,
  lyrics,
  settings,
  barRef,
}) {
  const trackProps = { ...EMPTY_TRACK, ...track }
  const transportProps = { ...EMPTY_TRANSPORT, ...transport }
  const modeProps = { ...EMPTY_MODE, ...playbackMode }
  const volumeProps = { ...EMPTY_VOLUME, ...volumeControl }
  const lyricsProps = { ...EMPTY_LYRICS, ...lyrics }
  const settingsProps = { ...EMPTY_SETTINGS, ...settings }
  const { current, nextUp, meta, onImgError, isBuffering, liked, onToggleLike } = trackProps
  const { view, toggleStage, prevTrack, togglePlay, isPlaying, nextTrack, duration, seekingRef, seek } =
    transportProps
  const { playMode, setPlayMode, audioQuality, onChangeQuality } = modeProps
  const { muted, setMuted, volume, setVolume, onVolumePreview, volHint } = volumeProps
  const { lyricOffset, setLyricOffset, desktopLyrics, setDesktopLyrics } = lyricsProps
  const { showPlayerSettings, openPlayerSettings, closePlayerSettings, psBtnRef } = settingsProps

  /** @type {AudioSource | ''} */
  const qualitySource =
    current?.source && QUALITY_BY_SOURCE[current.source] ? /** @type {AudioSource} */ (current.source) : ''
  const qualityItems = qualitySource ? QUALITY_BY_SOURCE[qualitySource] : NO_QUALITY_ITEMS
  const qualityValue = qualitySource ? audioQuality?.[qualitySource] || '' : ''
  const qualityText = qualitySource ? audioQualityLabel(qualitySource, qualityValue, { short: true }) : ''
  const qualitySourceName = qualitySource ? QUALITY_SOURCE_NAMES[qualitySource] || '' : ''
  // 持久化值可能损坏或来自旧版本，PLAY_MODES[playMode] 为 undefined 时
  // 会让整条控制栏崩溃，这里回退到顺序播放。
  const safePlayMode = PLAY_MODE_MAP[playMode] ? playMode : 'order'
  const playModeInfo = PLAY_MODE_MAP[safePlayMode] || PLAY_MODE_MAP.order
  const offsetValue = Math.abs(lyricOffset) < 0.05 ? 0 : lyricOffset
  const lyricOffsetText = `${offsetValue > 0 ? '+' : ''}${offsetValue.toFixed(1)}s`
  const qualityRef = useRef(/** @type {HTMLButtonElement | null} */ (null))
  const [qualityOpen, setQualityOpen] = useState(false)
  // 稳定引用：PlayerBar 每次歌词换句都重渲染，内联 onClose 会让菜单反复重装
  // document 监听与 focus timer，键盘导航被重置。
  const closeQualityMenu = useCallback(() => setQualityOpen(false), [])
  const { qualitySizes, qualitySizesLoading } = useQualitySizes({
    qualityOpen,
    qualitySource,
    qualityItems,
    current,
    setQualityOpen,
  })
  /* 音质菜单每档的实际文件体积。打开菜单才去查（主进程按档位取播放地址 + HEAD），关掉或换歌立刻作废；带 token 防止慢请求把上一首的大小糊到这一首上。 */
  /* 拖动音量时先在本组件内预览 + 直接改 audio.volume，松手/停止输入才提交到 App 状态，避免整棵 App 每帧重渲染。 */

  useEffect(() => {
    setQualityOpen(false)
  }, [current?.key, current?.source])
  const { shownVolume, changeVolume, commitVolume, volPressingRef, volPreviewRef, volCommitTimer } =
    useVolumePreview({
      volume,
      muted,
      setVolume,
      setMuted,
      onVolumePreview,
    })

  /** @param {string} value */
  const chooseQuality = (value) => {
    setQualityOpen(false)
    onChangeQuality?.(qualitySource, value)
    requestAnimationFrame(() => {
      // 菜单可能在下一帧前已被卸载，取 ref 后必须再确认仍挂在文档里。
      const el = qualityRef.current
      if (el?.isConnected) el.focus?.()
    })
  }

  const { barRectRef, resetBarLight, updateBarLight } = useBarLight()

  return (
    <footer
      className="playerbar"
      data-modal-keep
      ref={barRef}
      onPointerEnter={(e) => {
        barRectRef.current = e.currentTarget.getBoundingClientRect()
      }}
      onPointerMove={updateBarLight}
      onPointerLeave={resetBarLight}
    >
      {/* 播放条同为功能层：只做边缘折射，diffuse 保持 0，不再给整条加磨砂；
          rim 是 1.5px 贴边环，角度由 Glass.jsx 跟着指针写，不是第二块玻璃。 */}
      <Glass diffuse={0} rim />
      <div className="bar-info">
        <button
          type="button"
          className="bar-cover-btn"
          onClick={() => current && toggleStage()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              // 拦在这里，别让同一次按键再冒泡到全局快捷键（否则会同时切播放态）
              e.stopPropagation()
              if (current) toggleStage()
            }
          }}
          tabIndex={current ? 0 : -1}
          aria-label={current ? (view === 'stage' ? '收起正在播放' : '打开正在播放') : '还没有播放任何歌曲'}
          title={
            current
              ? `${view === 'stage' ? '收起' : '打开'}正在播放${nextUp?.track ? ' · 下一首：' + nextUp.track.title : ''}`
              : '还没有播放任何歌曲'
          }
        >
          {meta.image ? (
            <img className="bar-cover" src={meta.image} alt="" onError={onImgError} />
          ) : (
            <span className="bar-cover bar-cover-ph">
              <Icon name="music" size={18} />
            </span>
          )}
        </button>
        <div className="bar-text">
          {/* 标题/歌手只做信息展示，不承担打开播放页的交互；唯一入口是左侧封面按钮。 */}
          <span className="bar-title-row">
            <span className="bar-title">{meta.title}</span>
            {isBuffering && (
              <span className="bar-buffering" title="正在获取播放地址与缓冲">
                取流中…
              </span>
            )}
          </span>
          <span className="bar-artist">{meta.artist}</span>
        </div>
        {current?.key && (
          <button
            type="button"
            className={`bar-like ${liked ? 'is-liked' : ''}`}
            onClick={onToggleLike}
            title={liked ? '从「我的喜欢」移除' : '加入「我的喜欢」'}
            aria-label={liked ? '从我的喜欢移除' : '加入我的喜欢'}
            aria-pressed={liked}
          >
            <Icon name="heart" size={19} filled={liked} />
          </button>
        )}
      </div>
      <QualityMenu
        anchorRef={qualityRef}
        open={qualityOpen}
        sourceName={qualitySourceName}
        items={qualityItems}
        value={qualityValue}
        sizes={qualitySizes}
        sizesLoading={qualitySizesLoading}
        onSelect={chooseQuality}
        onClose={closeQualityMenu}
      />
      <div className="bar-center">
        <div className="controls">
          {/* 播放模式回到走带左侧：只把这一枚绝对定位到上一曲左边，
              中间三枚仍是原尺寸并保持居中，播放键不会被整组带偏。 */}
          <button
            type="button"
            className={`bar-icon-btn bar-mode-btn ${safePlayMode !== 'order' ? 'on' : ''}`}
            onClick={() => setPlayMode(playModeInfo.next)}
            title={`${playModeInfo.label}（点击切换）`}
            aria-label={`播放模式：${playModeInfo.label}`}
          >
            <Icon name={playModeInfo.icon} size={18} />
          </button>
          <button type="button" onClick={prevTrack} title="上一曲（←）" aria-label="上一曲">
            <Icon name="prev" size={24} />
          </button>
          <button
            type="button"
            className="play-btn"
            onClick={togglePlay}
            title="播放/暂停（空格）"
            aria-label={isPlaying ? '暂停' : '播放'}
          >
            <Icon name={isPlaying ? 'pause' : 'play'} size={26} />
          </button>
          <button type="button" onClick={() => nextTrack()} title="下一曲（→）" aria-label="下一曲">
            <Icon name="next" size={24} />
          </button>
        </div>
        <div className={`bar-progress ${!duration ? 'no-duration' : ''}`}>
          <ProgressBar duration={duration} seekingRef={seekingRef} onSeek={seek} />
        </div>
      </div>
      <div className="bar-tools">
        {qualitySource && qualityItems.length > 1 && (
          <button
            ref={qualityRef}
            type="button"
            className={`bar-quality ${qualityOpen ? 'is-open' : ''}`}
            onClick={() => setQualityOpen((v) => !v)}
            title={`音质：${audioQualityLabel(qualitySource, qualityValue)}（${qualitySourceName}）`}
            aria-label={`音质：${audioQualityLabel(qualitySource, qualityValue)}`}
            aria-haspopup="menu"
            aria-expanded={qualityOpen}
          >
            <span>{qualityText}</span>
            <Icon name="chevronDown" size={9} />
          </button>
        )}
        {qualitySource && qualityItems.length === 1 && (
          <span className="bar-quality is-static" title={`${qualitySourceName}当前只提供标准音质`}>
            {qualityText}
          </span>
        )}
        <div className="bar-volume">
          <button
            type="button"
            onClick={() => setMuted((/** @type {boolean} */ v) => !v)}
            title="静音"
            aria-label={muted ? '取消静音' : '静音'}
          >
            <Icon
              name={
                muted || shownVolume === 0 ? 'volumeMute' : shownVolume < 0.5 ? 'volumeLow' : 'volumeHigh'
              }
              size={17}
            />
          </button>
          <LiquidSlider
            className="bar-vol"
            value={shownVolume}
            min={0}
            max={1}
            step={0.01}
            onChange={changeVolume}
            onPressChange={(pressedNow) => {
              volPressingRef.current = pressedNow
              if (pressedNow) {
                clearTimeout(volCommitTimer.current)
                return
              }
              clearTimeout(volCommitTimer.current)
              commitVolume(volPreviewRef.current)
            }}
            ariaLabel="音量"
            ariaValueText={`${Math.round(shownVolume * 100)}%`}
          />
        </div>
        {/* 歌词时间校准从浮层搬到这里：− 0.0s +（点一下 ±0.5s，非 0 时右侧出现 ↺ 重置）
            常驻在条上，不用先进浮层才能调。
            三个字形都走 CSS 伪元素而不是文本节点：字形是装饰，语义全由 aria-label 承担；
            留文本节点会让 2.5.3 的「可见文字必须包含在可访问名里」在字形按钮上无解。 */}
        <div
          className={`bar-calib ${lyricOffset !== 0 ? 'dirty' : ''}`}
          title={`歌词时间校准：正数=歌词提前，负数=歌词延后（±${LYRIC_OFFSET_LIMIT}s，每下 0.5s）`}
        >
          <button
            type="button"
            className="calib-down"
            title="歌词延后 0.5 秒"
            aria-label="歌词延后"
            onClick={() => setLyricOffset((/** @type {number} */ v) => stepLyricOffset(v, -0.5))}
          />
          {/* -0 会从 Math.round((x-0.5)*10)/10 和浮点运算里溜进来，
              直接 toFixed 会显示成 "-0.0s"；这里先归零再格式化。 */}
          <span className="val">{lyricOffsetText}</span>
          <button
            type="button"
            className="calib-up"
            title="歌词提前 0.5 秒"
            aria-label="歌词提前"
            onClick={() => setLyricOffset((/** @type {number} */ v) => stepLyricOffset(v, 0.5))}
          />
          <button
            type="button"
            className="reset"
            title="重置偏移"
            aria-label="重置偏移"
            onClick={() => setLyricOffset(0)}
          />
        </div>
        <button
          type="button"
          className={`bar-icon-btn bar-lyric-btn ${desktopLyrics ? 'on' : ''}`}
          onClick={async () => {
            const api = ElectronAPI()
            if (!api?.desktopLyricsOpen || !api?.desktopLyricsClose) return
            try {
              if (desktopLyrics) {
                const ok = await api.desktopLyricsClose()
                // 只有主进程确认关闭才改 UI；false 表示拒绝/失败，不能假装关了。
                if (ok === true) setDesktopLyrics(false)
              } else {
                const ok = await api.desktopLyricsOpen()
                // 必须显式判断 ok === true；ok !== false 会把 undefined 或失败当成成功，
                // 按钮亮着窗口却没开。
                if (ok === true) setDesktopLyrics(true)
              }
            } catch (_) {
              /* 主进程窗口已销毁时保持原状态，由 onHidden 事件兜底 */
            }
          }}
          title={desktopLyrics ? '关闭桌面歌词' : '开启桌面歌词'}
          aria-label="桌面歌词"
        >
          <span className="bar-word" aria-hidden="true" />
        </button>
        <button
          type="button"
          ref={psBtnRef}
          className={`bar-icon-btn ${showPlayerSettings ? 'on' : ''}`}
          onClick={() => (showPlayerSettings ? closePlayerSettings() : openPlayerSettings())}
          title="播放设置（倍速 / 睡眠定时 / 均衡器）"
          aria-label="播放设置"
        >
          <Icon name="settings" size={18} />
        </button>
      </div>
      <span className="sr-only" role="status" aria-live="polite">
        {volHint}
      </span>
    </footer>
  )
}
