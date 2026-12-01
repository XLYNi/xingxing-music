/**
 * 应用更新检查
 *
 * 只检查、不下载安装：更新包由用户自行获取，这里只回显主进程的检查结果。
 */
import { useCallback, useState } from 'react'
import { ElectronAPI } from '../../lib/trackUtils.js'

export default function useAppUpdate() {
  const [checkingAppUpdate, setCheckingAppUpdate] = useState(false)
  const [appUpdateMsg, setAppUpdateMsg] = useState('')

  const checkAppUpdate = useCallback(async () => {
    if (checkingAppUpdate) return
    setCheckingAppUpdate(true)
    setAppUpdateMsg('')
    try {
      const r = await ElectronAPI()?.checkAppUpdate?.()
      setAppUpdateMsg(r?.message || (r?.ok ? '检查完成' : '检查失败'))
    } catch (err) {
      setAppUpdateMsg(err?.message || '检查更新失败')
    } finally {
      setCheckingAppUpdate(false)
    }
  }, [checkingAppUpdate])

  return { checkingAppUpdate, appUpdateMsg, checkAppUpdate }
}
