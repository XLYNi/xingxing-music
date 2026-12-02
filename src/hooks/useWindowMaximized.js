/*
 * 窗口最大化状态：主进程事件为唯一来源，初始化时补一次快照。
 * 只服务于外壳样式，和页面/播放状态无关。
 */
import { useEffect, useState } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'

export default function useWindowMaximized() {
  const [isMaximized, setIsMaximized] = useState(false)

  useEffect(() => {
    const api = ElectronAPI()
    api
      ?.isMaximized?.()
      .then((v) => setIsMaximized(!!v))
      .catch(() => {})
    return api?.onWindowMaximized?.((v) => setIsMaximized(!!v))
  }, [])

  return isMaximized
}
