/*
 * AppearanceContext 的值构造：主题、字号、液态玻璃、减少动效、关窗行为与壁纸。
 *
 * 外观与壁纸只影响设置页和根节点样式；独立成层后，改壁纸或主题不会
 * 带着账号、搜索、资料库和播放页一起重渲染。
 */
import { useMemo } from 'react'

export default function useAppearanceContextValue({
  changeCloseAction,
  changeFontScale,
  changeLiquidGlass,
  changeReduceMotion,
  changeTheme,
  changeWallVeil,
  chooseWallPreset,
  closeAction,
  fontScale,
  liquidGlass,
  openLiveWall,
  pickWall,
  resetWall,
  theme,
  wall,
  wallInputRef,
  reduceMotion,
}) {
  return useMemo(
    () => ({
      changeCloseAction,
      changeFontScale,
      changeLiquidGlass,
      changeReduceMotion,
      changeTheme,
      changeWallVeil,
      chooseWallPreset,
      closeAction,
      fontScale,
      liquidGlass,
      openLiveWall,
      pickWall,
      resetWall,
      theme,
      wall,
      wallInputRef,
      reduceMotion,
    }),
    [
      changeCloseAction,
      changeFontScale,
      changeLiquidGlass,
      changeReduceMotion,
      changeTheme,
      changeWallVeil,
      chooseWallPreset,
      closeAction,
      fontScale,
      liquidGlass,
      openLiveWall,
      pickWall,
      resetWall,
      theme,
      wall,
      wallInputRef,
      reduceMotion,
    ],
  )
}
