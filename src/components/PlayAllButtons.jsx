/* 列表页头部的「播放全部 / 随机播放全部 / 下载全部」按钮 */
import Icon from '../ui/Icon.jsx'
import { useDownload } from '../ui/AppContexts.jsx'

/**
 * @typedef {Object} PlayAllButtonsProps
 * @property {import('../types/models').Track[]} tracks
 * @property {(tracks: import('../types/models').Track[]) => void} onPlayAll
 * @property {(tracks: import('../types/models').Track[]) => void} onShuffleAll
 */

/** @param {PlayAllButtonsProps} props */
export default function PlayAllButtons({ tracks, onPlayAll, onShuffleAll }) {
  const { downloadTracks } = useDownload()
  if (!tracks?.length) return null
  const canDownload = tracks.some((track) => track?.source && track.source !== 'local')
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
      {canDownload ? (
        <button type="button" className="soft-btn" onClick={() => downloadTracks(tracks)}>
          <Icon name="download" size={14} />
          下载全部
        </button>
      ) : null}
    </>
  )
}
