import { PlayerActionsContext, PlayerStateContext } from '../../src/ui/AppContexts.jsx'
import { PLAYER_ACTION_KEYS, PLAYER_STATE_KEYS, pickKeys } from '../../src/hooks/playerContextKeys.js'

// 测试用的 Player Provider 适配层：测试仍按旧习惯提供一份扁平 player 对象，
// 这里按生产 Context 的字段边界拆成 state / actions，避免每个页面测试重复写两份。
// key 清单与生产 Provider 共用，Player 字段增删时不会再只改一边。
export default function PlayerProviders({ player, children }) {
  return (
    <PlayerStateContext.Provider value={pickKeys(player, PLAYER_STATE_KEYS)}>
      <PlayerActionsContext.Provider value={pickKeys(player, PLAYER_ACTION_KEYS)}>
        {children}
      </PlayerActionsContext.Provider>
    </PlayerStateContext.Provider>
  )
}
