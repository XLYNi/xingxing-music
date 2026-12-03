/* 底部播放条（原 App.jsx 内联 JSX 原样搬出，逻辑零改动）。抽出来的唯一目的是让 App 的渲染函数回到"只管布局"，条里的绑定全部通过 props 注入，React 侧行为与搬家前一致。 */
import Icon from '../ui/Icon.jsx'
import Glass from '../ui/Glass.jsx'
import LiquidSlider from '../ui/LiquidSlider.jsx'
import ProgressBar from './ProgressBar.jsx'
import QualityMenu from './QualityMenu.jsx'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ElectronAPI, PLAY_MODES } from '../lib/trackUtils.js'
import { AUDIO_QUALITY_OPTIONS, AUDIO_QUALITY_SOURCE_NAMES, audioQualityLabel } from '../lib/audioQuality.ts'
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

const noop = () => {}
/** @type {import('react').Dispatch<import('react').SetStateAction<boolean>>} */
const noopSetBoolean = () => {}
/** @type {import('react').Dispatch<import('react').SetStateAction<number>>} */
const noopSetNumber = () => {}

/** @type {PlayerTrackGroup} */
const EMPTY_TRACK = {
  current: null,
  nextUp: null,
  meta: { title: '尚未播放', artist: '选择一首音乐开始', image: null },
  isBuffering: false,
  liked: false,
}
/** @type {PlayerTransportGroup} */
const EMPTY_TRANSPORT = {
  view: 'main',
  toggleStage: noop,
  prevTrack: noop,
  togglePlay: noop,
  isPlaying: false,
  nextTrack: noop,
  duration: 0,
  seekingRef: { current: false },
  seek: noop,
}
/** @type {PlayerModeGroup} */
const EMPTY_MODE = { playMode: 'order', setPlayMode: noop, audioQuality: {} }
/** @type {PlayerVolumeGroup} */
const EMPTY_VOLUME = {
  muted: false,
  setMuted: noopSetBoolean,
  volume: 0.8,
  setVolume: noop,
}
/** @type {PlayerLyricsGroup} */
const EMPTY_LYRICS = {
  lyricOffset: 0,
  setLyricOffset: noopSetNumber,
  desktopLyrics: false,
  setDesktopLyrics: noopSetBoolean,
}
/** @type {PlayerSettingsGroup} */
const EMPTY_SETTINGS = {
  showPlayerSettings: false,
  openPlayerSettings: noop,
  closePlayerSettings: noop,
  psBtnRef: { current: null },
}

// 没有音源时复用一个空数组：每次渲染新建 [] 会让下面查体积的 effect 依赖每帧都变。
/** @type {readonly AudioQualityOption[]} */
const NO_QUALITY_ITEMS = []
/** @type {Record<string, readonly AudioQualityOption[]>} */
const QUALITY_BY_SOURCE = /** @type {Record<string, readonly AudioQualityOption[]>} */ (AUDIO_QUALITY_OPTIONS)
/** @type {Record<string, string>} */
const QUALITY_SOURCE_NAMES = /** @type {Record<string, string>} */ (AUDIO_QUALITY_SOURCE_NAMES)
/** @type {Record<string, { icon: string, label: string, next: string, hint: string }>} */
const PLAY_MODE_MAP = PLAY_MODES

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
  /* 音质菜单每档的实际文件体积。打开菜单才去查（主进程按档位取播放地址 + HEAD），关掉或换歌立刻作废；带 token 防止慢请求把上一首的大小糊到这一首上。 */
  const [qualitySizes, setQualitySizes] = useState(
    /** @type {Record<string, { bytes?: number }> | null} */ (null),
  )
  const [qualitySizesLoading, setQualitySizesLoading] = useState(false)
  const qualitySizesToken = useRef(0)
  useEffect(() => {
    if (!qualityOpen || !qualitySource || qualityItems.length < 2) {
      qualitySizesToken.current++
      setQualitySizes(null)
      setQualitySizesLoading(false)
      return
    }
    const api = ElectronAPI()
    if (!api?.audioQualitySizes) {
      setQualitySizes(null)
      setQualitySizesLoading(false)
      return
    }
    const token = ++qualitySizesToken.current
    setQualitySizes(null)
    setQualitySizesLoading(true)
    api
      .audioQualitySizes({
        source: qualitySource,
        track: current,
        qualities: qualityItems.map((item) => item.value),
      })
      .then((/** @type {{ ok?: boolean, sizes?: Record<string, { bytes?: number }> }} */ res) => {
        if (token !== qualitySizesToken.current) return
        setQualitySizes(res?.ok ? res.sizes || {} : null)
      })
      .catch(() => {
        if (token === qualitySizesToken.current) setQualitySizes(null)
      })
      .finally(() => {
        if (token === qualitySizesToken.current) setQualitySizesLoading(false)
      })
  }, [qualityOpen, qualitySource, current, qualityItems])
  // 其它浮层打开时收起音质菜单；音质菜单自身不进入 App 的 overlayOpen 状态。
  useEffect(() => {
    const closeQuality = () => setQualityOpen(false)
    window.addEventListener('xingxing-overlay-open', closeQuality)
    return () => window.removeEventListener('xingxing-overlay-open', closeQuality)
  }, [])
  /* 拖动音量时先在本组件内预览 + 直接改 audio.volume，松手/停止输入才提交到 App 状态，避免整棵 App 每帧重渲染。 */
  const [volPreview, setVolPreview] = useState(/** @type {number | null} */ (null))
  const volPreviewRef = useRef(/** @type {number | null} */ (null))
  const volPressingRef = useRef(false)
  const volCommitTimer = useRef(0)
  /** @param {number | null} v */
  const commitVolume = (v) => {
    if (v == null) return
    // 入口处一次性夹紧，后续不再靠 effect 二次 setState 修正。
    const nv = Math.max(0, Math.min(1, Number(v) || 0))
    volPreviewRef.current = null
    setVolPreview(null)
    setVolume(nv)
    // 拖到 0 仍应保持静音；只有真正有音量才解除静音。
    if (nv > 0) setMuted(false)
  }
  /** @param {number} v */
  const changeVolume = (v) => {
    const nv = Math.max(0, Math.min(1, Number(v) || 0))
    volPreviewRef.current = nv
    setVolPreview(nv)
    onVolumePreview?.(nv)
    clearTimeout(volCommitTimer.current)
    // 按住滑杆超过 180ms 不能提前提交：那会在用户还没松手时解除静音/写状态。
    if (!volPressingRef.current) {
      volCommitTimer.current = setTimeout(() => commitVolume(volPreviewRef.current), 180)
    }
  }
  useEffect(
    () => () => {
      // 卸载/关窗只清定时器；此时再 setVolume/setMuted 属于“卸载后更新父状态”，
      // 最后一次拖动在 pointerup/change 已提交，未提交的预览值直接丢弃。
      clearTimeout(volCommitTimer.current)
    },
    [],
  )
  const shownVolume = volPreview ?? (muted ? 0 : volume)

  useEffect(() => {
    setQualityOpen(false)
  }, [current?.key, current?.source])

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

  /*
   * 控制栏整块玻璃的面高光：和侧栏一样，只写同一张功能玻璃上的
   * --bar-hx / --bar-hy，不新增元素、不加 backdrop-filter、不叠第二层玻璃。指针在条内跟着走；离开回中心，避免高光停在旧位置。
   */
  /* 条内高光只需要相对条本身的坐标，几何在 pointerenter 时量一次即可，避免每个 pointermove 都 getBoundingClientRect 触发同步布局。 */
  const barRectRef = useRef(/** @type {DOMRect | null} */ (null))
  // 窗口大小变化后旧的条几何已经失效，下一次 pointermove 重新量。
  useEffect(() => {
    const onResize = () => {
      barRectRef.current = null
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  const barLightFrameRef = useRef(0)
  /** @param {import('react').PointerEvent<HTMLElement>} e */
  const resetBarLight = (e) => {
    cancelAnimationFrame(barLightFrameRef.current)
    const bar = e.currentTarget
    bar.style.setProperty('--bar-hx', '50%')
    bar.style.setProperty('--bar-hy', '50%')
  }
  /** @param {import('react').PointerEvent<HTMLElement>} e */
  const updateBarLight = (e) => {
    const bar = e.currentTarget
    const r = barRectRef.current || bar.getBoundingClientRect()
    const x = e.clientX - r.left
    const y = e.clientY - r.top
    // pointermove 频率可达 1000Hz；每帧最多写一次 CSS 变量，避免拖动时样式重算排队。
    cancelAnimationFrame(barLightFrameRef.current)
    barLightFrameRef.current = requestAnimationFrame(() => {
      if (x < 0 || y < 0 || x > r.width || y > r.height) {
        bar.style.setProperty('--bar-hx', '50%')
        bar.style.setProperty('--bar-hy', '50%')
        return
      }
      bar.style.setProperty('--bar-hx', ((x / r.width) * 100).toFixed(1) + '%')
      bar.style.setProperty('--bar-hy', ((y / r.height) * 100).toFixed(1) + '%')
    })
  }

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
            常驻在条上，不用先进浮层才能调 */}
        <div
          className={`bar-calib ${lyricOffset !== 0 ? 'dirty' : ''}`}
          title={`歌词时间校准：正数=歌词提前，负数=歌词延后（±${LYRIC_OFFSET_LIMIT}s，每下 0.5s）`}
        >
          <button
            type="button"
            title="歌词延后 0.5 秒"
            aria-label="歌词延后"
            onClick={() => setLyricOffset((/** @type {number} */ v) => stepLyricOffset(v, -0.5))}
          >
            −
          </button>
          {/* -0 会从 Math.round((x-0.5)*10)/10 和浮点运算里溜进来，
              直接 toFixed 会显示成 "-0.0s"；这里先归零再格式化。 */}
          <span className="val">{lyricOffsetText}</span>
          <button
            type="button"
            title="歌词提前 0.5 秒"
            aria-label="歌词提前"
            onClick={() => setLyricOffset((/** @type {number} */ v) => stepLyricOffset(v, 0.5))}
          >
            +
          </button>
          <button
            type="button"
            className="reset"
            title="重置偏移"
            aria-label="重置偏移"
            onClick={() => setLyricOffset(0)}
          >
            ↺
          </button>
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
          <span className="bar-word" aria-hidden="true">
            词
          </span>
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
