/**
 * 设置页
 *
 * 只负责页面骨架和跨分区数据（应用信息）。每个分区独立持有自己的状态与 IPC：
 * 播放设备、快捷键录制、应用更新和引擎更新互不影响，单块改动不会牵动整页。
 */
import { ContentHead } from '../components/EntryCard.jsx'
import GeneralSettings from './settings/GeneralSettings.jsx'
import PlaybackSettings from './settings/PlaybackSettings.jsx'
import LyricsSettings from './settings/LyricsSettings.jsx'
import QualitySettings from './settings/QualitySettings.jsx'
import SourceSettings from './settings/SourceSettings.jsx'
import CustomSourceSettings from './settings/CustomSourceSettings.jsx'
import DownloadSettings from './settings/DownloadSettings.jsx'
import CacheSettings from './settings/CacheSettings.jsx'
import SystemSettings from './settings/SystemSettings.jsx'
import WallpaperSettings from './settings/WallpaperSettings.jsx'
import AboutSettings from './settings/AboutSettings.jsx'
import EngineSettings from './settings/EngineSettings.jsx'
import useAppInfo from './settings/useAppInfo.js'

export default function SettingsPage() {
  const { appInfo, appInfoError } = useAppInfo()

  return (
    <>
      <ContentHead title="设置" sub="播放、系统与数据" />
      <div className="settings-list">
        <GeneralSettings />
        <PlaybackSettings />
        <LyricsSettings />
        <QualitySettings />
        <SourceSettings />
        <CustomSourceSettings />
        <DownloadSettings />
        <CacheSettings />
        <SystemSettings appInfo={appInfo} />
        <WallpaperSettings />
        <AboutSettings appInfo={appInfo} appInfoError={appInfoError} />
        <EngineSettings />
      </div>
    </>
  )
}
