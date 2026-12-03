/*
 * IPC 统一异常出口。`ipcMain.handle` 抛出的异常如果直接冒泡，渲染层拿到的是 rejected Promise；而各 handler 自己失败时返回 `{ ok:false, msg }`，
 * 同一种失败出现两套形状。这里在注册层统一兜底：异常一律转成 `{ ok:false, msg }`，并保留通道日志。成功返回值不强行包 `{ok}`——列表、设置对象、data URL
 * 等已有大量按类型消费的调用，语义空值（如无封面 null）也保持原契约，避免为了形状统一引入大面积兼容层。
 */

/** @param {unknown} err */
function normalizeError(err) {
  if (err == null) return 'IPC 调用失败'
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'object' && err && 'message' in err && typeof err.message === 'string' && err.message) {
    return err.message
  }
  if (typeof err === 'string' && err) return err
  if (typeof err === 'number' || typeof err === 'boolean') return String(err)
  try {
    const text = JSON.stringify(err)
    if (text && text !== '{}' && text !== 'null') return text
  } catch {}
  return 'IPC 调用失败'
}

const installed = new WeakSet()

/**
 * @param {import('electron').IpcMain} ipcMain
 * @param {{ isTrustedSender?: (event: import('electron').IpcMainInvokeEvent, channel: string) => boolean }} [options]
 */
function installIpcResultContract(ipcMain, { isTrustedSender } = {}) {
  if (!ipcMain || installed.has(ipcMain)) return
  const rawHandle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) =>
    rawHandle(channel, async (event, ...args) => {
      // 注册层统一拒绝非本应用窗口/子 frame 的 invoke
      // 各业务模块自己的 sender 校验继续保留，形成第二道防线。
      if (isTrustedSender && !isTrustedSender(event, channel)) {
        console.warn(`[星星Music] IPC ${channel} 拒绝未授权 sender`)
        return { ok: false, msg: '拒绝未授权的 IPC 调用' }
      }
      try {
        return await listener(event, ...args)
      } catch (/** @type {any} */ err) {
        console.error(`[星星Music] IPC ${channel} 失败:`, normalizeError(err))
        return { ok: false, msg: normalizeError(err) }
      }
    })
  installed.add(ipcMain)
}

module.exports = { installIpcResultContract, normalizeError }
