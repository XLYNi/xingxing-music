/*
 * AppearanceContext 的值构造：主题、字号、液态玻璃、减少动效、关窗行为与壁纸。
 *
 * 外观与壁纸只影响设置页和根节点样式；独立成层后，改壁纸或主题不会
 * 带着账号、搜索、资料库和播放页一起重渲染。
 */
import { useMemo } from 'react'

/**
 * @typedef {Object} AppearanceContextArgs
 * @property {(value: string) => Promise<void>} changeCloseAction
 * @property {(value: number) => Promise<void>} changeFontScale
 * @property {(value: number) => void} changeLiquidGlass
 * @property {(value: boolean) => void} changeReduceMotion
 * @property {(value: string) => void} changeTheme
 * @property {(value: number) => void} changeWallVeil
 * @property {(id: string) => void} chooseWallPreset
 * @property {string} closeAction
 * @property {number} fontScale
 * @property {number} liquidGlass
 * @property {() => void} openLiveWall
 * @property {(event: import('react').ChangeEvent<HTMLInputElement>) => Promise<void>} pickWall
 * @property {() => void} resetWall
 * @property {string} theme
 * @property {string} themeMode
 * @property {import('../ui/customWall.js').WallState} wall
 * @property {import('react').RefObject<HTMLInputElement | null>} wallInputRef
 * @property {boolean} reduceMotion
 */

/** @param {AppearanceContextArgs} args */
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
  themeMode,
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
      themeMode,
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
      themeMode,
      wall,
      wallInputRef,
      reduceMotion,
    ],
  )
}
