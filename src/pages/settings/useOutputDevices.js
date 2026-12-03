/**
 * 音频输出设备枚举
 *
 * devicechange 时自动刷新；不支持 enumerateDevices 的环境给出可读提示，
 * 播放层仍会退回系统默认输出。
 */
import { useCallback, useEffect, useState } from 'react'
import { errorText } from '../../lib/errorText.js'

export default function useOutputDevices() {
  const [outputDevices, setOutputDevices] = useState(/** @type {MediaDeviceInfo[]} */ ([]))
  const [outputError, setOutputError] = useState('')

  const refresh = useCallback(() => {
    const media = navigator.mediaDevices
    if (!media?.enumerateDevices) {
      setOutputError('当前环境不支持枚举输出设备')
      return Promise.resolve()
    }
    return media
      .enumerateDevices()
      .then((list) => {
        setOutputDevices(list.filter((/** @type {MediaDeviceInfo} */ d) => d.kind === 'audiooutput'))
        setOutputError('')
      })
      .catch((err) => setOutputError(errorText(err, '读取输出设备失败')))
  }, [])

  useEffect(() => {
    const media = navigator.mediaDevices
    if (!media?.enumerateDevices) {
      setOutputError('当前环境不支持枚举输出设备')
      return undefined
    }
    refresh()
    media.addEventListener?.('devicechange', refresh)
    return () => {
      media.removeEventListener?.('devicechange', refresh)
    }
  }, [refresh])

  return { outputDevices, outputError, refreshOutputDevices: refresh }
}
