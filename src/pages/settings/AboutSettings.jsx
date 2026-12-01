/**
 * 设置 · 数据与关于
 *
 * 应用版本、检查更新、清理历史与恢复默认设置。恢复默认只重置偏好，
 * 不碰歌单、曲库、下载文件和登录态。
 */
import { ElectronAPI } from '../../lib/trackUtils.js'
import { useUI } from '../../ui/AppContexts.jsx'
import SettingsGroup from './SettingsGroup.jsx'
import useAppUpdate from './useAppUpdate.js'

export default function AboutSettings({ appInfo, appInfoError }) {
  const { clearPlaybackHistory, clearSearchHistory, setToast } = useUI()
  const { appUpdateMsg, checkAppUpdate, checkingAppUpdate } = useAppUpdate()

  async function resetAllSettings() {
    const confirmed = window.confirm(
      '恢复所有设置到默认值？\n\n会重置外观、播放、下载、系统集成与桌面歌词偏好；不会删除歌单、曲库、下载文件或播放记录。',
    )
    if (!confirmed) return
    const r = await ElectronAPI()?.resetUISettings?.()
    if (r?.ok === false) {
      setToast({ text: r.msg || '重置设置失败' })
      return
    }
    window.location.reload()
  }

  return (
    <SettingsGroup
      id="about"
      title="数据与关于"
      note={
        appInfo?.dataDir ? (
          <p className="settings-group-note">
            数据目录：<code className="set-path-inline">{appInfo.dataDir}</code>
            ；设置、歌单、曲库与登录态都在这里，迁移电脑时整体复制即可（登录态受系统密钥保护，换机后可能需要重新登录）。
          </p>
        ) : null
      }
    >
      <div className="set-row">
        <div className="set-label">
          <span>应用版本</span>
          <em>
            {appInfo
              ? `星星Music ${appInfo.version} · Electron ${appInfo.electron} · ${appInfo.packaged ? '正式安装版' : '开发模式'}`
              : appInfoError || '正在读取…'}
          </em>
        </div>
        <button
          type="button"
          className="set-action-btn"
          onClick={checkAppUpdate}
          disabled={checkingAppUpdate}
        >
          {checkingAppUpdate ? '检查中…' : '检查更新'}
        </button>
      </div>
      {appUpdateMsg ? (
        <p className="settings-group-note" role="status" aria-live="polite">
          {appUpdateMsg}
        </p>
      ) : null}
      <div className="set-row">
        <div className="set-label">
          <span>清除搜索历史</span>
          <em>只删搜索页最近关键词，不动播放记录和登录态</em>
        </div>
        <button
          type="button"
          className="set-action-btn"
          onClick={() => {
            clearSearchHistory?.()
            setToast({ text: '搜索历史已清空' })
          }}
        >
          清除
        </button>
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>清空最近播放</span>
          <em>历史页记录会清空，歌单、曲库与下载文件不受影响</em>
        </div>
        <button type="button" className="set-action-btn" onClick={clearPlaybackHistory}>
          清空
        </button>
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>恢复默认设置</span>
          <em>重置外观、播放、下载、系统与桌面歌词偏好；不动歌单、曲库和文件</em>
        </div>
        <button type="button" className="set-action-btn is-danger" onClick={resetAllSettings}>
          恢复默认
        </button>
      </div>
    </SettingsGroup>
  )
}
