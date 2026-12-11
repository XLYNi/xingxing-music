/*
 * Player Context 的字段清单。
 *
 * 生产 Provider 与测试适配层共用同一份 key 列表，避免 Player 字段增删后
 * test/ui/playerProviders.jsx 的手工清单漂移。
 */
export const PLAYER_STATE_KEYS = ['audioRef', 'current', 'isPlaying', 'meta']

// 拆出去的三层各自共用一份 key 清单，生产 Provider 与测试基座都不会漂移。
export const QUEUE_KEYS = ['playlist']

export const QUEUE_SELECTION_KEYS = [
  'queueSelected',
  'queueSelectMode',
  'toggleQueueSelect',
  'setQueueSelected',
  'setQueueSelectMode',
]

export const LYRICS_KEYS = ['lyrics', 'lyricOffset', 'lyricOverride', 'lyricRef', 'currentLyricIndex']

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
  'moveTracksToSlot',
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
