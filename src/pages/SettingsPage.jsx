// 由 scripts/extract-pages.cjs 从 App.jsx 原样搬运（纯镜像，逻辑零改动）
// 页面依赖通过单个 props 对象注入，函数体内 destructure 还原成同名变量
import { ContentHead } from '../components/EntryCard.jsx'
import SegLiquid from '../ui/SegLiquid.jsx'
import Switch from '../ui/Switch.jsx'
import Icon from '../ui/Icon.jsx'
import { inkFor, MAX_VEIL } from '../ui/customWall.js'
import { FONT_STEPS } from '../lib/prefs.js'
export default function SettingsPage(p) {
  const { changeFontScale, changeReduceTransparency, changeTheme, changeWallInk, changeWallVeil, fontScale, openPlayerSettings, pickWall, reduceTransparency, resetWall, theme, wall, wallInputRef } = p
      /* 与「账号」页同一套卡片节奏：容器 padding 16/22、卡片 gap 10、
         卡片 padding 14/16 —— 这样两个页面的行距、左右边距完全一致 */
      return (
        <>
          <ContentHead title="设置" sub="外观与偏好" />
          <div className="settings-list">
            <div className="set-row">
              <div className="set-label"><span>主题</span><em>界面与玻璃层同时切换</em></div>
              <SegLiquid
                value={theme}
                onChange={changeTheme}
                items={[['light', '浅色'], ['dark', '深色']]}
              />
            </div>
            <div className="set-row">
              <div className="set-label"><span>界面字号</span><em>正文、列表与按钮文字同步缩放</em></div>
              <SegLiquid
                value={Math.round(fontScale * 100) / 100}
                onChange={changeFontScale}
                items={FONT_STEPS.map(([f, label]) => [f, label])}
              />
            </div>
            <div className="set-row">
              <div className="set-label"><span>降低透明度</span><em>玻璃层换成实色面，背后内容不再透出</em></div>
              {/* 二值状态 = 开关。之前用两个文字选项（标准/降低）冒充，属于语义错配：
                  开关的"圆在左/圆在右"是位置差，比"两个字哪个加粗"更容易一眼读懂。 */}
              <Switch
                checked={reduceTransparency}
                onChange={changeReduceTransparency}
                label="降低透明度"
              />
            </div>
            <div
              className="set-row is-link"
              role="button"
              tabIndex={0}
              onClick={openPlayerSettings}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openPlayerSettings() }
              }}
            >
              <div className="set-label"><span>播放设置</span><em>倍速 / 睡眠定时 / 均衡器</em></div>
              <span className="set-link-tail">
                <span className="set-link-value">打开</span>
                <Icon name="chevronRight" size={11} className="set-chevron" />
              </span>
            </div>
            <div className="set-row">
              <div className="set-label"><span>背景</span><em>{wall.src ? '自定义图片 · 玻璃按它折射' : '内置几何壁纸'}</em></div>
              <div className="set-wall-ctrl">
                {wall.src && <span className="set-wall-thumb" style={{ backgroundImage: `url(${wall.src})` }} aria-hidden="true" />}
                <button className="soft-btn" onClick={() => wallInputRef.current?.click()}>{wall.src ? '更换图片' : '选择图片'}</button>
                {wall.src && <button className="soft-btn" onClick={resetWall}>恢复默认</button>}
                <input ref={wallInputRef} type="file" accept="image/*" hidden onChange={pickWall} />
              </div>
            </div>
            {wall.src && (
              <div className="set-row">
                <div className="set-label">
                  <span>文字反色</span>
                  <em>背景太暗时自动翻成浅字；也可以手动钉死</em>
                </div>
                <SegLiquid
                  value={wall.ink}
                  onChange={changeWallInk}
                  items={[['auto', '自动'], ['light', '浅字'], ['dark', '深字']]}
                />
              </div>
            )}
            {wall.src && (() => {
              const veil = theme === 'dark' ? wall.veilDark : wall.veilLight
              const inked = theme === 'dark' || inkFor(wall, false) === 'light'
              return (
                <div className="set-row">
                  <div className="set-label">
                    <span>背景浓淡</span>
                    <em>{inked ? '往右压暗，正文更好读' : '往右提白，正文更好读；0 是原图本色'}</em>
                  </div>
                  <div className="set-dim-ctrl">
                    <input type="range" min="0" max={MAX_VEIL} step="0.02" value={veil}
                      aria-label="背景浓淡"
                      aria-valuetext={`${Math.round(veil * 100)}%${veil === 0 ? '（原图本色）' : ''}`}
                      style={{ '--fill': `${(veil / MAX_VEIL) * 100}%` }}
                      onChange={(e) => changeWallVeil(Number(e.target.value))} />
                    <span className="set-dim-num">{Math.round(veil * 100)}%</span>
                  </div>
                </div>
              )
            })()}
          </div>
        </>
      )
}
