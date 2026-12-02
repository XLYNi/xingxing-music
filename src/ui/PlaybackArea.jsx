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

export default function PlaybackArea({ stage = {}, playerBar = {}, loginDialog = null, settings = {} }) {
  return (
    <>
      <StageLayer {...stage} />
      <PlayerBar {...playerBar} />
      {loginDialog}
      <PlayerSettingsPopover {...settings} />
    </>
  )
}
