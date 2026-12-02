/**
 * 设置 · 音质
 *
 * 四个来源各自保存档位；切当前曲目时由 App 的 changeAudioQuality 包装器
 * 立即重载，其他来源在下次播放时生效。
 */
import SegLiquid from '../../ui/SegLiquid.jsx'
import { useSettings } from '../../ui/AppContexts.jsx'
import SettingsGroup from './SettingsGroup.jsx'
import { QUALITY_ITEMS } from './constants.js'

export default function QualitySettings() {
  const { audioQuality, changeAudioQuality } = useSettings()

  return (
    <SettingsGroup
      id="quality"
      title="音质"
      note={
        <p className="settings-group-note">
          切换后当前歌曲会立即按新档位重新取流，并保持播放进度与播放/暂停状态；其他音源在下次播放时生效。高品质与无损受会员和歌曲版权限制，取不到时会自动回退到较低档。
        </p>
      }
    >
      <div className="set-row">
        <div className="set-label">
          <span>QQ 音乐</span>
          <em>标准 · 高品质 · 无损</em>
        </div>
        <SegLiquid
          value={audioQuality.qq}
          onChange={(v) => changeAudioQuality('qq', v)}
          items={QUALITY_ITEMS.qq}
        />
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>网易云音乐</span>
          <em>标准 · 较高 · 极高 · 无损</em>
        </div>
        <SegLiquid
          value={audioQuality.netease}
          onChange={(v) => changeAudioQuality('netease', v)}
          items={QUALITY_ITEMS.netease}
        />
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>落雪聚合</span>
          <em>标准 · 高品质 · 无损（实际档位由平台和音源决定）</em>
        </div>
        <SegLiquid
          value={audioQuality.lx}
          onChange={(v) => changeAudioQuality('lx', v)}
          items={QUALITY_ITEMS.lx}
        />
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>汽水音乐</span>
          <em>标准 · 高品质（SVIP 下实测可取 high；无损仍不可用，取不到时回退标准）</em>
        </div>
        <SegLiquid
          value={audioQuality.qishui}
          onChange={(v) => changeAudioQuality('qishui', v)}
          items={QUALITY_ITEMS.qishui}
        />
      </div>
    </SettingsGroup>
  )
}
