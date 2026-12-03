/*
 * Player Context 的字段清单。
 *
 * 生产 Provider 与测试适配层共用同一份 key 列表，避免 Player 字段增删后
 * test/ui/playerProviders.jsx 的手工清单漂移。
 */
export const PLAYER_STATE_KEYS = [
  'audioRef',
  'current',
  'isPlaying',
  'playlist',
  'queueSelected',
  'queueSelectMode',
  'lyricOffset',
  'lyricOverride',
  'lyricRef',
  'lyrics',
  'meta',
]

export const PLAYER_ACTION_KEYS = [
  'onTrackPlay',
  'onTrackDouble',
  'onTrackContext',
  'onDragStartStable',
  'onDragEndStable',
  'onDropQueue',
  'onDropPlaylist',
  'contextListsRef',
  'dragIndexRef',
  'dragListIdRef',
  'dragTrackRef',
  'playAll',
  'shuffleAll',
  'playFromList',
  'nextTrack',
  'prevTrack',
  'togglePlay',
  'clearQueue',
  'confirmRemoveFromQueue',
  'removeSelectedFromQueue',
  'toggleQueueSelect',
  'setQueueSelected',
  'setQueueSelectMode',
  'closeStage',
  'setCurrentTime',
  'setLyricCandidates',
  'setLyricMsg',
  'setLyricSearchKw',
  'setShowLyricDialog',
]

/** @param {Record<string, unknown> | null | undefined} source @param {string[]} keys */
export function pickKeys(source, keys) {
  return Object.fromEntries(keys.map((/** @type {string} */ key) => [key, source?.[key]]))
}
