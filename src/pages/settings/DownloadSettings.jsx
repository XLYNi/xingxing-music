/**
 * 设置 · 下载与存储
 *
 * 下载目录、并发数、监听曲库文件夹与页面缓存清理。
 */
import { useState } from 'react'
import SegLiquid from '../../ui/SegLiquid.jsx'
import { ElectronAPI } from '../../lib/trackUtils.js'
import { useSettings, useAppActions } from '../../ui/AppContexts.jsx'
import SettingsGroup from './SettingsGroup.jsx'
import { errorText } from '../../lib/errorText.js'

export default function DownloadSettings() {
  const { changeDownloadPrefs, changeLibraryWatch, downloadPrefs, libraryWatch } = useSettings()
  const { setToast } = useAppActions()
  const [pickingDir, setPickingDir] = useState(false)
  const [clearingCache, setClearingCache] = useState(false)

  async function chooseDownloadDir() {
    if (pickingDir) return
    setPickingDir(true)
    try {
      const r = await ElectronAPI()?.chooseDownloadsDir?.()
      if (!r?.ok || !r.dir) return
      await changeDownloadPrefs({ dir: r.dir })
    } finally {
      setPickingDir(false)
    }
  }

  async function addWatchFolder() {
    const r = await ElectronAPI()?.chooseLibraryWatchFolder?.()
    if (!r?.ok || !r.folder) return
    if (libraryWatch.folders.includes(r.folder)) {
      setToast({ text: '这个文件夹已在监听列表中' })
      return
    }
    if (libraryWatch.folders.length >= 8) {
      setToast({ text: '最多监听 8 个文件夹' })
      return
    }
    await changeLibraryWatch([...libraryWatch.folders, r.folder])
  }

  async function clearAppCache() {
    if (clearingCache) return
    setClearingCache(true)
    try {
      const r = await ElectronAPI()?.clearAppCache?.()
      if (!r?.ok) throw new Error(r?.msg || '缓存清理失败')
      setToast({ text: '缓存已清理，界面资源会在下次加载时重新获取' })
    } catch (err) {
      setToast({ text: errorText(err, '缓存清理失败') })
    } finally {
      setClearingCache(false)
    }
  }

  return (
    <SettingsGroup id="downloads" title="下载与存储">
      <div className="set-row set-row-stack">
        <div className="set-label">
          <span>下载目录</span>
          <em>新下载落到这里；已下载文件不会随目录切换自动搬走</em>
        </div>
        <div className="set-path-line">
          <code className="set-path" title={downloadPrefs.dir || '应用数据目录/downloads'}>
            {downloadPrefs.dir || '默认：应用数据目录/downloads'}
          </code>
        </div>
        <div className="set-inline-controls">
          <button type="button" className="set-mini-btn" onClick={chooseDownloadDir} disabled={pickingDir}>
            {pickingDir ? '选择中…' : '选择目录'}
          </button>
          <button type="button" className="set-mini-btn" onClick={() => ElectronAPI()?.openDownloadsDir?.()}>
            打开目录
          </button>
          <button
            type="button"
            className="set-mini-btn"
            onClick={() => changeDownloadPrefs({ dir: '' })}
            disabled={!downloadPrefs.dir}
          >
            恢复默认
          </button>
        </div>
      </div>
      <div className="set-row set-row-stack">
        <div className="set-label">
          <span>同时下载</span>
          <em>下载本体并发数；同名文件的落盘与重命名仍会串行收口</em>
        </div>
        <SegLiquid
          value={String(downloadPrefs.concurrency || 3)}
          onChange={(v) => changeDownloadPrefs({ concurrency: Number(v) })}
          items={[
            ['1', '1 首'],
            ['2', '2 首'],
            ['3', '3 首'],
          ]}
        />
      </div>
      <div className="set-row set-row-stack">
        <div className="set-label">
          <span>监听曲库文件夹</span>
          <em>文件夹里新增或改过标签的音频会自动并入本地曲库；删除磁盘文件不会自动删曲库记录</em>
        </div>
        {libraryWatch.folders.length ? (
          <ul className="set-folder-list">
            {libraryWatch.folders.map((/** @type {string} */ folder) => (
              <li key={folder} className="set-folder-item">
                <code className="set-path" title={folder}>
                  {folder}
                </code>
                <button
                  type="button"
                  className="set-mini-btn"
                  onClick={() =>
                    changeLibraryWatch(
                      libraryWatch.folders.filter((/** @type {string} */ item) => item !== folder),
                    )
                  }
                >
                  停止监听
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="set-inline-note">还没有监听目录；添加后立即扫描一次，之后在后台增量监听。</p>
        )}
        <div className="set-inline-controls">
          <button
            type="button"
            className="set-mini-btn"
            onClick={addWatchFolder}
            disabled={libraryWatch.folders.length >= 8}
          >
            添加文件夹
          </button>
          <button
            type="button"
            className="set-mini-btn"
            onClick={() => ElectronAPI()?.retryLibraryWatch?.()}
            disabled={!libraryWatch.folders.length}
          >
            立即重扫
          </button>
        </div>
      </div>
      <div className="set-row">
        <div className="set-label">
          <span>清理应用缓存</span>
          <em>清理 Chromium 页面缓存与代码缓存，不动登录态、设置、曲库和已下载文件</em>
        </div>
        <button type="button" className="set-action-btn" onClick={clearAppCache} disabled={clearingCache}>
          {clearingCache ? '清理中…' : '立即清理'}
        </button>
      </div>
    </SettingsGroup>
  )
}
