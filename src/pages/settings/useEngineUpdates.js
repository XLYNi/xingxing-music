/**
 * 音源引擎更新检查
 *
 * 只读远端版本、哈希与下载地址；不下载、不替换、不执行新脚本。
 * 下载链接只交给用户复制，后续操作由用户自行决定。
 */
import { useCallback, useState } from 'react'
import { ElectronAPI } from '../../lib/trackUtils.js'
import { copyText } from './clipboard.js'

/** @typedef {import('../../types/electronApi').EngineUpdateResult} EngineUpdateResult */
/** @typedef {import('../../types/electronApi').EngineUpdateInfo} EngineUpdateInfo */

export default function useEngineUpdates() {
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const [updateResult, setUpdateResult] = useState(/** @type {EngineUpdateResult | null} */ (null))
  const [updateError, setUpdateError] = useState('')
  const [updateMessage, setUpdateMessage] = useState('')

  const checkEngineUpdates = useCallback(async () => {
    if (checkingUpdates) return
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
      setUpdateError(err instanceof Error ? err.message : String(err))
    } finally {
      setCheckingUpdates(false)
    }
  }, [checkingUpdates])

  const copyEngineDownload = useCallback(async (/** @type {EngineUpdateInfo} */ engine) => {
    const url = String(engine?.downloadUrl || '')
    if (!url) {
      setUpdateMessage('')
      setUpdateError('这次检查没有返回可用的下载地址')
      return
    }
    try {
      await copyText(url)
      setUpdateError('')
      setUpdateMessage(`已复制 ${engine.label || '音源引擎'} 的下载链接`)
    } catch (err) {
      setUpdateMessage('')
      setUpdateError(`复制失败，请手动选中链接复制：${err instanceof Error ? err.message : String(err)}`)
    }
  }, [])

  return {
    checkingUpdates,
    checkEngineUpdates,
    copyEngineDownload,
    updateError,
    updateMessage,
    updateResult,
  }
}
