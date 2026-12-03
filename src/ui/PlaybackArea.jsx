/*
 * 常驻播放区域：舞台浮层、播放条与播放设置弹层。
 *
 * 三者共享同一套播放/歌词/音量绑定，但各自只读取分组后的 props；
 * App 不再直接铺开 40 多个 PlayerBar 参数。组件本身不产生额外 DOM 包裹，
 * StageLayer/PlayerBar/PlayerSettingsPopover 的节点顺序与样式上下文保持不变。
 */
import StageLayer from '../components/StageLayer.jsx'
import PlayerBar from '../components/PlayerBar.jsx'
import PlayerSettingsPopover from '../components/PlayerSettingsPopover.jsx'

/**
 * @typedef {Object} PlaybackAreaProps
 * @property {import('react').ComponentProps<typeof StageLayer>} [stage]
 * @property {import('react').ComponentProps<typeof PlayerBar>} [playerBar]
 * @property {import('react').ReactNode} [loginDialog]
 * @property {import('react').ComponentProps<typeof PlayerSettingsPopover>} [settings]
 */

/** @param {PlaybackAreaProps} props */
export default function PlaybackArea({
  // 缺省空对象只用于组件独立渲染；AppShell 始终传完整 stage。
  stage = /** @type {import('react').ComponentProps<typeof StageLayer>} */ ({}),
  playerBar = {},
  loginDialog = null,
  settings = /** @type {import('react').ComponentProps<typeof PlayerSettingsPopover>} */ ({}),
}) {
  return (
    <>
      <StageLayer {...stage} />
      <PlayerBar {...playerBar} />
      {loginDialog}
      <PlayerSettingsPopover {...settings} />
    </>
  )
}
