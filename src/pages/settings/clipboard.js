/*
 * 剪贴板写入：优先异步 Clipboard API，失败时回退到 execCommand。
 *
 * Electron 的权限策略默认拒绝 clipboard-sanitized-write；如果这里直接 await
 * writeText，一旦被拒绝就会跳过下面的兜底，用户看到的是“复制失败”。依赖可注入，
 * 便于在 Node 测试里覆盖成功、拒绝和兜底失败三条路径。
 */
/**
 * @typedef {Object} CopyTextOptions
 * @property {{ writeText?: (text: string) => Promise<void> }} [clipboard]
 * @property {Pick<Document, 'createElement' | 'body' | 'execCommand'>} [document]
 */

/**
 * @param {string} text
 * @param {CopyTextOptions} [options]
 */
export async function copyText(text, options = {}) {
  const { clipboard, document: doc } = options
  const g = /** @type {any} */ (globalThis)
  const clipboardApi = clipboard === undefined ? g.navigator?.clipboard : clipboard
  if (clipboardApi?.writeText) {
    try {
      await clipboardApi.writeText(text)
      return
    } catch {
      // 权限拒绝或非安全上下文：继续走同步兜底。
    }
  }

  const target = doc === undefined ? g.document : doc
  if (!target?.createElement || !target?.body) throw new Error('当前环境不支持写入剪贴板')
  if (typeof target.execCommand !== 'function') throw new Error('当前环境不支持写入剪贴板')

  const textarea = target.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.top = '-9999px'
  target.body.appendChild(textarea)
  textarea.select()
  let copied = false
  try {
    copied = target.execCommand('copy')
  } finally {
    textarea.remove()
  }
  if (!copied) throw new Error('当前环境不允许写入剪贴板')
}
