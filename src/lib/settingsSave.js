/**
 * 设置写盘
 *
 * 设置页所有写入都走同一条路径：先乐观更新界面，写盘失败再回滚并弹 toast。
 * 把这条路径收成两个工厂函数，避免每加一个偏好字段就复制一遍 try/catch。
 */
import { ElectronAPI } from './trackUtils.js'

/** @typedef {import('../types/settings').SettingsSaveResult} SettingsSaveResult */
/** @typedef {(toast: import('../types/settings').ToastMessage) => void} ToastFn */

/**
 * 统一的写盘包装：调用主进程 `setUISettings`，把 IPC 异常也折成 `{ ok: false }`。
 * @param {ToastFn} setToast
 * @returns {(patch: Record<string, unknown>, failMessage: string) => Promise<SettingsSaveResult>}
 */
export function createSettingsPatchWriter(setToast) {
  return (patch, failMessage) =>
    Promise.resolve(ElectronAPI()?.setUISettings?.(patch))
      .then((r) => {
        if (r && r.ok === false) setToast({ text: r.msg || failMessage })
        return r || { ok: false }
      })
      .catch(() => {
        setToast({ text: failMessage })
        return { ok: false }
      })
}

/**
 * 生成「乐观写入 + 失败回滚」的偏好更新函数。
 *
 * 写盘内容由 `sendWhole` 决定：播放/下载/系统偏好只发 patch（主进程做合并），
 * 音源/快捷键必须发归一化后的完整值（主进程整体替换）。发错会导致设置被截断。
 *
 * @template {object} T
 * @param {{
 *   ref: { current: T },
 *   set: import('react').Dispatch<import('react').SetStateAction<T>>,
 *   key: string,
 *   failMessage: string,
 *   save: (patch: Record<string, unknown>, failMessage: string) => Promise<SettingsSaveResult>,
 *   normalize?: (next: T) => T,
 *   sendWhole?: boolean,
 * }} args
 * @returns {(patch: Partial<T>) => Promise<SettingsSaveResult>}
 */
export function createOptimisticChanger({ ref, set, key, failMessage, save, normalize, sendWhole = false }) {
  /** @param {Partial<T>} patch */
  return async (patch) => {
    if (!patch || typeof patch !== 'object') return { ok: true }
    const prev = ref.current
    const merged = /** @type {T} */ ({ ...prev, ...patch })
    const next = normalize ? normalize(merged) : merged
    ref.current = next
    set(next)
    const r = await save(sendWhole ? { [key]: next } : { [key]: patch }, failMessage)
    if (r.ok === false) {
      ref.current = prev
      set(prev)
    }
    return r
  }
}
