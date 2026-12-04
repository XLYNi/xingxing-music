/*
 * 音频出口。
 *
 * 播放器只有一根 <audio>，且必须随 EQ 拆线次数整体重建：Web Audio 的
 * createMediaElementSource 会永久接管元素，disconnect 也回不到原生输出，
 * 只能换一个全新元素。重建由调用方的 key（audio.epoch）驱动，本组件不持有
 * 任何播放逻辑，只负责把元素挂进 DOM 并把 ref 交回去。
 *
 * 纯音乐播放器没有、也不可能有字幕轨，media-has-caption 的适用前提不成立。
 * 该规则只对本文件关闭（见 eslint.config.js），其余文件仍受它约束。
 */

/**
 * @param {{ audioRef: import('react').RefObject<HTMLAudioElement | null> }} props
 */
export default function AudioOutlet({ audioRef }) {
  return <audio ref={audioRef} preload="metadata" />
}
