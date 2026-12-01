/* 列表页头部的「播放全部 / 随机播放全部」两颗按钮（ */
import Icon from '../ui/Icon.jsx'

export default function PlayAllButtons({ tracks, onPlayAll, onShuffleAll }) {
  if (!tracks?.length) return null
  return (
    <>
      <button type="button" className="soft-btn primary" onClick={() => onPlayAll(tracks)}>
        <Icon name="play" size={14} />
        播放全部
      </button>
      <button type="button" className="soft-btn" onClick={() => onShuffleAll(tracks)}>
        <Icon name="shuffle" size={14} />
        随机播放
      </button>
    </>
  )
}
