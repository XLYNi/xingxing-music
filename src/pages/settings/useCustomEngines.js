/**
 * 设置 · 自定义音源数据
 *
 * 所有文件读写、脚本校验和子进程启停都在主进程；这里只维护列表、忙碌状态和错误。
 */
import { useCallback, useEffect, useState } from 'react'
import { ElectronAPI } from '../../lib/trackUtils.js'
import { errorText } from '../../lib/errorText.js'

/** @typedef {{ id: string, label: string, enabled: boolean, platforms?: string[], description?: string, fileExists?: boolean, integrityOk?: boolean, sha256?: string, originalName?: string, version?: string, size?: number }} CustomEngine */

export default function useCustomEngines() {
  const [engines, setEngines] = useState(/** @type {CustomEngine[]} */ ([]))
  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(false)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    const api = ElectronAPI()
    if (!api?.lxListCustomEngines) {
      setError('当前环境不支持自定义音源，请重启应用后再试')
      setLoading(false)
      return []
    }
    try {
      const result = await api.lxListCustomEngines()
      if (!result?.ok) throw new Error(result?.msg || '读取自定义音源失败')
      setEngines(result.engines || [])
      setError('')
      return result.engines || []
    } catch (err) {
      setError(errorText(err, '读取自定义音源失败'))
      return []
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  const importEngine = useCallback(async () => {
    const api = ElectronAPI()
    if (!api?.lxImportCustomEngine) throw new Error('当前环境不支持导入自定义音源，请重启应用后再试')
    setImporting(true)
    try {
      const result = await api.lxImportCustomEngine()
      if (result?.canceled) return result
      if (!result?.ok) throw new Error(result?.msg || '导入失败')
      await refresh()
      return result
    } finally {
      setImporting(false)
    }
  }, [refresh])

  const setEnabled = useCallback(
    /** @param {string} id @param {boolean} enabled */
    async (id, enabled) => {
      const api = ElectronAPI()
      if (!api?.lxSetCustomEngineEnabled) throw new Error('当前环境不支持启停自定义音源，请重启应用后再试')
      setBusyId(id)
      try {
        const result = await api.lxSetCustomEngineEnabled(id, enabled)
        if (!result?.ok) throw new Error(result?.msg || '操作失败')
        await refresh()
        return result
      } catch (err) {
        // 启用失败时主进程会回滚状态；重新拉一次，避免开关停在乐观位置。
        await refresh()
        throw err
      } finally {
        setBusyId('')
      }
    },
    [refresh],
  )

  const remove = useCallback(
    /** @param {string} id */
    async (id) => {
      const api = ElectronAPI()
      if (!api?.lxRemoveCustomEngine) throw new Error('当前环境不支持删除自定义音源，请重启应用后再试')
      setBusyId(id)
      try {
        const result = await api.lxRemoveCustomEngine(id)
        if (!result?.ok) throw new Error(result?.msg || '删除失败')
        await refresh()
        return result
      } catch (err) {
        await refresh()
        throw err
      } finally {
        setBusyId('')
      }
    },
    [refresh],
  )

  return {
    busyId,
    engines,
    error,
    importEngine,
    importing,
    loading,
    refresh,
    remove,
    setEnabled,
  }
}
