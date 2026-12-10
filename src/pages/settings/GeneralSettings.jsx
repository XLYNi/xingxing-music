/**
 * 设置 · 通用
 *
 * 主题、界面字号、Liquid Glass 档位、降低动效与关窗行为。
 */
import SegLiquid from '../../ui/SegLiquid.jsx'
import LiquidSlider from '../../ui/LiquidSlider.jsx'
import { FONT_STEPS } from '../../lib/prefs.ts'
import { useAppearance } from '../../ui/AppContexts.jsx'
import SettingsGroup from './SettingsGroup.jsx'
import SetSwitch from './SetSwitch.jsx'
import { glassLabel } from './constants.js'

export default function GeneralSettings() {
  const {
    changeCloseAction,
    changeFontScale,
    changeLiquidGlass,
    changeReduceMotion,
    changeTheme,
    closeAction,
    fontScale,
    liquidGlass,
    reduceMotion,
    themeMode,
  } = useAppearance()

  return (
    <SettingsGroup id="general" title="通用">
      <div className="set-row">
        <div className="set-label">
          <span>主题</span>
          <em>界面与玻璃层同时切换</em>
        </div>
        <SegLiquid
          value={themeMode}
          onChange={changeTheme}
          items={[
            ['light', '浅色'],
            ['dark', '深色'],
            ['system', '跟随系统'],
          ]}
        />
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>界面字号</span>
          <em>正文、列表与按钮文字同步缩放</em>
        </div>
        <SegLiquid value={Math.round(fontScale * 100) / 100} onChange={changeFontScale} items={FONT_STEPS} />
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>Liquid Glass</span>
          <em>向左更清澈，向右更着色、更厚重；中间为默认</em>
        </div>
        <div className="set-dim-ctrl">
          <LiquidSlider
            className="set-dim-slider"
            value={liquidGlass}
            min={0}
            max={1}
            step={0.01}
            ariaLabel="Liquid Glass 外观"
            ariaValueText={`${glassLabel(liquidGlass)} · ${Math.round(liquidGlass * 100)}%`}
            onChange={changeLiquidGlass}
          />
          <span className="set-dim-num">{glassLabel(liquidGlass)}</span>
        </div>
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>降低动效</span>
          <em>关闭页面入场、弹层缩放与滑杆回弹等长动画；系统「减少动态效果」开启时也会自动遵守</em>
        </div>
        <SetSwitch checked={reduceMotion} onChange={changeReduceMotion} label="降低界面动效" />
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>关闭窗口</span>
        </div>
        <SegLiquid
          value={closeAction}
          onChange={changeCloseAction}
          items={[
            ['quit', '直接退出'],
            ['tray', '收进托盘继续播放'],
          ]}
        />
      </div>
    </SettingsGroup>
  )
}
