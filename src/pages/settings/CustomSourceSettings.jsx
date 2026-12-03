/**
 * 设置 · 自定义音源
 *
 * 导入 LX Music 兼容的 .js 脚本。导入只保存和做语法检查，默认不启用；用户手动
 * 打开开关后才在独立子进程里加载，并作为 CCNET 失败后的补充取流源。
 */
import { useConfirm } from '../../ui/ConfirmDialog.jsx'
import { useAppActions } from '../../ui/AppContexts.jsx'
import SettingsGroup from './SettingsGroup.jsx'
import SetSwitch from './SetSwitch.jsx'
import useCustomEngines from './useCustomEngines.js'
import { LX_SOURCE_LABELS } from './constants.js'

/** @typedef {{ id: string, label: string, enabled: boolean, platforms?: string[], description?: string, fileExists?: boolean, integrityOk?: boolean, sha256?: string, originalName?: string, version?: string, size?: number }} CustomEngine */

/** @param {number | undefined} bytes */
function formatSize(bytes) {
  const n = Number(bytes) || 0
  if (!n) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

/** @param {string[] | undefined} platforms */
function platformText(platforms) {
  if (!platforms?.length) return '启用后读取脚本声明平台'
  return `支持平台：${platforms
    .map(
      (/** @type {string} */ id) =>
        /** @type {Record<string, string>} */ (LX_SOURCE_LABELS)[id] || id.toUpperCase(),
    )
    .join(' / ')}`
}

export default function CustomSourceSettings() {
  const { setToast } = useAppActions()
  const confirm = useConfirm()
  const { busyId, engines, error, importEngine, importing, loading, remove, setEnabled } = useCustomEngines()

  async function handleImport() {
    try {
      const result = await importEngine()
      if (result?.canceled) return
      setToast({
        text: result?.duplicate
          ? `相同脚本已在列表中：${result.engine?.label || '自定义音源'}`
          : `已导入“${result?.engine?.label || '自定义音源'}”，当前未启用`,
      })
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : '导入自定义音源失败' })
    }
  }

  /** @param {CustomEngine} engine @param {boolean} on */
  async function handleToggle(engine, on) {
    try {
      await setEnabled(engine.id, on)
      setToast({
        text: on ? `已启用“${engine.label}”：CCNET 失败后、星海之前尝试` : `已停用“${engine.label}”`,
      })
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : '自定义音源操作失败' })
    }
  }

  /** @param {CustomEngine} engine */
  async function handleRemove(engine) {
    const ok = await confirm({
      title: `删除“${engine.label}”？`,
      message: '本地脚本和启用状态都会被移除；已经播放的内容不受影响。',
      confirmText: '删除',
      danger: true,
    })
    if (!ok) return
    try {
      await remove(engine.id)
      setToast({ text: `已删除“${engine.label}”` })
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : '删除自定义音源失败' })
    }
  }

  return (
    <SettingsGroup
      id="custom-sources"
      title="自定义音源"
      note={
        <p className="settings-group-note">
          导入 LX Music 兼容的 .js 脚本，导入后默认不启用。脚本只接入取流，不新增搜索平台；歌词仍走现有官方/QQ
          兜底。脚本在独立子进程中运行，不能读取用户文件，但仍可访问公网；只导入你信任的脚本，风险由你自行承担。
        </p>
      }
    >
      <div className="set-row">
        <div className="set-label">
          <span>导入 .js 音源脚本</span>
          <em>支持 LX 的 request / inited 协议；导入时只做语法检查，不执行脚本</em>
        </div>
        <button
          type="button"
          className="soft-btn"
          onClick={handleImport}
          disabled={importing || Boolean(busyId)}
        >
          {importing ? '导入中…' : '导入音源'}
        </button>
      </div>

      {loading && (
        <div className="set-row">
          <div className="set-label">
            <span>正在读取自定义音源…</span>
          </div>
        </div>
      )}

      {!loading && error && <div className="tip-box error">{error}</div>}

      {!loading &&
        !error &&
        engines.map((/** @type {CustomEngine} */ engine) => (
          <div className="set-row set-row-stack" key={engine.id}>
            <div className="set-label">
              <span>{engine.label}</span>
              <em>
                {engine.enabled
                  ? '已启用：CCNET 失败后、星海之前，按导入顺序尝试；失败会自动回落'
                  : '已导入，未启用'}
              </em>
              <em>{platformText(engine.platforms)}</em>
              {engine.description && <em>{engine.description}</em>}
              {!engine.fileExists && <em>脚本文件缺失，请删除后重新导入</em>}
              {engine.fileExists && engine.integrityOk === false && (
                <em>脚本文件已被修改，SHA-256 校验不通过；请重新导入原脚本或删除</em>
              )}
            </div>
            <div className="set-inline-controls">
              <SetSwitch
                checked={engine.enabled}
                onChange={(/** @type {boolean} */ on) => handleToggle(engine, on)}
                label={`启用 ${engine.label}`}
                disabled={
                  ((!engine.fileExists || engine.integrityOk === false) && !engine.enabled) ||
                  Boolean(busyId) ||
                  importing
                }
              />
              <button
                type="button"
                className="set-mini-btn"
                onClick={() => handleRemove(engine)}
                disabled={Boolean(busyId) || importing}
              >
                删除
              </button>
            </div>
            <div className="set-path-line">
              <code className="set-path" title={engine.sha256}>
                {engine.originalName} · v{engine.version} · {formatSize(engine.size)} · SHA-256{' '}
                {String(engine.sha256 || '').slice(0, 12)}…
              </code>
            </div>
          </div>
        ))}

      {!loading && !error && !engines.length && (
        <div className="set-row">
          <div className="set-label">
            <span>还没有自定义音源</span>
            <em>点上方“导入音源”选择一个 .js 脚本；导入后不会自动启用</em>
          </div>
        </div>
      )}
    </SettingsGroup>
  )
}
