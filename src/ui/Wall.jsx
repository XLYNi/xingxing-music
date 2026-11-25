import { useEffect, useRef, useState } from 'react'
import { WALL_FS, VS } from './glass'
import { coverCanvas, createCoverTexture, uploadCover } from './coverTex'
import { getWall, subscribeWall, inkFor } from './customWall'
import wallUrl from './wall.jpg'

/* 整窗壁纸层：当前曲目封面铺满（模糊） + 程序化网格渐变兜底。
   玻璃面板采样同一个函数，所以面板内外永远接得上，
   而且封面里的结构（人像/文字/色块）会在玻璃边缘被真正"掰弯"。 */
export default function Wall({ dark = false, cover = null }) {
  const ref = useRef(null)
  const darkRef = useRef(dark)
  darkRef.current = dark
  const glRef = useRef(null)
  const coverReadyRef = useRef(false)
  const texRef = useRef(null)
  /* 脏标记：壁纸 shader（WALL_FS）里没有 u_time —— 它画的是"封面 + 渐变"这张静图，
     一帧画完就不会再变。原先的 30fps 常驻 rAF 每帧都在重画同一张图，纯烧 GPU/带宽。
     现在只在"纹理、色罩、尺寸、主题、封面"这些输入变了之后画一帧。 */
  const dirtyRef = useRef(true)
  // 供 effect 外部（组件层）唤醒一次绘制
  const wakeRef = useRef(null)
  // 上下文丢失后重建整条 WebGL 管线（否则 GPU 重置一次画布就永久空白）
  const [glEpoch, setGlEpoch] = useState(0)
  // 窗口比例变了要重裁封面纹理，否则会一直用旧比例裁出来的图
  const [ratioEpoch, setRatioEpoch] = useState(0)
  // 色罩强度：浅色主题往白提、深色主题往黑压。订阅里改的是 store，这里跟着重渲染
  const wallState = getWall()
  const veilRef = useRef(dark ? wallState.veilDark : wallState.veilLight)
  const inkRef = useRef(inkFor(wallState, dark) === 'light')
  inkRef.current = inkFor(wallState, dark) === 'light'
  veilRef.current = dark ? wallState.veilDark : wallState.veilLight

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    // preserveDrawingBuffer：现在不是每帧重绘，缓冲区必须自己留着上一次的结果，
    // 否则合成器取走之后画布内容就没了 —— 这条比原先"每帧覆盖"时更关键。
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: true })
    if (!gl) return

    let prog
    try {
      const vs = gl.createShader(gl.VERTEX_SHADER)
      gl.shaderSource(vs, VS); gl.compileShader(vs)
      if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(vs))
      const fs = gl.createShader(gl.FRAGMENT_SHADER)
      gl.shaderSource(fs, WALL_FS); gl.compileShader(fs)
      if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(fs))
      prog = gl.createProgram()
      gl.attachShader(prog, vs); gl.attachShader(prog, fs)
      gl.linkProgram(prog)
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog))
      gl.deleteShader(vs); gl.deleteShader(fs)
    } catch (e) {
      console.error('[Wall]', e.message)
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
      // 不取 u_time：WALL_FS 里根本没这个 uniform，图是静态的（取到也是 null）
      dark: gl.getUniformLocation(prog, 'u_dark'),
      mouse: gl.getUniformLocation(prog, 'u_mouse'),
      origin: gl.getUniformLocation(prog, 'u_origin'),
      size: gl.getUniformLocation(prog, 'u_size'),
      radius: gl.getUniformLocation(prog, 'u_radius'),
      tint: gl.getUniformLocation(prog, 'u_tint'),
      tintAmt: gl.getUniformLocation(prog, 'u_tintAmt'),
      tex: gl.getUniformLocation(prog, 'u_tex'),
      cover: gl.getUniformLocation(prog, 'u_cover'),
      wall: gl.getUniformLocation(prog, 'u_wall'),
      wallOn: gl.getUniformLocation(prog, 'u_wallOn'),
      custom: gl.getUniformLocation(prog, 'u_custom'),
      veil: gl.getUniformLocation(prog, 'u_veil'),
      inkLight: gl.getUniformLocation(prog, 'u_inkLight'),
      imgAspect: gl.getUniformLocation(prog, 'u_imgAspect'),
    }

    // rAF 句柄提前声明：resize 在 draw/wake 定义之前就会执行一次，不能有 TDZ
    let raf = 0
    const tex = createCoverTexture(gl)
    texRef.current = tex
    glRef.current = gl

    // 有结构的静态壁纸：玻璃要靠它的直线才看得出在折射
    const wallTex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, wallTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([231, 227, 242, 255]))
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    let wallOn = 0
    let customOn = 0
    let imgAspect = 16 / 9
    let seq = 0
    // src 可以是内置图 URL，也可以是用户选图后压出来的 dataURL
    const applyWall = (src, isCustom) => {
      const my = ++seq
      const img = new Image()
      img.onload = () => {
        if (my !== seq) return
        gl.bindTexture(gl.TEXTURE_2D, wallTex)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
        imgAspect = img.width / Math.max(1, img.height)
        wallOn = 1
        customOn = isCustom ? 1 : 0
        dirtyRef.current = true
        wake()
      }
      img.onerror = () => { if (my === seq) { wallOn = 0; customOn = 0; dirtyRef.current = true; wake() } }
      img.src = src
    }

    const cur = getWall()
    applyWall(cur.src || wallUrl, !!cur.src)
    const unsubWall = subscribeWall((s) => {
      veilRef.current = darkRef.current ? s.veilDark : s.veilLight
      inkRef.current = inkFor(s, darkRef.current) === 'light'
      applyWall(s.src || wallUrl, !!s.src)
      dirtyRef.current = true
      wake()
      // 注：原先这里还 setTick 触发一次重渲染，但 veilRef/inkRef 已同步写好、纹理已上传，
      // 那次 re-render 没有任何视觉产出（还跟着 4Hz 的 App 重渲染一起抖），已移除。
    })

    let dpr = 1
    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5)
      const w = Math.max(1, Math.round(window.innerWidth * dpr))
      const h = Math.max(1, Math.round(window.innerHeight * dpr))
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w; canvas.height = h
        gl.viewport(0, 0, w, h)
        dirtyRef.current = true
        wake()
      }
    }
    resize()
    window.addEventListener('resize', resize)
    // 从最小化/切换窗口回来时强制重画一帧：rAF 期间可能被暂停，而缓冲区内容
    // 在个别驱动上不是绝对保证保留的，重画一次成本极低，避免回来看到空白壁纸。
    const onVis = () => { if (!document.hidden) { dirtyRef.current = true; wake() } }
    document.addEventListener('visibilitychange', onVis)

    // GPU 上下文丢失/恢复：丢的时候拦下默认行为（否则画布会被标记为永久失败），
    // 恢复后让 effect 重建一遍 —— 不然切显卡、驱动更新之后壁纸就再也画不出来。
    const onLost = (e) => { e.preventDefault() }
    const onRestored = () => setGlEpoch((v) => v + 1)
    canvas.addEventListener('webglcontextlost', onLost)
    canvas.addEventListener('webglcontextrestored', onRestored)

    /* 画一帧就停、有输入才唤醒：WALL_FS 是静图（没有 u_time），没有任何连续动画。
       原先每帧续一次 rAF，在 165Hz 屏上就是每秒 165 次空转 —— 每帧都要跑一遍
       "检查是否该画"的 JS，却几乎永远不画。 */
    function draw() {
      dirtyRef.current = false
      gl.useProgram(prog)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, wallTex)
      gl.uniform1i(U.wall, 1)
      gl.uniform1f(U.wallOn, wallOn)
      gl.uniform1f(U.custom, customOn)
      gl.uniform1f(U.veil, veilRef.current)
      gl.uniform1f(U.inkLight, inkRef.current ? 1 : 0)
      gl.uniform1f(U.imgAspect, imgAspect)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.uniform1i(U.tex, 0)
      gl.uniform1f(U.cover, coverReadyRef.current ? 1 : 0)
      gl.uniform2f(U.win, window.innerWidth, window.innerHeight)
      gl.uniform1f(U.dpr, dpr)
      gl.uniform1f(U.dark, darkRef.current ? 1 : 0)
      gl.uniform2f(U.mouse, -999, -999)
      gl.uniform2f(U.origin, 0, 0)
      gl.uniform2f(U.size, window.innerWidth, window.innerHeight)
      gl.uniform1f(U.radius, 0)
      gl.uniform3f(U.tint, 1, 1, 1)
      gl.uniform1f(U.tintAmt, 0)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    /* 函数声明（提升）而不是 const：resize/applyWall 这些更早注册的回调里要能直接调它 */
    function wake() {
      if (raf || !dirtyRef.current) return
      raf = requestAnimationFrame(() => { raf = 0; if (dirtyRef.current) draw() })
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
      gl.deleteTexture(tex)
      gl.deleteTexture(wallTex)
      gl.deleteProgram(prog)
      glRef.current = null
      texRef.current = null
    }
  }, [glEpoch])

  // 窗口比例变化：防抖 200ms 后通知封面重裁（只改裁剪比例，不重建 GL）
  useEffect(() => {
    let timer = 0
    const onResize = () => {
      clearTimeout(timer)
      timer = setTimeout(() => setRatioEpoch((v) => v + 1), 200)
    }
    window.addEventListener('resize', onResize)
    return () => { clearTimeout(timer); window.removeEventListener('resize', onResize) }
  }, [])

  // 封面换了就重传纹理；取不到（无封面/跨域失败）就退回纯渐变壁纸
  useEffect(() => {
    let alive = true
    const gl = glRef.current
    const tex = texRef.current
    if (!gl || !tex) return
    coverReadyRef.current = false
    if (!cover) {
      uploadCover(gl, tex, null)
      return
    }
    const aspect = window.innerWidth / Math.max(1, window.innerHeight)
    coverCanvas(cover, aspect).then((c) => {
      if (!alive || !glRef.current) return
      coverReadyRef.current = uploadCover(gl, tex, c)
      dirtyRef.current = true
      wakeRef.current?.()
    }).catch(() => { coverReadyRef.current = false })
    return () => { alive = false }
  }, [cover, ratioEpoch])

  // 主题与裁剪比例变化后也要重画一帧（不再靠常驻循环兜）
  useEffect(() => { dirtyRef.current = true; wakeRef.current?.() }, [dark, ratioEpoch])

  return <canvas ref={ref} className="wall-canvas" aria-hidden="true" />
}
