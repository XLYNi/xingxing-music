/**
 * 设置 · 系统
 *
 * 媒体键、托盘、开机启动与自定义快捷键。
 */
import { DEFAULT_SHORTCUTS, SHORTCUT_ITEMS, shortcutLabel } from '../../lib/shortcutKeys.js'
import { useSettings, useAppActions } from '../../ui/AppContexts.jsx'
import SettingsGroup from './SettingsGroup.jsx'
import SetSwitch from './SetSwitch.jsx'
import useShortcutRecording from './useShortcutRecording.js'

/**
 * @typedef {Object} SystemSettingsProps
 * @property {{ version?: string, electron?: string, packaged?: boolean, dataDir?: string } | null} [appInfo]
 */

/** @param {SystemSettingsProps} props */
export default function SystemSettings({ appInfo }) {
  const { changeMediaKeys, changeShortcuts, changeSystemPrefs, mediaKeys, shortcutsPrefs, systemPrefs } =
    useSettings()
  const { setShowShortcuts, setToast } = useAppActions()
  const { recordingShortcut, setRecordingShortcut } = useShortcutRecording({
    shortcutsPrefs,
    changeShortcuts,
    setToast,
  })

  return (
    <SettingsGroup id="system" title="系统">
      <div className="set-row">
        <div className="set-label">
          <span>接管系统媒体键</span>
          <em>播放/暂停、上一首、下一首；关闭后媒体键交还系统或其他播放器</em>
        </div>
        <SetSwitch checked={mediaKeys} onChange={changeMediaKeys} label="接管系统媒体键" />
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>系统级播放热键</span>
          <em>Ctrl+Alt+空格 播放/暂停 · Ctrl+Alt+←/→ 上一首/下一首 · Ctrl+Alt+M 静音；窗口在后台也生效</em>
        </div>
        <SetSwitch
          checked={systemPrefs.globalShortcuts === true}
          onChange={(/** @type {boolean} */ on) => changeSystemPrefs({ globalShortcuts: on })}
          label="系统级播放热键"
        />
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>最小化到托盘</span>
          <em>点最小化时隐藏主窗口，后台继续播放；从托盘图标恢复</em>
        </div>
        <SetSwitch
          checked={systemPrefs.minimizeToTray === true}
          onChange={(/** @type {boolean} */ on) => changeSystemPrefs({ minimizeToTray: on })}
          label="最小化到托盘"
        />
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>开机自动启动</span>
          <em>
            {appInfo?.packaged === false
              ? '开发模式只保存偏好，不写系统启动项；安装包运行时生效'
              : '登录系统后自动启动星星Music，并在后台待命'}
          </em>
        </div>
        <SetSwitch
          checked={systemPrefs.autoLaunch === true}
          onChange={(/** @type {boolean} */ on) => changeSystemPrefs({ autoLaunch: on })}
          label="开机自动启动"
        />
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>快捷键说明</span>
          <em>查看播放、搜索、队列与界面的全部键位</em>
        </div>
        <button type="button" className="set-action-btn" onClick={() => setShowShortcuts(true)}>
          查看快捷键
        </button>
      </div>
      <div className="set-row set-row-stack">
        <div className="set-label">
          <span>自定义快捷键</span>
          <em>点键位后按下新组合；Esc 取消。两个动作不能共用同一个组合，重复会被拦下。</em>
        </div>
        <div className="set-shortcut-list">
          {SHORTCUT_ITEMS.map((item) => (
            <div className="set-shortcut-row" key={item.id}>
              <span>{item.label}</span>
              <button
                type="button"
                className={`set-keycap${recordingShortcut === item.id ? ' is-recording' : ''}`}
                onClick={() => setRecordingShortcut((current) => (current === item.id ? '' : item.id))}
                aria-label={`设置「${item.label}」快捷键，当前 ${shortcutLabel(shortcutsPrefs[item.id])}`}
              >
                {recordingShortcut === item.id ? '按下新键…' : shortcutLabel(shortcutsPrefs[item.id])}
              </button>
            </div>
          ))}
        </div>
        <div className="set-inline-controls">
          <button
            type="button"
            className="set-mini-btn"
            onClick={() => {
              setRecordingShortcut('')
              changeShortcuts(DEFAULT_SHORTCUTS)
            }}
          >
            全部恢复默认
          </button>
        </div>
      </div>
    </SettingsGroup>
  )
}
