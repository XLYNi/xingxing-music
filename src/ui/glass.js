/* ============================================================
   壁纸 shader（Wall.jsx 用）
   壁纸在这里"程序化"重算。
   ⚠ 面板**并不**用这里的函数采样（旧注释是阶段 1 的想法，已不成立）：
     面板走 backdrop-filter + 位移图（ui/glassSurface.js），采的是真实屏幕像素。
     所以 wallAt 只服务壁纸层本身，不参与玻璃成像。
   要点：壁纸必须带细节（柔光团/斜向光带/细颗粒），
        否则玻璃再怎么折射，看到的也是一片无变化的渐变。
   ============================================================ */

export const COMMON = `
precision highp float;

uniform vec2  u_win;    // 窗口 CSS 尺寸
uniform vec2  u_origin; // 面板左上角（CSS，y 向下）
uniform vec2  u_size;   // 面板 CSS 尺寸
uniform float u_dpr;
uniform float u_radius;
uniform float u_time;
uniform float u_dark;
uniform vec3  u_tint;   // 面板色相薄雾
uniform float u_tintAmt;
uniform sampler2D u_tex; // 当前曲目封面（已模糊的小图）
uniform float u_cover;   // 0 = 纯渐变壁纸；1 = 封面铺满

/* 暗角：壁纸层本来就有，玻璃也必须带上同一份，
   否则面板里的壁纸比面板外亮一档 → 一眼就是"贴了张白卡片"，玻璃感全无。
   （wallVig / wallLit 定义在 wallAt 之后） */

float sdRoundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

/* 封面采样：小图（约 180px）+ 双线性放大本身就是强力模糊，
   再叠一圈轻微扩散，得到 Apple Music 那种"整屏底色"。
   uv 是 y 轴向上的屏幕坐标，纹理 V 轴向下，所以要翻一下 */
vec3 coverAt(vec2 uv) {
  vec2 t = vec2(uv.x, 1.0 - uv.y);
  vec2 e = vec2(1.6 / 180.0, 1.6 / 180.0);
  vec3 c = texture(u_tex, t).rgb * 0.40;
  c += texture(u_tex, t + vec2(e.x, 0.0)).rgb * 0.15;
  c += texture(u_tex, t - vec2(e.x, 0.0)).rgb * 0.15;
  c += texture(u_tex, t + vec2(0.0, e.y)).rgb * 0.15;
  c += texture(u_tex, t - vec2(0.0, e.y)).rgb * 0.15;
  // 玻璃会加强身后的饱和度，这里先补一点，并压掉一点亮度避免整体发白
  float l = dot(c, vec3(0.28, 0.55, 0.17));
  c = mix(vec3(l), c, 1.22);
  return c * 0.97;
}

/* 壁纸 = CSS --app-bg 原色：
   linear-gradient(135deg, #dbe4f6 0%, #ece2f4 30%, #f9e7df 62%, #e0f0e8 100%)
   深色主题对应 #191b28 / #211d30 / #2a2029 / #1a2422
   p 用"全局 CSS 像素、y 轴向上"的坐标
   sharp=1 完整壁纸（含颗粒）；sharp=0 去掉高频，供玻璃做"磨砂"采样 */
vec3 wallAt(vec2 p, float sharp) {
  vec2 uv = p / u_win;

  // 135°：色带沿"左上→右下"走，t = (x + (1 - y)) / 2
  float t = clamp((uv.x + (1.0 - uv.y)) * 0.5, 0.0, 1.0);

  vec3 c0 = mix(vec3(0.859, 0.894, 0.965), vec3(0.098, 0.106, 0.157), u_dark);
  vec3 c1 = mix(vec3(0.925, 0.886, 0.957), vec3(0.129, 0.114, 0.188), u_dark);
  vec3 c2 = mix(vec3(0.976, 0.906, 0.875), vec3(0.165, 0.125, 0.161), u_dark);
  vec3 c3 = mix(vec3(0.878, 0.941, 0.910), vec3(0.102, 0.141, 0.133), u_dark);

  vec3 base;
  if (t < 0.30) {
    base = mix(c0, c1, t / 0.30);
  } else if (t < 0.62) {
    base = mix(c1, c2, (t - 0.30) / 0.32);
  } else {
    base = mix(c2, c3, (t - 0.62) / 0.38);
  }

  // 细颗粒：只有壁纸有，玻璃一侧被抹掉 → 面板＝磨砂板。极轻，只为防色带
  if (sharp > 0.5) {
    base += (hash21(floor(p / 2.0) + 11.0) - 0.5) * mix(0.010, 0.014, u_dark);
  }

  return base;
}

float wallVig(vec2 p) {
  vec2 uv = p / u_win;
  return 1.0 - 0.11 * pow(length(uv - vec2(0.5, 0.46)) * 1.4, 2.0);
}

vec3 wallLit(vec2 p, float sharp) { return wallAt(p, sharp) * wallVig(p); }

/* 圆角矩形上的曲面法线：边缘陡、中心平 */
vec3 surfaceNormal(vec2 q, vec2 b, float r, float bevel) {
  float e = 1.0;
  vec2 grad = vec2(
    sdRoundRect(q + vec2(e, 0.0), b, r) - sdRoundRect(q - vec2(e, 0.0), b, r),
    sdRoundRect(q + vec2(0.0, e), b, r) - sdRoundRect(q - vec2(0.0, e), b, r)
  );
  grad = normalize(grad + vec2(1e-6));
  float d = sdRoundRect(q, b, r);
  float u = clamp(-d / bevel, 0.0, 1.0);
  float slope = pow(1.0 - u, 1.25);
  return normalize(vec3(grad * slope * 2.6, 1.0));
}

vec3 screenPos() {
  // fragCoord 是设备像素、y 向上；换算到全局 CSS、y 向上
  vec2 dev = gl_FragCoord.xy;
  vec2 pcss = dev / u_dpr;
  return vec3(pcss.x, u_win.y - u_origin.y - u_size.y + pcss.y, 0.0);
}
`

export const VS = `#version 300 es
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`

/* 壁纸层：整窗铺满一张有结构的静态壁纸（有直线才看得出玻璃在折射）
   纹理没加载好时退回程序化渐变 */
export const WALL_FS = `#version 300 es
${COMMON}
uniform sampler2D u_wall;
uniform float u_wallOn;
uniform float u_custom;
uniform float u_veil;
uniform float u_inkLight;
uniform float u_imgAspect;
out vec4 fragColor;

vec3 wallImage(vec2 p) {
  vec2 uv = p / u_win;                       // 0..1，y 向上
  vec2 t = vec2(uv.x, 1.0 - uv.y);           // 纹理 V 向下
  float sa = u_win.x / u_win.y;
  if (sa > u_imgAspect) {                    // 窗口更宽 → 竖着裁
    float f = u_imgAspect / sa;
    t.y = 0.5 + (t.y - 0.5) * f;
  } else {                                   // 窗口更高 → 横着裁
    float f = sa / u_imgAspect;
    t.x = 0.5 + (t.x - 0.5) * f;
  }
  return texture(u_wall, t).rgb;
}

void main() {
  vec2 p = screenPos().xy;
  vec3 wall = wallImage(p) * wallVig(p);
  vec3 col = mix(wallLit(p, 1.0), wall, u_wallOn);
  // 内置壁纸要压一下：降饱和 + 提亮，别抢正文对比度
  float lum0 = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(lum0), col, 0.62);
  col = mix(col, vec3(1.0), 0.30);
  // 全域微结构：两道很缓的波纹（周期 ~70 / ~30px，幅度 2~3%）。
  // 纯色块里没有东西可弯，玻璃看起来就是一块白；有这层结构，整块面板都在轻微"流动"。
  // 刻意用长周期、不留细颗粒，避免看成布料纹理。
  float micro = 0.008 * sin(p.x * 0.045 + 0.5)
              + 0.005 * sin(p.x * 0.11 - p.y * 0.07)
              + 0.003 * sin(p.y * 0.075 + 1.7);
  col += micro * mix(1.0, 0.55, u_dark);

  // 深色主题：压暗、去饱和，保留结构
  float lum = dot(col, vec3(0.30, 0.59, 0.11));
  col = mix(col, mix(vec3(lum), col, 0.78) * 0.20 + vec3(0.012, 0.014, 0.028), u_dark);

  // 自定义背景：保留原色（只留暗角），再按主题方向上一道色罩。
  // 浅色主题往白里提（否则深灰正文直接沉进背景），深色主题往黑里压。
  vec3 veilCol = mix(vec3(1.0), vec3(0.05, 0.055, 0.085), max(u_dark, u_inkLight));
  col = mix(col, mix(wall, veilCol, u_veil), u_custom * u_wallOn);
  fragColor = vec4(col, 1.0);
}
`
