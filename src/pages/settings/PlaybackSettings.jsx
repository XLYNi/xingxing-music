/**
 * 设置 · 播放
 *
 * 默认播放模式、续播、失败跳过、淡入与音频输出设备。
 */
import SegLiquid from '../../ui/SegLiquid.jsx'
import { PLAY_MODES } from '../../lib/trackUtils.js'
import { useSettings } from '../../ui/AppContexts.jsx'
import SettingsGroup from './SettingsGroup.jsx'
import SetSwitch from './SetSwitch.jsx'
import useOutputDevices from './useOutputDevices.js'

export default function PlaybackSettings() {
  const { changePlaybackPrefs, playbackPrefs } = useSettings()
  const { outputDevices, outputError, refreshOutputDevices } = useOutputDevices()

  return (
    <SettingsGroup id="playback" title="播放">
      <div className="set-row set-row-stack">
        <div className="set-label">
          <span>默认播放模式</span>
          <em>没有续播现场时，启动后按这个模式播放；切歌时仍可在播放条上随时切换</em>
        </div>
        <SegLiquid
          value={playbackPrefs.defaultMode}
          onChange={(mode) => changePlaybackPrefs({ defaultMode: mode })}
          items={Object.entries(PLAY_MODES).map(([key, item]) => [key, item.label])}
        />
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>启动时恢复播放现场</span>
          <em>恢复上次的队列、当前曲、进度与播放模式；关闭后每次启动都是空队列</em>
        </div>
        <SetSwitch
          checked={playbackPrefs.restoreSession !== false}
          onChange={(/** @type {boolean} */ on) => changePlaybackPrefs({ restoreSession: on })}
          label="启动时恢复播放现场"
        />
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>播放失败自动跳过</span>
          <em>完整重试仍取不到流时自动跳下一首；最多连续跳 3 首，避免整队列无源时循环重试</em>
        </div>
        <SetSwitch
          checked={playbackPrefs.autoSkipFailed === true}
          onChange={(/** @type {boolean} */ on) => changePlaybackPrefs({ autoSkipFailed: on })}
          label="播放失败自动跳过"
        />
      </div>
      <div className="set-row set-row-stack">
        <div className="set-label">
          <span>切歌淡入</span>
          <em>开启交叉淡化时由交叉淡化接管；否则只淡入新曲，对本地与在线音源一致生效</em>
        </div>
        <SegLiquid
          value={String(playbackPrefs.fadeInMs || 0)}
          onChange={(v) => changePlaybackPrefs({ fadeInMs: Number(v) })}
          items={[
            ['0', '关闭'],
            ['200', '0.2 秒'],
            ['500', '0.5 秒'],
          ]}
        />
      </div>
      <div className="set-row set-row-stack">
        <div className="set-label">
          <span>切歌交叉淡化</span>
          <em>手动切歌和自然播完前提前淡入下一首；顺序播放最后一首、单曲循环、均衡器开启时仍直接切歌</em>
        </div>
        <SegLiquid
          value={String(playbackPrefs.crossfadeMs || 0)}
          onChange={(v) => changePlaybackPrefs({ crossfadeMs: Number(v) })}
          items={[
            ['0', '关闭'],
            ['2000', '2 秒'],
            ['4000', '4 秒'],
            ['6000', '6 秒'],
          ]}
        />
      </div>
      <div className="set-row set-row-stack">
        <div className="set-label">
          <span>音频输出设备</span>
          <em>切到耳机、声卡或虚拟声卡；设备断开时自动回到系统默认</em>
        </div>
        <div className="set-inline-controls">
          <select
            className="set-select"
            value={playbackPrefs.outputDevice || ''}
            onChange={(e) => changePlaybackPrefs({ outputDevice: e.target.value })}
            aria-label="音频输出设备"
          >
            <option value="">系统默认设备</option>
            {outputDevices.map((d, i) => (
              <option key={d.deviceId || `out-${i}`} value={d.deviceId}>
                {d.label || `输出设备 ${i + 1}`}
              </option>
            ))}
          </select>
          <button type="button" className="set-mini-btn" onClick={refreshOutputDevices}>
            刷新
          </button>
        </div>
      </div>
      {outputError ? (
        <p className="settings-group-note" role="status">
          {outputError}；仍会使用系统默认输出。
        </p>
      ) : null}
    </SettingsGroup>
  )
}
