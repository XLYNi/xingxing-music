/**
 * 应用更新检查
 *
 * 检查、按用户确认下载、下载完成后重启安装；不自动后台拉包。
 */
import { useCallback, useEffect, useState } from 'react'
import { ElectronAPI } from '../../lib/trackUtils.js'
import { errorText } from '../../lib/errorText.js'

/**
 * @typedef {Object} AppUpdateState
 * @property {boolean} [ok]
 * @property {string} [state]
 * @property {string} [message]
 * @property {number} [downloadProgress]
 * @property {string} [feedHost]
 */

export default function useAppUpdate() {
  const [checkingAppUpdate, setCheckingAppUpdate] = useState(false)
  const [updateBusy, setUpdateBusy] = useState(false)
  const [appUpdateMsg, setAppUpdateMsg] = useState('')
  const [updateState, setUpdateState] = useState(/** @type {AppUpdateState | null} */ (null))

  useEffect(() => {
    let alive = true
    // 首屏先拿一次快照，设置页不用等用户点“检查更新”才能显示更新源。
    Promise.resolve(ElectronAPI()?.getAppUpdateStatus?.())
      .then((state) => {
        if (alive && state && state.ok !== false) setUpdateState(state)
      })
      .catch(() => {})
    const off = ElectronAPI()?.onAppUpdateStatus?.((/** @type {AppUpdateState} */ state) => {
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
      // 只在新结果存在时覆盖，避免 IPC 返回空把已经显示的状态清掉。
      if (r) setUpdateState(r)
      setAppUpdateMsg(r?.message || (r?.ok ? '检查完成' : '检查失败'))
    } catch (err) {
      setAppUpdateMsg(errorText(err, '检查更新失败'))
    } finally {
      setCheckingAppUpdate(false)
    }
  }, [checkingAppUpdate])

  const downloadUpdate = useCallback(async () => {
    if (updateBusy) return
    setUpdateBusy(true)
    try {
      const r = await ElectronAPI()?.downloadAppUpdate?.()
      if (r) setUpdateState(r)
      if (r?.message) setAppUpdateMsg(r.message)
    } catch (err) {
      setAppUpdateMsg(errorText(err, '下载更新失败'))
    } finally {
      setUpdateBusy(false)
    }
  }, [updateBusy])

  const installUpdate = useCallback(async () => {
    if (updateBusy) return
    setUpdateBusy(true)
    try {
      const r = await ElectronAPI()?.installAppUpdate?.()
      if (r?.message) setAppUpdateMsg(r.message)
      // 安装成功会立刻重启进程，这里不重置 busy，避免按钮再次可点。
      if (r?.ok === false) setUpdateBusy(false)
    } catch (err) {
      setAppUpdateMsg(errorText(err, '安装更新失败'))
      setUpdateBusy(false)
    }
  }, [updateBusy])

  return {
    checkingAppUpdate,
    updateBusy,
    appUpdateMsg,
    checkAppUpdate,
    downloadUpdate,
    installUpdate,
    updateState,
  }
}
