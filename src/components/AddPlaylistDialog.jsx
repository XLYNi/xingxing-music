/*
 * 加入歌单弹层
 * 纯展示：歌单列表与回调都由调用方传入，弹层自己不读 store。
 */
import ModalMask from './ModalMask.jsx'
import ModalHead from './ModalHead.jsx'

/** @typedef {import('../types/models').Playlist} Playlist */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {{ current: HTMLDivElement | null }} DivRef */
/** @typedef {{
 *   addToPlaylistFor: Track[],
 *   addPlaylistRef: DivRef,
 *   onClose: () => void,
 *   myPlaylists: Playlist[],
 *   addTracksToPlaylist: (id: string, tracks: Track[]) => void,
 *   onCreatePlaylist: () => void,
 * }} AddPlaylistDialogProps */

/** @param {AddPlaylistDialogProps} props */
export default function AddPlaylistDialog({
  addToPlaylistFor,
  addPlaylistRef,
  onClose,
  myPlaylists,
  addTracksToPlaylist,
  onCreatePlaylist,
}) {
  return (
    <ModalMask onClose={onClose}>
      <div
        ref={addPlaylistRef}
        className="login-modal pl-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="加入歌单"
      >
        <ModalHead title="加入歌单" onClose={onClose} />
        <div className="pl-dialog-body">
          {myPlaylists.length === 0 ? (
            <div className="pl-empty">还没有歌单，请先新建一个</div>
          ) : (
            <div className="pl-pick-list">
              {myPlaylists.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  className="pl-pick"
                  onClick={() => {
                    addTracksToPlaylist(p.id, addToPlaylistFor)
                    onClose()
                  }}
                >
                  <span>{p.name}</span>
                  <span className="pl-pick-count">{p.tracks.length} 首</span>
                </button>
              ))}
            </div>
          )}
          <div className="pl-dialog-actions">
            <button type="button" className="soft-btn" onClick={onClose}>
              取消
            </button>
            <button type="button" className="soft-btn primary" onClick={onCreatePlaylist}>
              ＋ 新建歌单
            </button>
          </div>
        </div>
      </div>
    </ModalMask>
  )
}
