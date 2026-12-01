/*
 * 页面依赖按「播放 / 资料库 / 界面」三个边界注入。App 只负责组装这三份值，页面用 hook 按需读取，不再经过 buildPageProps
 * 的单页 prop 切片。三个上下文分开后，播放状态变化不会连带所有页面一起更新；以后给页面加 memo 时，边界也由这三份值的引用稳定性决定。
 */
import { createContext, useContext } from 'react'

export const PlayerContext = createContext(null)
export const LibraryContext = createContext(null)
export const UIContext = createContext(null)

function useRequiredContext(context, name) {
  const value = useContext(context)
  if (!value) throw new Error(`${name} 只能在 App 的页面树内使用`)
  return value
}

export const usePlayer = () => useRequiredContext(PlayerContext, 'PlayerContext')
export const useLibrary = () => useRequiredContext(LibraryContext, 'LibraryContext')
export const useUI = () => useRequiredContext(UIContext, 'UIContext')
