/**
 * 设置 · 壁纸
 *
 * 内置壁纸、自定义图片、动态壁纸与透明度。ink 只决定文字反色，veil 只压暗/提白背景。
 */
import SegLiquid from '../../ui/SegLiquid.jsx'
import LiquidSlider from '../../ui/LiquidSlider.jsx'
import { inkFor, MAX_VEIL } from '../../ui/customWall.js'
import { WALL_PRESETS, wallPresetById } from '../../ui/wallPresets.js'
import { useUI } from '../../ui/AppContexts.jsx'
import SettingsGroup from './SettingsGroup.jsx'

export default function WallpaperSettings() {
  const {
    changeWallInk,
    changeWallVeil,
    chooseWallPreset,
    openLiveWall,
    pickWall,
    resetWall,
    theme,
    wall,
    wallInputRef,
  } = useUI()
  const activePreset = wallPresetById(wall.preset)
  const veil = theme === 'dark' ? wall.veilDark : wall.veilLight
  const inked = theme === 'dark' || inkFor(wall, false) === 'light'

  return (
    <SettingsGroup id="wallpaper" title="壁纸">
      <div className="set-row">
        <div className="set-label">
          <span>内置壁纸</span>
          <em>
            {wall.live
              ? '当前使用动态壁纸 · 选内置会关掉动态'
              : wall.src
                ? '当前使用自定义图片 · 三张内置壁纸随时可切回'
                : `${activePreset.name} · ${activePreset.desc}`}
          </em>
        </div>
        <div className="set-wall-presets" role="group" aria-label="内置星空壁纸">
          {WALL_PRESETS.map((preset) => {
            const active = !wall.src && !wall.live && activePreset.id === preset.id
            return (
              <button
                key={preset.id}
                type="button"
                className={`wall-preset${active ? ' is-active' : ''}`}
                aria-pressed={active}
                aria-label={`${preset.name}——${preset.desc}`}
                onClick={() => chooseWallPreset(preset.id)}
              >
                <span
                  className="wall-preset-thumb"
                  style={{ backgroundImage: `url(${preset.src})` }}
                  aria-hidden="true"
                />
                <span>{preset.name}</span>
              </button>
            )
          })}
        </div>
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>自定义图片</span>
          <em>
            {wall.src
              ? '本地图片已覆盖内置壁纸 · 玻璃按它折射'
              : wall.live
                ? '选本地图片会关掉动态壁纸'
                : '选一张本地图片覆盖内置壁纸'}
          </em>
        </div>
        <div className="set-wall-ctrl">
          {wall.src && (
            <span
              className="set-wall-thumb"
              style={{ backgroundImage: `url(${wall.src})` }}
              aria-hidden="true"
            />
          )}
          <button type="button" className="soft-btn" onClick={() => wallInputRef.current?.click()}>
            {wall.src ? '更换图片' : '选择图片'}
          </button>
          {wall.src && (
            <button type="button" className="soft-btn" onClick={resetWall}>
              恢复默认
            </button>
          )}
          <input ref={wallInputRef} type="file" accept="image/*" hidden onChange={pickWall} />
        </div>
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>动态壁纸</span>
          <em>
            {wall.live
              ? `${wall.live.title} · ${wall.live.source === 'we' ? 'Wallpaper Engine' : '本地素材'} · 正在播放`
              : '本地视频、实况图，或 Wallpaper Engine 工程'}
          </em>
        </div>
        <div className="set-wall-ctrl">
          {wall.live?.poster && (
            <span
              className="set-wall-thumb"
              style={{ backgroundImage: `url(${wall.live.poster})` }}
              aria-hidden="true"
            />
          )}
          <button type="button" className="soft-btn" onClick={openLiveWall}>
            {wall.live ? '更换动态' : '选择动态壁纸'}
          </button>
          {wall.live && (
            <button type="button" className="soft-btn" onClick={resetWall}>
              关闭
            </button>
          )}
        </div>
      </div>
      {(wall.src || wall.live) && (
        <div className="set-row">
          <div className="set-label">
            <span>文字反色</span>
            <em>背景太暗时自动翻成浅字；也可以手动钉死</em>
          </div>
          <SegLiquid
            value={wall.ink}
            onChange={changeWallInk}
            items={[
              ['auto', '自动'],
              ['light', '浅字'],
              ['dark', '深字'],
            ]}
          />
        </div>
      )}
      <div className="set-row">
        <div className="set-label">
          <span>壁纸透明度</span>
          <em>{inked ? '往右压暗，正文更好读；0 是原图本色' : '往右提白，正文更好读；0 是原图本色'}</em>
        </div>
        <div className="set-dim-ctrl">
          <LiquidSlider
            className="set-dim-slider"
            value={veil}
            min={0}
            max={MAX_VEIL}
            step={0.02}
            ariaLabel="壁纸透明度"
            ariaValueText={`${Math.round(veil * 100)}%${veil === 0 ? '（原图本色）' : ''}`}
            onChange={changeWallVeil}
          />
          <span className="set-dim-num">{Math.round(veil * 100)}%</span>
        </div>
      </div>
    </SettingsGroup>
  )
}
