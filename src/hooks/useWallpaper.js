import { useEffect, useRef, useState } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'
import {
  getWall,
  setWallVeil,
  setWallSrc,
  setWallPreset,
  setWallLive,
  fileToWallDataUrl,
  inkFor,
  setWallInk,
} from '../ui/customWall.js'
import { DEFAULT_WALL_PRESET } from '../ui/wallPresets.js'

/* 整窗壁纸、动态壁纸弹层与 Wallpaper Engine 扫描。
   这里只处理壁纸状态与主进程壁纸 IPC。 */
export default function useWallpaper({ theme, setToast }) {
  // 自定义整窗背景：图片压成 dataURL 存 localStorage，壁纸层与设置页共用一套状态
  const [wall, setWall] = useState(() => getWall())
  const wallInputRef = useRef(null)
  const pickWall = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const { dataUrl, lum } = await fileToWallDataUrl(file)
      setWall(setWallSrc(dataUrl, lum))
      setToast({ text: '壁纸已更换' })
    } catch (err) {
      setToast({ text: err?.message === '不是图片' ? '请选择图片文件' : '这张图存不下，换一张小一点的' })
    }
  }
  const resetWall = () => {
    setWall(setWallPreset(DEFAULT_WALL_PRESET, true))
    setToast({ text: '已恢复默认壁纸' })
  }
  const chooseWallPreset = (id) => {
    setWall(setWallPreset(id))
    setToast({ text: '壁纸已更换' })
  }
  const changeWallVeil = (v) => setWall(setWallVeil(theme === 'dark', v))
  const changeWallInk = (m) => setWall(setWallInk(m))

  // 动态壁纸弹层：本地视频 / 实况图 / Wallpaper Engine 工程共用一层。
  // 主进程负责复制素材、扫描工程并回 wall-asset / wall-project URL，渲染层只存 URL。
  const [liveDialog, setLiveDialog] = useState(null)
  const [liveBusy, setLiveBusy] = useState(false)
  // 扫描/导入是跨秒异步；关闭弹层或重新扫描后，旧结果不能把弹层重新打开。
  const liveEpochRef = useRef(0)
  const nextLiveEpoch = () => ++liveEpochRef.current
  // 外部（App/互斥层）直接 setLiveDialog(null) 关弹层时，同样要让在途扫描失效。
  useEffect(() => {
    if (!liveDialog) liveEpochRef.current++
  }, [liveDialog])

  const hasElectron = () => !!ElectronAPI?.()?.wallpaperPickDynamic
  const openLiveWall = () => {
    if (!hasElectron()) {
      setToast({ text: '动态壁纸需要在桌面版星星Music里使用' })
      return
    }
    nextLiveEpoch()
    setLiveDialog({ stage: 'menu', projects: null, msg: '', unsupported: 0 })
  }
  const chooseLocalLive = async () => {
    if (!hasElectron()) return
    const epoch = nextLiveEpoch()
    setLiveBusy(true)
    try {
      const r = await ElectronAPI().wallpaperPickDynamic()
      if (epoch !== liveEpochRef.current) return
      if (r?.ok) {
        setWall(setWallLive(r))
        setLiveDialog(null)
        setToast({ text: r.kind === 'live' ? '实况图已设为壁纸' : '动态壁纸已更换' })
      } else if (!r?.canceled) {
        setLiveDialog((d) => ({ ...(d || { stage: 'menu' }), msg: r?.msg || '这段素材导入失败' }))
      }
    } catch (_) {
      if (epoch === liveEpochRef.current)
        setLiveDialog((d) => ({ ...(d || { stage: 'menu' }), msg: '导入动态壁纸失败' }))
    } finally {
      if (epoch === liveEpochRef.current) setLiveBusy(false)
    }
  }
  const loadWeProjects = async (enter = true) => {
    if (!enter) {
      nextLiveEpoch()
      setLiveBusy(false)
      setLiveDialog((d) => ({ ...(d || {}), stage: 'menu', projects: null, msg: '', unsupported: 0 }))
      return
    }
    if (!hasElectron()) return
    const epoch = nextLiveEpoch()
    setLiveBusy(true)
    setLiveDialog((d) => ({
      ...(d || {}),
      stage: 'we',
      projects: null,
      msg: '正在扫描 Wallpaper Engine…',
      unsupported: 0,
    }))
    try {
      const r = await ElectronAPI().wallpaperScanWe()
      if (epoch !== liveEpochRef.current) return
      setLiveDialog((d) => ({
        ...(d || {}),
        stage: 'we',
        projects: Array.isArray(r?.projects) ? r.projects : [],
        unsupported: Number(r?.unsupportedCount || 0),
        msg: r?.msg || '',
      }))
    } catch (_) {
      if (epoch === liveEpochRef.current)
        setLiveDialog((d) => ({ ...(d || {}), stage: 'we', projects: [], msg: '扫描 Wallpaper Engine 失败' }))
    } finally {
      if (epoch === liveEpochRef.current) setLiveBusy(false)
    }
  }
  const chooseWeFolder = async () => {
    if (!hasElectron()) return
    const epoch = nextLiveEpoch()
    setLiveBusy(true)
    try {
      const r = await ElectronAPI().wallpaperPickWeFolder()
      if (epoch !== liveEpochRef.current) return
      if (r?.projects?.length) {
        setLiveDialog((d) => ({
          ...(d || {}),
          stage: 'we',
          projects: r.projects,
          unsupported: Number(r?.unsupportedCount || 0),
          msg: '',
        }))
      } else if (!r?.canceled) {
        setLiveDialog((d) => ({
          ...(d || {}),
          stage: 'we',
          projects: [],
          msg: r?.msg || '这个文件夹里没有可导入的工程',
        }))
      }
    } catch (_) {
      if (epoch === liveEpochRef.current)
        setLiveDialog((d) => ({ ...(d || {}), stage: 'we', projects: [], msg: '选择工程文件夹失败' }))
    } finally {
      if (epoch === liveEpochRef.current) setLiveBusy(false)
    }
  }
  const applyWeProject = (project) => {
    nextLiveEpoch()
    if (!project?.entryUrl || !project?.supported) {
      setLiveDialog((d) => ({ ...(d || {}), msg: project?.reason || '这个工程不能直接作为壁纸播放' }))
      return
    }
    setWall(
      setWallLive({
        kind: project.type === 'web' ? 'web' : 'video',
        url: project.entryUrl,
        poster: project.previewUrl || null,
        title: project.title,
        source: 'we',
        lum: project.lum,
      }),
    )
    setLiveDialog(null)
    setToast({ text: 'Wallpaper Engine 壁纸已应用' })
  }

  // 背景太暗时把整套 token 翻成深色版（浅字 + 暗面板），否则深灰正文会沉进图里
  useEffect(() => {
    const root = document.documentElement
    if (inkFor(wall, theme === 'dark') === 'light') root.setAttribute('data-ink', 'light')
    else root.removeAttribute('data-ink')
  }, [wall, theme])

  return {
    wall,
    wallInputRef,
    pickWall,
    resetWall,
    chooseWallPreset,
    changeWallVeil,
    changeWallInk,
    liveDialog,
    setLiveDialog,
    liveBusy,
    openLiveWall,
    chooseLocalLive,
    loadWeProjects,
    chooseWeFolder,
    applyWeProject,
  }
}
