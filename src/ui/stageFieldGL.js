/* 封面页转场的「场」渲染器 —— 接回主工程的第一块。
 *
 * 与 liquidStage.js 的 path 实现并行，不替换它：
 *   - 这里画的是 Φ(p) = Σ exp(-(max(sd_i,0)/σ)²) > τ 的等值线（旁路试验台已验证，见落地记录 §19）
 *   - Φ 的三个必要条件是「斜向点接触的摆位 + max(sd,0) 的占位场 + 阈值 τ」，缺一件就退化成
 *     "整宽连 / 整宽断"，这一点在 smin 上实测过：断点恒为 gap = k/2，颈宽满宽直接跳 0
 *   - 只负责「料」：轮廓、料面明暗、边缘光。背景折射/色散通过 setBackground() 单独喂纹理，
 *     没有背景纹理时自动退化为无折射（不报错，不影响形状验证）
 *
 * 单一 pass，全屏三角形，WebGL2。坐标一律 CSS 像素，内部按 dpr 换算。
 */

const VS = `#version 300 es
in vec2 aPos;
void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }`

const FS = `#version 300 es
precision highp float;
uniform vec2  uRes;        // 设备像素
uniform float uDpr;
uniform float uTau;
uniform float uSig;        // 壳宽（设备像素）
uniform vec4  uBar;        // x, y, w, h（CSS 像素，y 向下）
uniform vec4  uPanel;      // x, y, w, h
uniform vec4  uRoot;       // 根部：贴在条上沿的一小块，被 uCutY 切掉下半截
uniform float uRootR;
uniform float uK;          // 平滑并集的半径：大 = 融成一整块，小 = 各是各的
uniform vec2  uBarR;       // 条圆角, 面板圆角
uniform vec2  uPanelR;
uniform float uStrength;   // 折射位移强度（设备像素），0 = 关
uniform float uChroma;     // 色散分离量
uniform float uHasBg;      // 0/1
uniform sampler2D uBg;
uniform float uDebugPhi;   // >0.5 时直接把 φ 当灰度输出，用来判读场值
uniform float uBgBlur;     // 底图采样的 uv 半径：把抓来的整窗糊成色块
uniform float uFade;       // 鼓包的整体显隐：0 = 一点都看不见（条还是原样）
uniform float uClipBar;    // 1 = 条上沿以下不画（条本体与按钮留给 DOM）
uniform float uLift;       // 1 = 鼓包段向上拽取色；0 = 面板反查条内
uniform float uBaseY;      // 容器（播放条）上沿的 y：脖子从这条边埋进去，埋进去的部分不显示
uniform float uCutY;       // 同一条边，用作裁切线：泡埋在条里的下半截不画

/* 折射采样必须糊。底图是整窗抓的，里面本来就含播放条自己，
   不糊就会"玻璃照出玻璃"——条内映出自己的封面和文字。
   磨砂玻璃只该透出光的色块，不该映出字。中心权重 2、四向各 1。 */
vec3 bgAt(vec2 uv, float r){
  vec3 s = texture(uBg, uv).rgb * 2.0;
  s += texture(uBg, uv + vec2( r, 0.0)).rgb;
  s += texture(uBg, uv + vec2(-r, 0.0)).rgb;
  s += texture(uBg, uv + vec2(0.0,  r)).rgb;
  s += texture(uBg, uv + vec2(0.0, -r)).rgb;
  return s / 6.0;
}
out vec4 frag;

float sdRoundBox(vec2 p, vec2 hs, float rr){
  vec2 q = abs(p) - (hs - vec2(rr));
  return min(max(q.x, q.y), 0.0) + length(max(q, vec2(0.0))) - rr;
}
float sdCapsule(vec2 p, vec2 a0, vec2 a1, float rr){
  vec2 pa = p - a0;
  vec2 ba = a1 - a0;
  float tt = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * tt) - rr;
}

// 占位场：内部距离拉平为 0，内部恒为 1；外部按壳宽衰减
// 两个有符号距离：x = 条, y = 面板。phiAt 与外侧阴影共用，避免重复算两遍
vec2 sdBoth(vec2 p){
  vec2 hc = uPanel.xy + uPanel.zw * 0.5;
  float hr = min(uPanelR.x, min(uPanel.z, uPanel.w) * 0.5);
  float dH = sdRoundBox(p - hc, uPanel.zw * 0.5, hr);
  vec2 bc = uBar.xy + uBar.zw * 0.5;
  float br = min(uBarR.x, min(uBar.z, uBar.w) * 0.5);
  float dBar = sdRoundBox(p - bc, uBar.zw * 0.5, br);
  return vec2(dH, dBar);
}
/* 颈场（只用于调试输出，暂不并入 phiAt 的合并）：
   横向半宽由 y 直接给定，剖面余弦、两端与球/条的截面半宽一致。
   th = uK 收到 0 时整根颈一起消失 —— 这就是 smin 给不出的那段。 */
float neckField(vec2 p){
  float headCy = uPanel.y + uPanel.w * 0.5;
  float headR  = min(uPanel.z, uPanel.w) * 0.5;
  /* 颈不终止于球底（那里球截面半宽是 0，形状必然收成尖三角），
     而是穿进球体到 0.5R 处 —— 那一点的球截面半宽还有 0.87R，
     颈顶才和球相切，两头才有"宽口"。 */
  float topY   = headCy + headR * 0.5;
  float span   = uBar.y - topY;
  float th     = clamp(uK, 0.0, 1.0);
  if (span < 3.0 || th < 0.002) return 0.0;
  if (p.y < topY || p.y > uBar.y) return 0.0;
  float s     = (uBar.y - p.y) / span;               // 0 = 贴条，1 = 进球体
  float rBall = sqrt(max(0.0, headR * headR - (p.y - headCy) * (p.y - headCy)));
  float rBar  = min(uBar.z * 0.5, 30.0);
  float prof  = 0.5 - 0.5 * cos(3.1415926 * s);
  float base  = mix(rBar, rBall, prof);              // 两端各自与条、球同宽
  /* 收腰：中间被抽细，两端不动。sep = 1 - th，th→0 时中段宽度归零才断，
     这样"越来越细"是连续的，不会像 smin 那样一下跳断。 */
  float sep   = 1.0 - th;
  float nw    = base * max(1.0 - sep * sin(3.1415926 * s), 0.0);
  return clamp((nw + 0.5) - abs(p.x - (uPanel.x + uPanel.z * 0.5)), 0.0, 1.0);
}float phiAt(vec2 p){
  vec2 sd = sdBoth(p);
  float sig = max(uSig, 1.0);
  /* 平滑并集（smin），把条和鼓包合成一个形状：
     接缝处相切、没有凹角，条的上边沿在那一处被抬成弧线 —— 这才读得出"条被顶起来"，
     而不是"条上面贴了一块"。k 随时间从 40 降到 0：
     k 大 = 融成一整块（鼓起）；k 中 = 收腰（拉丝）；k→0 = 各是各的（断开）。
     这一个数在时间上的下降，就是整段动画，不需要另做"断开"。 */
  float k = max(uK, 1e-3);
  /* 融合半径只在鼓包那一段生效：不加横向衰减的话，k=96 会把整条上沿一起吹起来，
     读数变成"整条控制栏被拉伸"。这里按离泡心的横向距离衰减，条本体一寸不动。 */
  float cx = uRoot.x + uRoot.w * 0.5;
  float wx = exp(-pow((p.x - cx) / 150.0, 2.0));
  k *= wx;
  float h = clamp(0.5 + 0.5 * (sd.y - sd.x) / k, 0.0, 1.0);
  /* smin 会顺带把整块都"吹胀" k/4 —— 那样条本身会整体变胖、位置往上飘，
     看起来像"整条被换掉"。减去 k/4 抵消这个膨胀：条留在原位一寸不动，
     只有被鼓包顶到的那一段上沿抬起来。 */
  /* 补偿封顶：k 已经拉到 96，按 k/4 全额缩会把整条缩没，所以最多只缩 14px。 */
  float dU = mix(sd.y, sd.x, h) - k * h * (1.0 - h) - min(k * 0.25, 14.0);
  float du = max(dU, 0.0);
  return exp(-(du * du) / (sig * sig));
}

void main(){
  vec2 px = gl_FragCoord.xy;               // 设备像素，原点左下
  px.y = uRes.y - px.y;                     // 转 y 向下
  vec2 p = px / uDpr;                       // CSS 像素

  float phi = phiAt(p);
  if (uDebugPhi > 0.5) { float nf = neckField(p); frag = vec4(nf, nf * 0.55, nf * 0.2, 1.0); return; }
  float e = 0.7;
  float gx = phiAt(p + vec2(e, 0.0)) - phiAt(p - vec2(e, 0.0));
  float gy = phiAt(p + vec2(0.0, e)) - phiAt(p - vec2(0.0, e));
  vec2 n = normalize(vec2(gx, gy) + vec2(1e-5));

  /* 按"离锚点多远"抹，而不是按 y 切一条水平带。
     锚点埋在条里，它自己那圈被抹掉，所以看不见一个游离的球；
     脖子和泡体都在圈外，正常显示 —— 这就是视频里那截外露的腰。
     按 y 切会把腰一起切掉，泡就看起来凭空断开。 */
  /* 条进场后不再需要"只露上沿以上"的裁切线：整块料一起画，条的轮廓由它自己的 SDF 给出。 */
  float seal = 1.0;
  float inside = smoothstep(uTau - 0.012, uTau + 0.012, phi) * uFade * seal;
  /* 条本体不参与成像：料只画在条上沿以上。
     之前整条都画，等于用一层没有内容的料盖住真实播放条 ——
     按钮、封面、歌名全被盖掉，读数就是"控制栏被拉伸了、按钮不见了"。 */
  float clip = mix(1.0, step(p.y, uBar.y - 0.5), uClipBar);
  inside *= clip;

  // 折射：只在有背景纹理时生效。位移量按 Φ - τ 的余量给，越靠边越大
  vec3 tint = vec3(0.0);
  float shade = 0.0;
  if (uHasBg > 0.5) {
    vec2 uv0 = gl_FragCoord.xy / uRes;
    /* 内容跟随形变，而不是在旁边另画一块。
       条上沿以上（鼓包里的）每个像素，取色的位置往条内更深的地方挪 ——
       0.55 表示"鼓包向上 180px 里的内容，取自条内 100px"，
       于是条内那段被纵向放大、被顶起来：歌名、封面会跟着鼓包一起变形，
       读数就是"同一块料被拽起来"，而不是"新玻璃盖上去"。 */
    float cssH = uRes.y / uDpr;
    float cssW = uRes.x / uDpr;
    float bt = uBar.y;
    float up = max(0.0, bt - p.y);
    /* 鼓包段：局部被顶起 —— 按"膜被抬起来"反向取色。 */
    float srcCssY = min(bt + up * 0.25, bt + uBar.w * 0.92);
    vec2 uvLift = vec2(0.0, (1.0 - srcCssY / cssH) - uv0.y);
    /* 展开段：面板是"条这块料被抻开"，内容必须跟着等比放大。
       还用上面那套固定位移的话，面板长到 700 高时会取到条范围以外的背景，
       内容就散成一片 —— 0.90 帧里进度条和按钮被放大到不讲理，就是这个原因。
       这里按 panel 内的归一化坐标反查条内同一个归一化点。 */
    /* 面板段不做位移：料面直接取"背后那一块"的糊色。
       之前把面板坐标反查条内，等于把 76px 高的条横带拉满整块面板 ——
       条里又没有内容（底图是藏条抓的），拉出来就是一片竖糊纹。
       磨砂玻璃本来就只该透出背后的色块，不该把远处的东西搬过来。 */
    vec2 uvD = uvLift * uLift;
    tint = bgAt(uv0 + uvD, uBgBlur);
    /* 磨砂玻璃不是"透明"：它把背后的光提亮、加一层奶白。
       只取原色的话，面板与背后的库页同色，整块就看不见了。 */
    tint = mix(tint, vec3(0.97, 0.975, 1.0), 0.22);
    shade = 1.0;
  }

  // 料面：靠边薄、靠内实
  /* depth 是"离轮廓多远"，用来做料面的厚薄。
     但 φ 在面板叠进条的那块会从 1 直接跳到 2，深度值跟着跳，于是那道交界
     被画成一条硬边暗带。把色调起伏压到 0.03 之后，这条带就看不出来了 ——
     重叠区该更厚，但不该有边。 */
  float depth = clamp((phi - uTau) / 0.55, 0.0, 1.0);
  vec3 face = vec3(0.88, 0.90, 0.94) * (1.02 - 0.03 * depth);
  /* 内容层为主、料面为辅：这是"同一块料"的关键。
     之前 0.32 让玻璃压过内容，内容看不见，鼓包就只剩一块没有信息的白 ——
     一块没有信息的白，永远读成"另一块东西"。 */
  if (shade > 0.5) face = mix(face, tint * 1.02, 0.86 * (1.0 - smoothstep(210.0, 330.0, uPanel.z) * 0.88));

  // 边缘光：落在 Φ == τ 那一圈，按法线朝光方向加权
  float rimD = exp(-abs(phi - uTau) / 0.030) * inside;
  /* 边光只属于泡/球/面板自己的轮廓：条的 SDF 在上沿也会给出一圈 φ==τ，
     不遮掉就成了一条横贯整宽的亮线 —— 那正是"多出的一根边"。 */
  vec2 dp = (p - (uPanel.xy + uPanel.zw * 0.5)) / max(uPanel.zw * 0.5, vec2(20.0));
  float rimMask = 1.0 - smoothstep(1.0, 1.30, max(abs(dp.x), abs(dp.y)));
  rimD *= rimMask;
  float lit = clamp(0.5 + 0.5 * dot(n, normalize(vec2(-0.72, -0.69))), 0.0, 1.0);
  float rim = rimD * (0.26 + 1.10 * lit);

  /* 外侧环境遮蔽：只落在并集轮廓外面 9px 内。
     这条是"让条从壁纸里立起来"的关键 —— 没有它，白条压在白背景上就只剩一圈边光，
     鼓包读不出"从条身上长出来"，只会像另一个形状。墨紫，不用纯黑。 */
  vec2 sdU = sdBoth(p);
  float sdUnion = min(sdU.x, sdU.y);
  float ao = (sdUnion > 0.0) ? (1.0 - smoothstep(0.0, 9.0, sdUnion)) : 0.0;
  vec3  aoCol = vec3(0.227, 0.196, 0.290);
  float aoA = ao * 0.30 * uFade * clip;
  aoA *= 1.0 - smoothstep(1.0, 1.45, max(abs((p.x - (uPanel.x + uPanel.z * 0.5)) / max(uPanel.z * 0.5, 20.0)), abs((p.y - (uPanel.y + uPanel.w * 0.5)) / max(uPanel.w * 0.5, 20.0))));

  vec3 col = mix(vec3(0.0), face, inside);
  float a = inside;
  col = col + vec3(1.0, 0.99, 0.96) * rim * 0.9 * inside;
  float outA = clamp(a + rim * 0.55 + aoA * (1.0 - a), 0.0, 1.0);
  vec3 outC = mix(aoCol, col, a);
  frag = vec4(outC, outA);
}`

function compile(gl, type, src) {
  const s = gl.createShader(type)
  gl.shaderSource(s, src)
  gl.compileShader(s)
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s)
    gl.deleteShader(s)
    throw new Error('[stageField] shader: ' + log)
  }
  return s
}

export function createStageField(canvas) {
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false })
  if (!gl) throw new Error('[stageField] WebGL2 unavailable')

  const prog = gl.createProgram()
  gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS))
  gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FS))
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('[stageField] link: ' + gl.getProgramInfoLog(prog))
  gl.useProgram(prog)

  const buf = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  const aPos = gl.getAttribLocation(prog, 'aPos')
  gl.enableVertexAttribArray(aPos)
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

  const U = {}
  for (const k of ['uRes', 'uDpr', 'uTau', 'uSig', 'uK', 'uBar', 'uPanel', 'uRoot', 'uRootR', 'uBarR', 'uPanelR', 'uStrength', 'uChroma', 'uHasBg', 'uBg', 'uFade', 'uBaseY', 'uCutY']) {
    U[k] = gl.getUniformLocation(prog, k)
  }

  let bgTex = null
  let hasBg = false

  /** 背景纹理：传 canvas / ImageBitmap / VideoFrame，失败会被吞掉并退回无折射 */
  function setBackground(source) {
    try {
      if (!source) { hasBg = false; return false }
      if (!bgTex) bgTex = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, bgTex)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
      hasBg = true
      return true
    } catch (err) {
      hasBg = false
      console.warn('[stageField] background upload failed, falling back to no-refraction:', err)
      return false
    }
  }

  /**
   * frame = {
   *   t, tau, sig,
   *   bar:   { x, y, w, h, r },     // CSS 像素
   *   panel: { x, y, w, h, r },
   *   strength = 14, chroma = 0, dpr = devicePixelRatio
   * }
   */
  function draw(frame) {
    const dpr = frame.dpr || Math.min(window.devicePixelRatio || 1, 2)
    const cw = Math.round(window.innerWidth * dpr)
    const ch = Math.round(window.innerHeight * dpr)
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch }
    gl.viewport(0, 0, cw, ch)
    gl.uniform2f(U.uRes, cw, ch)
    gl.uniform1f(U.uDpr, dpr)
    gl.uniform1f(U.uTau, frame.tau)
    gl.uniform1f(U.uSig, (frame.sig || 5) * dpr)
    const b = frame.bar, pn = frame.panel
    gl.uniform4f(U.uBar, b.x, b.y, b.w, b.h)
    gl.uniform4f(U.uPanel, pn.x, pn.y, pn.w, pn.h)
    const rt = frame.root || { x: 0, y: 0, w: 0, h: 0, r: 0 }
    gl.uniform4f(U.uRoot, rt.x, rt.y, rt.w, rt.h)
    gl.uniform1f(U.uRootR, rt.r || 0)
    gl.uniform2f(U.uBarR, b.r, b.r)
    gl.uniform2f(U.uPanelR, pn.r, pn.r)
    gl.uniform1f(U.uStrength, (frame.strength || 0) * dpr)
    gl.uniform1f(U.uChroma, frame.chroma || 0)
    gl.uniform1f(U.uFade, frame.fade == null ? 1 : frame.fade)
    gl.uniform1f(U.uK, frame.k == null ? 1e-3 : frame.k)
    gl.uniform1f(U.uBaseY, frame.baseY == null ? 0 : frame.baseY)
    gl.uniform1f(U.uCutY, frame.baseY == null ? 0 : frame.baseY)
    gl.uniform1f(gl.getUniformLocation(prog, 'uBgBlur'), frame.bgBlur || 0.0018)
    gl.uniform1f(gl.getUniformLocation(prog, 'uClipBar'), frame.clipBar == null ? 0 : frame.clipBar)
    gl.uniform1f(gl.getUniformLocation(prog, 'uLift'), frame.liftW == null ? 0 : frame.liftW)
    gl.uniform1f(gl.getUniformLocation(prog, 'uDebugPhi'), (import.meta.env.DEV && window.__stagePhiDebug === true) ? 1 : 0)
    gl.uniform1f(U.uHasBg, hasBg ? 1 : 0)
    if (hasBg) {
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, bgTex)
      gl.uniform1i(U.uBg, 0)
    }
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    /* 定点采样必须在 draw 之后、同一个任务里做：
       preserveDrawingBuffer 为 false，一旦让出到下一帧缓冲就被清了，
       上次跨帧读到的 0,0,0,0 就是这么来的，不是"值就是 0"。 */
    if (window.__stageProbe === true) {
      const pts = [[550.7, 686], [300, 686], [900, 686], [174, 610], [550, 300], [550, 660]]
      const buf = new Uint8Array(4)
      const out = []
      for (const [x, y] of pts) {
        const dx = Math.round(x * dpr)
        const dy = Math.round(ch - y * dpr) // 换算到 WebGL 的左下原点
        gl.readPixels(dx, dy, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, buf)
        out.push({ css: [x, y], dev: [dx, dy], rgba: [buf[0], buf[1], buf[2], buf[3]] })
      }
      window.__stageProbeResult = out
    }
  }

  function dispose() {
    if (bgTex) gl.deleteTexture(bgTex)
    gl.deleteProgram(prog)
    gl.deleteBuffer(buf)
  }

  /* 判读用：把 shader 真正收到的 uniform 读回来（不是 JS 侧算出来的那套数）。
     上一轮的教训是拿 frameOf 的返回值当证据，但那只能证明 JS 算了什么，
     证明不了 GPU 收到了什么。 */
  function debugUniforms() {
    const a = (v) => (v ? Array.from(v) : null)
    return {
      bar: a(gl.getUniform(prog, U.uBar)),
      panel: a(gl.getUniform(prog, U.uPanel)),
      barR: a(gl.getUniform(prog, U.uBarR)),
      res: a(gl.getUniform(prog, U.uRes)),
      dpr: gl.getUniform(prog, U.uDpr),
      tau: gl.getUniform(prog, U.uTau),
      sig: gl.getUniform(prog, U.uSig),
    }
  }

  return { draw, setBackground, dispose, debugUniforms, get gl() { return gl } }
}

/** 与试验台一致的三条曲线（§19 参数表），供调用方按 t 取帧参数 */
