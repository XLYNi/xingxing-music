/**
 * 应用更新检查
 *
 * 检查、按用户确认下载、下载完成后重启安装；不自动后台拉包。
 */
import { useCallback, useEffect, useState } from 'react'
import { ElectronAPI } from '../../lib/trackUtils.js'

export default function useAppUpdate() {
  const [checkingAppUpdate, setCheckingAppUpdate] = useState(false)
  const [appUpdateMsg, setAppUpdateMsg] = useState('')
  const [updateState, setUpdateState] = useState(null)

  useEffect(() => {
    let alive = true
    // 首屏先拿一次快照，设置页不用等用户点“检查更新”才能显示更新源。
    Promise.resolve(ElectronAPI()?.getAppUpdateStatus?.())
      .then((state) => {
        if (alive && state && state.ok !== false) setUpdateState(state)
      })
      .catch(() => {})
    const off = ElectronAPI()?.onAppUpdateStatus?.((state) => {
      if (!state) return
      setUpdateState(state)
      if (state.message) setAppUpdateMsg(state.message)
    })
    return () => {
      alive = false
      off?.()
    }
  }, [])

  const checkAppUpdate = useCallback(async () => {
    if (checkingAppUpdate) return
    setCheckingAppUpdate(true)
    setAppUpdateMsg('')
    try {
      const r = await ElectronAPI()?.checkAppUpdate?.()
      setUpdateState(r || null)
      setAppUpdateMsg(r?.message || (r?.ok ? '检查完成' : '检查失败'))
    } catch (err) {
      setAppUpdateMsg(err?.message || '检查更新失败')
    } finally {
      setCheckingAppUpdate(false)
    }
  }, [checkingAppUpdate])

  const downloadUpdate = useCallback(async () => {
    const r = await ElectronAPI()?.downloadAppUpdate?.()
    setUpdateState(r || null)
    if (r?.message) setAppUpdateMsg(r.message)
  }, [])

  const installUpdate = useCallback(async () => {
    const r = await ElectronAPI()?.installAppUpdate?.()
    if (r?.message) setAppUpdateMsg(r.message)
  }, [])

  return {
    checkingAppUpdate,
    appUpdateMsg,
    checkAppUpdate,
    downloadUpdate,
    installUpdate,
    updateState,
  }
}
