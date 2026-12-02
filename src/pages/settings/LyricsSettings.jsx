/**
 * 设置 · 桌面歌词
 *
 * 浮窗显隐、锁定、置顶、字号、整体缩放、排版、配色、不透明度与时间轴偏移。
 * 这里与浮窗内菜单读写同一份 lyricsPrefs。
 */
import SegLiquid from '../../ui/SegLiquid.jsx'
import LiquidSlider from '../../ui/LiquidSlider.jsx'
import { useSettings } from '../../ui/AppContexts.jsx'
import { LYRIC_OFFSET_LIMIT, clampLyricOffset } from '../../lib/lyricsOffset.js'
import SettingsGroup from './SettingsGroup.jsx'

export default function LyricsSettings() {
  const { changeLyricsPrefs, desktopLyrics, lyricOffset, lyricsPrefs, setLyricOffset, toggleDesktopLyrics } =
    useSettings()

  return (
    <SettingsGroup
      id="lyrics"
      title="桌面歌词"
      note={
        <p className="settings-group-note">
          这里的设置和桌面歌词浮窗里的菜单是同一份：在浮窗里改字号、排版、锁定或置顶，这里会同步；反过来也一样。整体缩放也能在浮窗里用
          Ctrl+滚轮
          调（锁定时整窗穿透，收不到滚轮，只能用这里的滑杆）。关闭「显示桌面歌词」只是收起浮窗，偏好会保留到下次打开。
        </p>
      }
    >
      <div className="set-row">
        <div className="set-label">
          <span>显示桌面歌词</span>
          <em>在桌面上浮一层当前句与下一句；窗口按文字实测收放，不再留一圈空框</em>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={desktopLyrics}
          aria-label="显示桌面歌词"
          className={`set-switch${desktopLyrics ? ' is-on' : ''}`}
          onClick={() => toggleDesktopLyrics(!desktopLyrics)}
        >
          <span className="set-switch-knob" aria-hidden="true" />
        </button>
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>锁定位置</span>
          <em>锁住后歌词和空白区点击穿透，只剩顶部中央的解锁胶囊</em>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={!!lyricsPrefs.locked}
          aria-label="锁定桌面歌词位置"
          className={`set-switch${lyricsPrefs.locked ? ' is-on' : ''}`}
          onClick={() => changeLyricsPrefs({ locked: !lyricsPrefs.locked })}
        >
          <span className="set-switch-knob" aria-hidden="true" />
        </button>
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>总在最前</span>
          <em>始终压在普通窗口之上；关掉后会被其他窗口盖住</em>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={!!lyricsPrefs.pin}
          aria-label="桌面歌词总在最前"
          className={`set-switch${lyricsPrefs.pin ? ' is-on' : ''}`}
          onClick={() => changeLyricsPrefs({ pin: !lyricsPrefs.pin })}
        >
          <span className="set-switch-knob" aria-hidden="true" />
        </button>
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>字号</span>
          <em>
            当前 {Math.round((36 + lyricsPrefs.fontLevel * 2) * lyricsPrefs.scale)}
            px；窗口放不下的长句仍会自动缩字，不截断
          </em>
        </div>
        <SegLiquid
          value={lyricsPrefs.fontLevel}
          onChange={(v) => changeLyricsPrefs({ fontLevel: v })}
          items={[
            [-1, '小'],
            [0, '标准'],
            [2, '大'],
            [4, '特大'],
          ]}
        />
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>整体缩放</span>
          <em>字号、行距、留白、控制条一起等比缩放，窗口仍贴着文字；浮窗里 Ctrl+滚轮 也能调</em>
        </div>
        <div className="set-dim-ctrl">
          <LiquidSlider
            className="set-dim-slider"
            value={Math.round(lyricsPrefs.scale * 100)}
            min={70}
            max={200}
            step={5}
            ariaLabel="桌面歌词整体缩放"
            ariaValueText={`${Math.round(lyricsPrefs.scale * 100)}%`}
            onChange={(v) => changeLyricsPrefs({ scale: v / 100 })}
          />
          <span className="set-dim-num">{Math.round(lyricsPrefs.scale * 100)}%</span>
        </div>
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>排版</span>
          <em>交错是 QQ 式左右双行；居中更稳；单行只留当前句</em>
        </div>
        <SegLiquid
          value={lyricsPrefs.layout}
          onChange={(v) => changeLyricsPrefs({ layout: v })}
          items={[
            ['double', '交错'],
            ['center', '居中'],
            ['single', '单行'],
          ]}
        />
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>配色</span>
          <em>只改歌词文字，不改浮窗材质</em>
        </div>
        <SegLiquid
          value={lyricsPrefs.palette}
          onChange={(v) => changeLyricsPrefs({ palette: v })}
          items={[
            ['dusk', '暮光'],
            ['sakura', '晚樱'],
            ['moon', '月白'],
          ]}
        />
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>文字不透明度</span>
          <em>只作用于歌词文字；控制条与菜单始终实心</em>
        </div>
        <div className="set-dim-ctrl">
          <LiquidSlider
            className="set-dim-slider"
            value={Math.round(lyricsPrefs.opacity * 100)}
            min={35}
            max={100}
            step={1}
            ariaLabel="桌面歌词文字不透明度"
            ariaValueText={`${Math.round(lyricsPrefs.opacity * 100)}%`}
            onChange={(v) => changeLyricsPrefs({ opacity: v / 100 })}
          />
          <span className="set-dim-num">{Math.round(lyricsPrefs.opacity * 100)}%</span>
        </div>
      </div>
      <div className="set-row set-row-stack">
        <div className="set-label">
          <span>歌词时间轴偏移</span>
          <em>正数让歌词提前，负数让歌词延后；用于修正不同版本 LRC 的几十毫秒偏差</em>
        </div>
        <div className="set-dim-ctrl">
          <LiquidSlider
            className="set-dim-slider"
            value={Math.round(lyricOffset * 10)}
            min={-LYRIC_OFFSET_LIMIT * 10}
            max={LYRIC_OFFSET_LIMIT * 10}
            step={1}
            ariaLabel="歌词时间轴偏移"
            ariaValueText={`${lyricOffset.toFixed(1)} 秒`}
            onChange={(v) => setLyricOffset(clampLyricOffset(v / 10))}
          />
          <span className="set-dim-num">{lyricOffset.toFixed(1)}s</span>
        </div>
      </div>
    </SettingsGroup>
  )
}
