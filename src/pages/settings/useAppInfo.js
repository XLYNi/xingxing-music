/**
 * 读取应用版本与数据目录
 */
import { useEffect, useState } from 'react'
import { ElectronAPI } from '../../lib/trackUtils.js'
import { errorText } from '../../lib/errorText.js'

/** @typedef {import('../../types/electronApi').AppInfoResult} AppInfoResult */

export default function useAppInfo() {
  const [appInfo, setAppInfo] = useState(/** @type {AppInfoResult | null} */ (null))
  const [appInfoError, setAppInfoError] = useState('')

  useEffect(() => {
    let alive = true
    const api = ElectronAPI()
    if (!api?.getAppInfo) {
      setAppInfoError('当前环境不支持读取应用信息')
      return undefined
    }
    Promise.resolve(api.getAppInfo())
      .then((r) => {
        if (!alive) return
        if (r?.ok === false) throw new Error(r.msg || '读取应用信息失败')
        setAppInfo(r)
      })
      .catch((err) => alive && setAppInfoError(errorText(err)))
    return () => {
      alive = false
    }
  }, [])

  return { appInfo, appInfoError }
}
