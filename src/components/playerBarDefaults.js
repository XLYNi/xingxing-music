/*
 * PlayerBar 的默认 props 与音质档位表
 *
 * 播放条在 Stage/浮层里可能被只挂一部分 props 地渲染；默认值让解构永不落空。
 * 音质档位表按音源索引，纯数据，不依赖 React。
 */
import { PLAY_MODES } from '../lib/trackUtils.js'
import { AUDIO_QUALITY_OPTIONS, AUDIO_QUALITY_SOURCE_NAMES } from '../lib/audioQuality.ts'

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
export const noop = () => {}
/** @type {import('react').Dispatch<import('react').SetStateAction<boolean>>} */
const noopSetBoolean = () => {}
/** @type {import('react').Dispatch<import('react').SetStateAction<number>>} */
const noopSetNumber = () => {}

/** @type {PlayerTrackGroup} */
export const EMPTY_TRACK = {
  current: null,
  nextUp: null,
  meta: { title: '尚未播放', artist: '选择一首音乐开始', image: null },
  isBuffering: false,
  liked: false,
}
/** @type {PlayerTransportGroup} */
export const EMPTY_TRANSPORT = {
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
export const EMPTY_MODE = { playMode: 'order', setPlayMode: noop, audioQuality: {} }
/** @type {PlayerVolumeGroup} */
export const EMPTY_VOLUME = {
  muted: false,
  setMuted: noopSetBoolean,
  volume: 0.8,
  setVolume: noop,
}
/** @type {PlayerLyricsGroup} */
export const EMPTY_LYRICS = {
  lyricOffset: 0,
  setLyricOffset: noopSetNumber,
  desktopLyrics: false,
  setDesktopLyrics: noopSetBoolean,
}
/** @type {PlayerSettingsGroup} */
export const EMPTY_SETTINGS = {
  showPlayerSettings: false,
  openPlayerSettings: noop,
  closePlayerSettings: noop,
  psBtnRef: { current: null },
}

// 没有音源时复用一个空数组：每次渲染新建 [] 会让下面查体积的 effect 依赖每帧都变。
/** @type {readonly AudioQualityOption[]} */
export const NO_QUALITY_ITEMS = []
/** @type {Record<string, readonly AudioQualityOption[]>} */
export const QUALITY_BY_SOURCE = /** @type {Record<string, readonly AudioQualityOption[]>} */ (
  AUDIO_QUALITY_OPTIONS
)
/** @type {Record<string, string>} */
export const QUALITY_SOURCE_NAMES = /** @type {Record<string, string>} */ (AUDIO_QUALITY_SOURCE_NAMES)
/** @type {Record<string, { icon: string, label: string, next: string, hint: string }>} */
export const PLAY_MODE_MAP = PLAY_MODES
