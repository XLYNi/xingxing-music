/**
 * 设置 · 音源引擎
 *
 * 只做版本展示与手动更新入口；下载、校验、备份、替换和回滚都在主进程完成。
 */
import SettingsGroup from './SettingsGroup.jsx'
import useEngineUpdates from './useEngineUpdates.js'
import { updateEngineStatus } from './constants.js'

export default function EngineSettings() {
  const {
    applyingEngineId,
    applyEngineUpdate,
    checkingUpdates,
    checkEngineUpdates,
    updateError,
    updateMessage,
    updateResult,
  } = useEngineUpdates()

  const status = applyingEngineId
    ? '正在下载、校验、备份并替换；初始化验证失败会自动回滚…'
    : checkingUpdates
      ? '正在读取 CCNET 与星海的版本信息…'
      : updateMessage
        ? updateMessage
        : updateError
          ? `操作失败：${updateError}`
          : updateResult?.engines?.length
            ? '更新只在你确认后执行；下载先落临时文件并校验 SHA-256，替换前保留 .bak 备份。'
            : '点一次检查会读取 GitHub 与星海下载页；不会保存、替换或执行新脚本。'

  return (
    <SettingsGroup
      id="engines"
      title="引擎"
      note={
        <p className="settings-group-note" role="status" aria-live="polite">
          {status}
        </p>
      }
    >
      <div className="set-row">
        <div className="set-label">
          <span>音源引擎更新</span>
          <em>CCNET 主源（GitHub 镜像） + 星海备用源；检查后由你确认，才下载替换</em>
        </div>
        <button
          type="button"
          className="soft-btn"
          onClick={checkEngineUpdates}
          disabled={checkingUpdates || !!applyingEngineId}
        >
          {checkingUpdates ? '检查中…' : '检查更新'}
        </button>
      </div>
      {updateResult?.engines?.map((engine, index) => (
        <div className="set-row" key={engine.id || index}>
          <div className="set-label">
            <span>{engine.label || '音源引擎'}</span>
            <em>{updateEngineStatus(engine)}</em>
          </div>
          {engine.updateAvailable && (
            <button
              type="button"
              className="soft-btn"
              onClick={() => applyEngineUpdate(engine)}
              disabled={!!applyingEngineId}
            >
              {applyingEngineId === engine.id ? '更新中…' : '更新'}
            </button>
          )}
        </div>
      ))}
    </SettingsGroup>
  )
}
