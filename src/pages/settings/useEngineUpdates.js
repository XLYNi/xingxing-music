/**
 * 音源引擎更新检查
 *
 * 只读远端版本、哈希与下载地址；不下载、不替换、不执行新脚本。
 * 下载链接只交给用户复制，后续操作由用户自行决定。
 */
import { useCallback, useState } from 'react'
import { ElectronAPI } from '../../lib/trackUtils.js'

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.top = '-9999px'
  document.body.appendChild(textarea)
  textarea.select()
  const copied = document.execCommand('copy')
  textarea.remove()
  if (!copied) throw new Error('当前环境不允许写入剪贴板')
}

export default function useEngineUpdates() {
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const [updateResult, setUpdateResult] = useState(null)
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
      setUpdateError(err?.message || String(err))
    } finally {
      setCheckingUpdates(false)
    }
  }, [checkingUpdates])

  const copyEngineDownload = useCallback(async (engine) => {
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
      setUpdateError(`复制失败，请手动选中链接复制：${err?.message || err}`)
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
