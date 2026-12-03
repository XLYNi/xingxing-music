import { useEffect, useRef, useState } from 'react'
import { WALL_FS, VS } from './glass'
import { getWall, subscribeWall } from './customWall'
import { wallPresetById } from './wallPresets.js'
import { errorText } from '../lib/errorText.js'

/* 整窗壁纸层：用户壁纸或内置图铺满，程序化网格渐变兜底。
   面板通过 backdrop-filter 采集真实屏幕像素，壁纸层不再叠加封面，
   避免与面板内的像素互相干扰。 */
/** @param {{ dark?: boolean }} props */
export default function Wall({ dark = false }) {
  const ref = useRef(/** @type {HTMLCanvasElement | null} */ (null))
  const darkRef = useRef(dark)
  darkRef.current = dark
  const glRef = useRef(/** @type {WebGL2RenderingContext | null} */ (null))
  const [live, setLive] = useState(() => getWall().live)
  /*
   * 脏标记：WALL_FS 绘制的是「壁纸 + 渐变」静图，没有 u_time，一帧画完不再变化。
   * 只在纹理、色罩、尺寸或主题等输入变化后重画一帧。
   */
  const dirtyRef = useRef(true)
  // 供 effect 外部（组件层）唤醒一次绘制
  const wakeRef = useRef(/** @type {(() => void) | null} */ (null))
  // 上下文丢失后重建整条 WebGL 管线（否则 GPU 重置一次画布就永久空白）
  const [glEpoch, setGlEpoch] = useState(0)
  // StrictMode 会先模拟卸载再立即重挂；丢失上下文必须延迟到宏任务，重挂时取消，否则第二次 getContext 拿到的是刚被 loseContext 掉的死上下文（开发态整窗黑屏）。
  const loseTimerRef = useRef(0)
  // 色罩强度：浅色主题往白提、深色主题往黑压。订阅里改的是 store，这里跟着重渲染
  const wallState = getWall()
  const veilRef = useRef(dark ? wallState.veilDark : wallState.veilLight)
  veilRef.current = dark ? wallState.veilDark : wallState.veilLight

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    // preserveDrawingBuffer：不再每帧重绘后，缓冲区必须保留上一次结果，
    // 否则合成器取走之后画布内容会丢失。
    const glCtx = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true })
    if (!glCtx) return
    const gl = glCtx

    /** @type {WebGLProgram | null} */
    let prog = null
    try {
      const vs = gl.createShader(gl.VERTEX_SHADER)
      if (!vs) throw new Error('无法创建顶点着色器')
      gl.shaderSource(vs, VS)
      gl.compileShader(vs)
      if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS))
        throw new Error(gl.getShaderInfoLog(vs) || '顶点着色器编译失败')
      const fs = gl.createShader(gl.FRAGMENT_SHADER)
      if (!fs) throw new Error('无法创建片元着色器')
      gl.shaderSource(fs, WALL_FS)
      gl.compileShader(fs)
      if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS))
        throw new Error(gl.getShaderInfoLog(fs) || '片元着色器编译失败')
      prog = gl.createProgram()
      if (!prog) throw new Error('无法创建着色器程序')
      gl.attachShader(prog, vs)
      gl.attachShader(prog, fs)
      gl.linkProgram(prog)
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS))
        throw new Error(gl.getProgramInfoLog(prog) || '着色器程序链接失败')
      gl.deleteShader(vs)
      gl.deleteShader(fs)
    } catch (e) {
      console.error('[Wall]', errorText(e))
      return
    }

    gl.useProgram(prog)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    const aPos = gl.getAttribLocation(prog, 'a_pos')
    gl.enableVertexAttribArray(aPos)
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

    const U = {
      win: gl.getUniformLocation(prog, 'u_win'),
      dpr: gl.getUniformLocation(prog, 'u_dpr'),
      dark: gl.getUniformLocation(prog, 'u_dark'),
      origin: gl.getUniformLocation(prog, 'u_origin'),
      size: gl.getUniformLocation(prog, 'u_size'),
      wall: gl.getUniformLocation(prog, 'u_wall'),
      wallOn: gl.getUniformLocation(prog, 'u_wallOn'),
      custom: gl.getUniformLocation(prog, 'u_custom'),
      veil: gl.getUniformLocation(prog, 'u_veil'),
      imgAspect: gl.getUniformLocation(prog, 'u_imgAspect'),
    }

    // rAF 句柄提前声明：resize 在 draw/wake 定义之前就会执行一次，不能有 TDZ
    let raf = 0
    glRef.current = gl

    // 有结构的静态壁纸：玻璃要靠它的直线才看得出在折射
    const wallTex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, wallTex)
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([231, 227, 242, 255]),
    )
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    let wallOn = 0
    let customOn = 0
    let imgAspect = 16 / 9
    let seq = 0
    /** @type {string | null} */
    let appliedSrc = null
    /** @type {boolean | null} */
    let appliedCustom = null
    /** @type {string | null} */
    let pendingSrc = null
    // src 可以是内置图 URL，也可以是用户选图后压出来的 dataURL
    /** @param {string} src @param {boolean} isCustom */
    const applyWall = (src, isCustom) => {
      // 只改主题色罩时不能重新解码同一张壁纸：3MB dataURL 每次 apply 都走一遍
      // Image 解码 + texImage2D，主题切换/壁纸订阅触发一次就卡一次。
      if (src === appliedSrc && isCustom === appliedCustom) return
      if (src === pendingSrc) return // 同一张正在解码，别重复排队
      pendingSrc = src
      const my = ++seq
      const img = new Image()
      img.onload = () => {
        if (my !== seq) return
        gl.bindTexture(gl.TEXTURE_2D, wallTex)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
        imgAspect = img.width / Math.max(1, img.height)
        wallOn = 1
        customOn = isCustom ? 1 : 0
        appliedSrc = src // 只有成功才记为已应用；失败后同一 src 还能重试
        appliedCustom = isCustom
        pendingSrc = null
        dirtyRef.current = true
        wake()
      }
      img.onerror = () => {
        if (my !== seq) return
        pendingSrc = null
        appliedSrc = null
        appliedCustom = null
        wallOn = 0
        customOn = 0
        dirtyRef.current = true
        wake()
      }
      img.src = src
    }

    // 内置壁纸按 preset 取图，自定义图优先；两者都落回同一张 WebGL 纹理
    /** @param {{ src?: string | null, preset?: string }} s */
    const srcOf = (s) => s.src || wallPresetById(s.preset || '').src
    const cur = getWall()
    applyWall(srcOf(cur), !!cur.src)
    const unsubWall = subscribeWall((s) => {
      veilRef.current = darkRef.current ? s.veilDark : s.veilLight
      applyWall(srcOf(s), !!s.src)
      dirtyRef.current = true
      wake()
      // veilRef 已同步写好、纹理已上传，无需额外触发重渲染。
    })

    let dpr = 1
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5)
      const w = Math.max(1, Math.round(window.innerWidth * dpr))
      const h = Math.max(1, Math.round(window.innerHeight * dpr))
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
        gl.viewport(0, 0, w, h)
        dirtyRef.current = true
        wake()
      }
    }
    resize()
    window.addEventListener('resize', resize)
    // 从最小化/切换窗口回来时强制重画一帧：rAF 期间可能被暂停，而缓冲区内容
    // 在个别驱动上不是绝对保证保留的，重画一次成本极低，避免回来看到空白壁纸。
    const onVis = () => {
      if (!document.hidden) {
        dirtyRef.current = true
        wake()
      }
    }
    document.addEventListener('visibilitychange', onVis)

    // GPU 上下文丢失/恢复：丢的时候拦下默认行为（否则画布会被标记为永久失败），恢复后让 effect 重建一遍 —— 不然切显卡、驱动更新之后壁纸就再也画不出来。
    /** @param {Event} e */
    const onLost = (e) => {
      e.preventDefault()
    }
    const onRestored = () => setGlEpoch((v) => v + 1)
    canvas.addEventListener('webglcontextlost', onLost)
    canvas.addEventListener('webglcontextrestored', onRestored)

    /*
     * 画一帧就停、有输入才唤醒：WALL_FS 是静图，没有连续动画。
     * 常驻 rAF 会在 165Hz 屏上每秒空转 165 次，却几乎不产生绘制。
     */
    function draw() {
      dirtyRef.current = false
      gl.useProgram(prog)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, wallTex)
      gl.uniform1i(U.wall, 1)
      gl.uniform1f(U.wallOn, wallOn)
      gl.uniform1f(U.custom, customOn)
      gl.uniform1f(U.veil, veilRef.current)
      gl.uniform1f(U.imgAspect, imgAspect)
      gl.uniform2f(U.win, window.innerWidth, window.innerHeight)
      gl.uniform1f(U.dpr, dpr)
      gl.uniform1f(U.dark, darkRef.current ? 1 : 0)
      gl.uniform2f(U.origin, 0, 0)
      gl.uniform2f(U.size, window.innerWidth, window.innerHeight)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    /* 函数声明（提升）而不是 const：resize/applyWall 这些更早注册的回调里要能直接调它 */
    function wake() {
      if (raf || !dirtyRef.current) return
      raf = requestAnimationFrame(() => {
        raf = 0
        if (dirtyRef.current) draw()
      })
    }
    wakeRef.current = wake
    wake()

    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', onVis)
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
      unsubWall()
      wakeRef.current = null
      seq++
      gl.deleteBuffer(buf)
      gl.deleteTexture(wallTex)
      gl.deleteProgram(prog)
      glRef.current = null
    }
  }, [glEpoch])

  // 组件真正卸载时主动丢上下文；延迟一拍避开 StrictMode 的模拟卸载。
  useEffect(() => {
    const canvas = ref.current
    clearTimeout(loseTimerRef.current)
    return () => {
      loseTimerRef.current = setTimeout(() => {
        try {
          canvas?.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext()
        } catch (_) {}
      }, 0)
    }
  }, [])

  // 主题变化后也要重画一帧（不再靠常驻循环兜）
  useEffect(() => {
    dirtyRef.current = true
    wakeRef.current?.()
  }, [dark])

  // 动态壁纸状态单独订一次：静态 shader 仍保留在底下，视频加载失败时还能看到原壁纸
  useEffect(() => subscribeWall((s) => setLive(s.live)), [])

  return (
    <>
      <canvas ref={ref} className="wall-canvas" data-dark={dark ? 'true' : 'false'} aria-hidden="true" />
      <LiveWall live={live} />
    </>
  )
}

/* 动态壁纸层。放在静态 canvas 之后、UI 层之前（z-index 0），wall-project 的 Web 工程用 iframe，不把它抬到功能层去抢焦点。 */
/** @typedef {{ url: string, poster?: string | null, kind?: string }} LiveWallData */
/** @param {{ live: LiveWallData | null }} props */
function LiveWall({ live }) {
  const [status, setStatus] = useState('loading')
  const [reload, setReload] = useState(0)
  const [posterFailed, setPosterFailed] = useState(false)

  useEffect(() => {
    setStatus('loading')
    setReload(0)
    setPosterFailed(false)
    if (!live?.url) return
    const t = setTimeout(() => {
      setStatus((s) => (s === 'loading' ? 'failed' : s))
    }, 12000)
    return () => clearTimeout(t)
  }, [live?.url])

  if (!live) return null
  const poster = live.poster && !posterFailed ? live.poster : null
  const retry = () => {
    setStatus('loading')
    setReload((v) => v + 1)
    setPosterFailed(false)
  }

  return (
    <div
      className={
        'wall-live' +
        (status === 'ready' ? ' is-ready' : '') +
        (status === 'failed' ? ' is-failed' : '') +
        ' wall-live--' +
        live.kind
      }
    >
      {poster && (
        <img
          className="wall-live-poster"
          src={poster}
          alt=""
          aria-hidden="true"
          draggable="false"
          onError={() => setPosterFailed(true)}
        />
      )}
      {status !== 'failed' &&
        (live.kind === 'web' ? (
          <iframe
            key={live.url + ':' + reload}
            className="wall-live-frame"
            src={live.url}
            title="动态壁纸"
            aria-hidden="true"
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            tabIndex={-1}
            scrolling="no"
            onLoad={() => setStatus('ready')}
          />
        ) : (
          <video
            key={live.url + ':' + reload}
            className="wall-live-video"
            src={live.url}
            poster={poster || undefined}
            aria-hidden="true"
            autoPlay
            muted
            loop
            playsInline
            preload="auto"
            controls={false}
            disablePictureInPicture
            tabIndex={-1}
            onPlaying={() => setStatus('ready')}
            onCanPlay={() => setStatus('ready')}
            onError={() => {
              setStatus('failed')
              setPosterFailed(true)
            }}
          />
        ))}
      {status === 'failed' && (
        <div className="wall-live-fail" role="alert">
          <div className="wall-live-fail-card">
            <strong>这段动态壁纸播不出来</strong>
            <span>换 H.264 的 MP4 / WebM 试试；Wallpaper Engine 的 Scene 工程需要先在 WE 里录成视频。</span>
            <button type="button" onClick={retry}>
              重试
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
