/**
 * 设置 · 音源
 *
 * 落雪聚合的平台顺序与启停。顺序决定“全部”搜索的合并次序；至少保留一个平台。
 */
import { useSettings, useAppActions } from '../../ui/AppContexts.jsx'
import SettingsGroup from './SettingsGroup.jsx'
import SetSwitch from './SetSwitch.jsx'
import { LX_SOURCE_LABELS } from './constants.js'

const sourceLabel = /** @type {Record<string, string>} */ (LX_SOURCE_LABELS)

export default function SourceSettings() {
  const { changeSourcePrefs, sourcePrefs } = useSettings()
  const { setToast } = useAppActions()
  const enabledCount = Object.values(sourcePrefs.enabled).filter(Boolean).length

  /** @param {number} index @param {number} delta */
  function moveSource(index, delta) {
    const order = [...sourcePrefs.order]
    const to = index + delta
    if (to < 0 || to >= order.length) return
    ;[order[index], order[to]] = [order[to], order[index]]
    changeSourcePrefs({ ...sourcePrefs, order })
  }

  /** @param {string} id @param {boolean} on */
  function toggleSource(id, on) {
    if (!on && enabledCount <= 1) {
      setToast({ text: '至少保留一个落雪平台；要全部停用可关闭整个落雪聚合' })
      return
    }
    changeSourcePrefs({
      ...sourcePrefs,
      enabled: { ...sourcePrefs.enabled, [id]: on },
    })
  }

  return (
    <SettingsGroup
      id="sources"
      title="音源"
      note={
        <p className="settings-group-note">
          顺序决定“全部”搜索的合并次序；关闭的平台不再出现在聚合结果和榜单里。只影响落雪聚合，不影响账号页各自的官方音源。
        </p>
      }
    >
      {sourcePrefs.order.map((/** @type {string} */ id, /** @type {number} */ index) => (
        <div className="set-row" key={id}>
          <div className="set-label">
            <span>
              {index + 1}. {sourceLabel[id] || id}
            </span>
            <em>
              {sourcePrefs.enabled[id]
                ? '参与落雪聚合搜索、主题歌单与榜单'
                : '已停用：聚合搜索与榜单不再请求这家'}
            </em>
          </div>
          <div className="set-inline-controls">
            <button
              type="button"
              className="set-mini-btn set-order-btn"
              onClick={() => moveSource(index, -1)}
              disabled={index === 0}
              aria-label={`上移 ${sourceLabel[id] || id}`}
            >
              ↑
            </button>
            <button
              type="button"
              className="set-mini-btn set-order-btn"
              onClick={() => moveSource(index, 1)}
              disabled={index === sourcePrefs.order.length - 1}
              aria-label={`下移 ${sourceLabel[id] || id}`}
            >
              ↓
            </button>
            <SetSwitch
              checked={sourcePrefs.enabled[id] !== false}
              onChange={(/** @type {boolean} */ on) => toggleSource(id, on)}
              label={`启用 ${sourceLabel[id] || id}`}
              disabled={sourcePrefs.enabled[id] && enabledCount <= 1}
            />
          </div>
        </div>
      ))}
    </SettingsGroup>
  )
}
