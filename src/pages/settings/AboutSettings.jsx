/**
 * 设置 · 数据与关于
 *
 * 应用版本、检查更新、清理历史与恢复默认设置。恢复默认只重置偏好，
 * 不碰歌单、曲库、下载文件和登录态。
 */
import { useState } from 'react'
import { ElectronAPI } from '../../lib/trackUtils.js'
import { useSearch, useHistory, useAppActions } from '../../ui/AppContexts.jsx'
import SettingsGroup from './SettingsGroup.jsx'
import useAppUpdate from './useAppUpdate.js'

/**
 * @typedef {Object} AboutSettingsProps
 * @property {{ version?: string, electron?: string, packaged?: boolean, dataDir?: string } | null} [appInfo]
 * @property {string | null} [appInfoError]
 */

/** @param {AboutSettingsProps} props */
export default function AboutSettings({ appInfo, appInfoError }) {
  const { clearSearchHistory } = useSearch()
  const { clearPlaybackHistory } = useHistory()
  const { setToast } = useAppActions()
  const { appUpdateMsg, checkAppUpdate, checkingAppUpdate, downloadUpdate, installUpdate, updateState } =
    useAppUpdate()
  const [backupBusy, setBackupBusy] = useState(false)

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

  async function exportBackup() {
    if (backupBusy) return
    setBackupBusy(true)
    try {
      const r = await ElectronAPI()?.exportBackup?.()
      if (!r) {
        setToast({ text: '备份失败：当前环境不支持' })
        return
      }
      if (r.canceled) return
      if (r.ok === false) {
        setToast({ text: r.msg || '备份失败' })
        return
      }
      setToast({ text: `已备份 ${Number(r.count) || 0} 项数据` })
    } finally {
      setBackupBusy(false)
    }
  }

  async function importBackup() {
    if (backupBusy) return
    const confirmed = window.confirm(
      '从备份恢复数据？\n\n会覆盖当前设置、歌单、本地曲库和播放现场；恢复前会自动备份现有文件。登录态不会写入备份，恢复后可能需要重新登录。',
    )
    if (!confirmed) return
    setBackupBusy(true)
    try {
      const r = await ElectronAPI()?.importBackup?.()
      if (r?.canceled) return
      if (r?.ok === false) {
        setToast({ text: r.msg || '恢复失败' })
        return
      }
      const restart = window.confirm('数据已恢复，需要重启应用才能全部生效。现在重启？')
      if (restart) await ElectronAPI()?.relaunch?.()
      else setToast({ text: '数据已恢复，重启后生效' })
    } finally {
      setBackupBusy(false)
    }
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
        <div className="set-inline-controls">
          <button
            type="button"
            className="set-action-btn"
            onClick={checkAppUpdate}
            disabled={checkingAppUpdate}
          >
            {checkingAppUpdate ? '检查中…' : '检查更新'}
          </button>
          {updateState?.state === 'available' ? (
            <button type="button" className="set-action-btn" onClick={downloadUpdate}>
              下载更新
            </button>
          ) : null}
          {updateState?.state === 'downloading' ? (
            <button type="button" className="set-action-btn" disabled>
              {Math.round(updateState.downloadProgress || 0)}%
            </button>
          ) : null}
          {updateState?.state === 'downloaded' ? (
            <button type="button" className="set-action-btn is-danger" onClick={installUpdate}>
              重启安装
            </button>
          ) : null}
          <button
            type="button"
            className="set-action-btn"
            onClick={async () => {
              const r = await ElectronAPI()?.openDataDir?.()
              if (r && r.ok === false) setToast({ text: r.msg || '打开数据目录失败' })
            }}
          >
            打开数据目录
          </button>
        </div>
      </div>
      {appUpdateMsg ? (
        <p className="settings-group-note" role="status" aria-live="polite">
          {appUpdateMsg}
        </p>
      ) : null}
      {updateState?.feedHost ? (
        <p className="settings-group-note">
          更新源：<code className="set-path-inline">{updateState.feedHost}</code>
          。当前更新包未做代码签名校验，安装前请确认来源可信。
        </p>
      ) : null}
      <div className="set-row">
        <div className="set-label">
          <span>手动下载</span>
          <em>自动更新连不上 GitHub 时，用夸克网盘或蓝奏云取最新安装包；蓝奏云打开时自动复制提取密码 1234</em>
        </div>
        <div className="set-inline-controls">
          <button
            type="button"
            className="set-action-btn"
            onClick={async () => {
              const r = await ElectronAPI()?.openManualUpdate?.()
              if (r && r.ok === false) setToast({ text: r.msg || '打开夸克网盘失败' })
            }}
          >
            打开夸克网盘
          </button>
          <button
            type="button"
            className="set-action-btn"
            onClick={async () => {
              const r = await ElectronAPI()?.openLanzouUpdate?.()
              if (r && r.ok === false) {
                setToast({ text: r.msg || '打开蓝奏云失败' })
                return
              }
              setToast({
                text:
                  r?.passwordCopied === false
                    ? '已打开蓝奏云，提取密码 1234'
                    : '已复制提取密码，在蓝奏云页面粘贴即可',
              })
            }}
          >
            打开蓝奏云
          </button>
        </div>
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>数据备份与恢复</span>
          <em>备份设置、歌单、本地曲库与播放现场；恢复前自动保留当前文件副本</em>
        </div>
        <div className="set-inline-controls">
          <button type="button" className="set-action-btn" onClick={exportBackup} disabled={backupBusy}>
            备份
          </button>
          <button type="button" className="set-action-btn" onClick={importBackup} disabled={backupBusy}>
            恢复
          </button>
        </div>
      </div>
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
