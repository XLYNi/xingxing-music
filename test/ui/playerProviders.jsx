import {
  LyricsContext,
  PlayerActionsContext,
  PlayerStateContext,
  QueueContext,
  QueueSelectionContext,
} from '../../src/ui/AppContexts.jsx'
import {
  LYRICS_KEYS,
  PLAYER_ACTION_KEYS,
  PLAYER_STATE_KEYS,
  QUEUE_KEYS,
  QUEUE_SELECTION_KEYS,
  pickKeys,
} from '../../src/hooks/playerContextKeys.js'

// 测试用的 Player Provider 适配层：测试仍按旧习惯提供一份扁平 player 对象，
// 这里按生产 Context 的字段边界拆成 state / actions，避免每个页面测试重复写两份。
// key 清单与生产 Provider 共用，Player 字段增删时不会再只改一边。
export default function PlayerProviders({ player, children }) {
  return (
    <PlayerStateContext.Provider value={pickKeys(player, PLAYER_STATE_KEYS)}>
      <PlayerActionsContext.Provider value={pickKeys(player, PLAYER_ACTION_KEYS)}>
        <QueueContext.Provider value={pickKeys(player, QUEUE_KEYS)}>
          <QueueSelectionContext.Provider value={pickKeys(player, QUEUE_SELECTION_KEYS)}>
            <LyricsContext.Provider value={pickKeys(player, LYRICS_KEYS)}>{children}</LyricsContext.Provider>
          </QueueSelectionContext.Provider>
        </QueueContext.Provider>
      </PlayerActionsContext.Provider>
    </PlayerStateContext.Provider>
  )
}
