/*
 * 搜索会话
 *
 * 一个 sessionId 覆盖一轮搜索的所有音源：改词、清空、超时都整轮取消，
 * 避免旧 IPC 继续占用主进程连接。卸载时也要取消，不留悬挂请求。
 */
import { useCallback, useEffect, useRef } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'

export default function useSearchSession() {
  const searchSessionRef = useRef('')
  const searchSessionSeqRef = useRef(0)
  /** @type {(sessionId: string) => void} */
  const cancelSession = useCallback((sessionId) => {
    if (!sessionId) return
    ElectronAPI()?.searchCancel?.(sessionId)
    if (searchSessionRef.current === sessionId) searchSessionRef.current = ''
  }, [])
  /** @type {() => string} */
  const beginSearchSession = useCallback(() => {
    // 新搜索先取消上一轮，避免旧 IPC 继续占用主进程连接。
    cancelSession(searchSessionRef.current)
    searchSessionSeqRef.current += 1
    const id = `search-${Date.now().toString(36)}-${searchSessionSeqRef.current}`
    searchSessionRef.current = id
    return id
  }, [cancelSession])
  useEffect(() => () => cancelSession(searchSessionRef.current), [cancelSession])
  return { searchSessionRef, beginSearchSession, cancelSession }
}
