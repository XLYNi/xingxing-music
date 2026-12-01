/**
 * 设置 · 音源引擎
 *
 * 只做版本检查与下载链接展示；不下载、不替换、不执行新脚本。
 */
import SettingsGroup from './SettingsGroup.jsx'
import useEngineUpdates from './useEngineUpdates.js'
import { updateEngineStatus } from './constants.js'

export default function EngineSettings() {
  const {
    checkingUpdates,
    checkEngineUpdates,
    copyEngineDownload,
    updateError,
    updateMessage,
    updateResult,
  } = useEngineUpdates()

  const status = checkingUpdates
    ? '正在读取 CCNET 与星海的版本信息…'
    : updateMessage
      ? updateMessage
      : updateError
        ? `操作失败：${updateError}`
        : updateResult?.engines?.length
          ? '只检查版本与哈希，不下载、不替换；需要更新时复制下载链接，客户端不会自动安装。'
          : '点一次检查会读取 GitHub 与星海下载页；只显示版本、哈希和下载链接，不保存、不替换、不执行新脚本。'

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
          <em>CCNET 主源（GitHub 镜像） + 星海备用源；只检查，不自动下载或替换</em>
        </div>
        <button type="button" className="soft-btn" onClick={checkEngineUpdates} disabled={checkingUpdates}>
          {checkingUpdates ? '检查中…' : '检查更新'}
        </button>
      </div>
      {updateResult?.engines?.map((engine, index) => {
        const showDownload = engine.updateAvailable && engine.downloadUrl
        return (
          <div className={`set-row${showDownload ? ' set-row-stack' : ''}`} key={engine.id || index}>
            <div className="set-label">
              <span>{engine.label || '音源引擎'}</span>
              <em>{updateEngineStatus(engine)}</em>
            </div>
            {showDownload && (
              <>
                <div className="set-path-line">
                  <code className="set-path" title={engine.downloadUrl}>
                    {engine.downloadUrl}
                  </code>
                </div>
                <div className="set-inline-controls">
                  <button type="button" className="set-mini-btn" onClick={() => copyEngineDownload(engine)}>
                    复制下载链接
                  </button>
                </div>
              </>
            )}
          </div>
        )
      })}
    </SettingsGroup>
  )
}
