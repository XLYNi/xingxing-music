/**
 * 音源引擎更新
 *
 * 检查只读版本信息；更新动作必须由用户确认，主进程负责下载、SHA-256 校验、
 * 备份与初始化验证，验证失败会自行回滚。
 */
import { useCallback, useState } from 'react'
import { ElectronAPI } from '../../lib/trackUtils.js'

export default function useEngineUpdates() {
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const [updateResult, setUpdateResult] = useState(null)
  const [updateError, setUpdateError] = useState('')
  const [updateMessage, setUpdateMessage] = useState('')
  const [applyingEngineId, setApplyingEngineId] = useState('')

  const checkEngineUpdates = useCallback(async () => {
    if (checkingUpdates || applyingEngineId) return
    setCheckingUpdates(true)
    setUpdateError('')
    setUpdateMessage('')
    try {
      const api = ElectronAPI()
      if (!api?.lxCheckUpdates) throw new Error('当前环境不支持引擎更新检查')
      const result = await api.lxCheckUpdates()
      if (!result?.ok) throw new Error(result?.msg || '检查失败')
      setUpdateResult(result)
    } catch (err) {
      setUpdateResult(null)
      setUpdateError(err?.message || String(err))
    } finally {
      setCheckingUpdates(false)
    }
  }, [applyingEngineId, checkingUpdates])

  const applyEngineUpdate = useCallback(
    async (engine) => {
      if (!engine?.updateAvailable || applyingEngineId) return
      const name = (engine.label || '音源引擎').replace(/\s+v?\d+(?:\.\d+)*$/i, '') || '音源引擎'
      const confirmed = window.confirm(
        `更新 ${name} 到 ${engine.latestVersion}？\n\n会下载到临时文件、校验 SHA-256、备份当前脚本，再替换并初始化验证；验证失败会自动回滚。`,
      )
      if (!confirmed) return
      setApplyingEngineId(engine.id)
      setUpdateError('')
      setUpdateMessage('')
      try {
        const api = ElectronAPI()
        if (!api?.lxApplyUpdate) throw new Error('当前环境不支持引擎更新')
        const result = await api.lxApplyUpdate(engine.id)
        if (!result?.ok) throw new Error(result?.msg || '更新失败')
        setUpdateMessage(`${name} 已更新到 ${result.version}；旧版本备份在当前脚本同目录的 .bak 文件。`)
        setUpdateResult((prev) =>
          prev
            ? {
                ...prev,
                engines: prev.engines.map((item) =>
                  item.id === engine.id
                    ? {
                        ...item,
                        label: `${(item.label || '音源引擎').replace(/\s+v?\d+(?:\.\d+)*$/i, '')} ${result.version}`,
                        currentVersion: result.version,
                        currentSha256: result.sha256,
                        updateAvailable: false,
                        contentChanged: false,
                      }
                    : item,
                ),
              }
            : prev,
        )
      } catch (err) {
        setUpdateError(err?.message || String(err))
      } finally {
        setApplyingEngineId('')
      }
    },
    [applyingEngineId],
  )

  return {
    applyingEngineId,
    applyEngineUpdate,
    checkingUpdates,
    checkEngineUpdates,
    updateError,
    updateMessage,
    updateResult,
  }
}
