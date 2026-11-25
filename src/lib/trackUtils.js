/* 播放器的纯工具与常量（从 App.jsx 顶部抽出，第 1 步拆分）。
   这里只放"无副作用、不碰 React、不碰 DOM 状态"的东西：
   - 时间/文件名解析、稳定 uid、列表 key 归一
   - 音源平台表、筛选顺序、落雪主题词
   - 热度排序、洗牌、洗牌袋（模块级单例，语义与原来一致）
   - 封面占位、MediaSession 的 MIME 推断
   组件与状态仍然留在 App.jsx，避免一次动太多。 */

export const ElectronAPI = () => (typeof window !== 'undefined' ? window.electronAPI : null)

// Fisher-Yates 洗牌：返回打乱后的索引数组，用于"不放回随机"播放（一轮内不重复）
export const shuffledIndices = (n) => {
  const a = Array.from({ length: n }, (_, i) => i)
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// 洗牌袋：维护当前上下文的不重复播放序列，走完一轮自动重洗
export const shuffleBagRef = { key: '', order: [], pos: -1 }

export const PLATFORM = {
  qq: { name: 'QQ 音乐', scanHint: '请用手机 QQ 扫码', scanApp: '手机 QQ', create: 'loginQrCreate', check: 'loginQrCheck' },
  netease: {
    name: '网易云音乐',
    scanHint: '请用网易云音乐 App 扫码',
    scanApp: '网易云音乐 App',
    create: 'neteaseQrCreate',
    check: 'neteaseQrCheck',
  },
  qishui: {
    name: '汽水音乐',
    scanHint: '请用抖音 App 扫码',
    scanApp: '抖音 App',
    create: 'qishuiQrCreate',
    check: 'qishuiQrCheck',
  },
}

export const SOURCE_NAME = { qq: 'QQ 音乐', netease: '网易云音乐', lx: '落雪聚合', qishui: '汽水音乐' }
// 搜索结果筛选栏：落雪聚合（全部落雪免费源）+ 纯官方平台（只含该平台官方源，不混入落雪）。
export const SOURCE_FILTER_ORDER = ['lx', 'qq', 'netease', 'qishui']
export const LX_PLATFORMS = [['', '全部'], ['tx', 'QQ'], ['wy', '网易'], ['kw', '酷我'], ['kg', '酷狗']]
// 榜单卡片来源徽标：区分官方榜（按平台着色）与主题歌单（搜索热度）
export const LX_BOARD_BADGE = {
  wy: { text: '网易', tone: 'badge-wy' },
  kg: { text: '酷狗', tone: 'badge-kg' },
  kw: { text: '酷我', tone: 'badge-kw' },
  tx: { text: 'QQ', tone: 'badge-tx' },
}
// 落雪主题歌单：CCNET 音源脚本无歌单接口，用多组主题热词并发搜索聚合，
// 按跨平台出现频次排序去重，作为「搜索热度歌单」（非官方榜单），每首仍由落雪音源解析播放。
export const LX_THEMES = [
  { id: 'douyin', title: '抖音热歌', sub: '短视频神曲 · 搜索热度', icon: '♪', tone: 'hot', words: ['抖音', '神曲', '网络热歌'] },
  { id: 'pop', title: '华语流行', sub: '流行金曲 · 搜索热度', icon: '♫', tone: 'radio', words: ['流行', '华语', '金曲'] },
  { id: 'classic', title: '经典怀旧', sub: '怀旧老歌 · 搜索热度', icon: '◷', tone: 'fav', words: ['经典', '怀旧', '老歌'] },
  { id: 'sad', title: '伤感抒情', sub: '情歌慢歌 · 搜索热度', icon: '♡', tone: 'heart', words: ['伤感', '情歌', '失恋'] },
]

// 搜索热度排序：不再只数「命中几个词」，改为按搜索排名加权 —— 结果越靠前（平台判定越
// 相关/越热）权重越高，跨平台/跨词反复出现再累加。避免标题沾边但只在末尾出现的歌靠命中
// 次数霸榜。权重 1/(1+idx/15)：第1名≈1、第15名≈0.5、第250名≈0.06。
export function heatRank(results) {
  const map = new Map() // key -> { item, score }
  for (const res of results) {
    if (!res?.ok || !Array.isArray(res.list)) continue
    const seen = new Set() // 单个词结果内先去重，防止翻页重叠重复计分
    res.list.forEach((item, idx) => {
      const key = (item.platform || 'tx') + ':' + (item.mid || item.title)
      if (seen.has(key)) return
      seen.add(key)
      if (!map.has(key)) map.set(key, { item, score: 0 })
      map.get(key).score += 1 / (1 + idx / 15)
    })
  }
  return [...map.values()].sort((a, b) => b.score - a.score).map((x) => x.item)
}

// "歌手 - 歌名.mp3" → { artist, title }
export function parseName(fileName) {
  const base = String(fileName).replace(/\.[^/.]+$/, '')
  const parts = base.split(' - ')
  if (parts.length >= 2) return { title: parts.slice(1).join(' - ').trim(), artist: parts[0].trim() }
  return { title: base, artist: '未知歌手' }
}

export function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) return '0:00'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

// N16-22：拖拽排序会改变数组下标，key 若含 i 会让整列重挂载。
// 用 WeakMap 给曲目对象分配稳定 uid（同一对象始终同一 key），且天然支持重复曲目。
const trackUidMap = new WeakMap()
let trackUidSeq = 0
export function trackUid(track) {
  if (!trackUidMap.has(track)) trackUidMap.set(track, ++trackUidSeq)
  return trackUidMap.get(track)
}

// 给列表里的曲目加页面前缀 key，便于跨页判断"同一首"
export const withListKey = (list, listId) => list.map((t) => ({ ...t, key: listId + '|' + t.key }))
// 取回列表前缀之前的原始 key：用于"同一首歌"去高亮/去重判断（P1-08）
export const baseKey = (key) => String(key || '').split('|').pop()
// 播放模式四态：图标名（对应 ui/Icon.jsx）+ 文案 + 点击后切换到的下一态。order=顺序播完即停。
export const PLAY_MODES = {
  order: { icon: 'modeOrder', label: '顺序播放', next: 'loop', hint: '播完即停' },
  loop: { icon: 'modeLoop', label: '列表循环', next: 'single', hint: '列表循环' },
  single: { icon: 'modeSingle', label: '单曲循环', next: 'shuffle', hint: '单曲循环' },
  shuffle: { icon: 'shuffle', label: '随机播放', next: 'order', hint: '随机播放' },
}
// M-04：封面 404 时换成"透明占位"而非直接改 DOM 的 visibility。
// 直接写 style.visibility 会绕过 React，跨曲复用同一个 <img> 时新歌封面也被永久隐藏；
// 换成占位 src 后，React 下次因新歌写入新 src 就能自愈。
export const TRANSPARENT_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
export const onImgError = (e) => {
  const img = e.currentTarget
  if (img.src !== TRANSPARENT_PIXEL) img.src = TRANSPARENT_PIXEL
}
// 列表缩略图：行封面只显示 32px，但队列常有上百首，直接取原图会一次性下载+解码几十 MB
// （实测单张最大 1.2MB，切页时合成一个 130ms+ 的长任务）。这里按源白名单降尺寸：
//   网易云 p*.music.126.net 支持 ?param=NyN（实测 1.2MB → 8KB，清晰度足够 96px 以下显示）
//   QQ 音乐文件名里带 R300x300M 段，替换成需要的边长
// 认不出的源原样返回，避免影响第三方/本地图。
export const thumbUrl = (url, side = 96) => {
  const u = String(url || '')
  if (!/^https?:/i.test(u)) return u
  try {
    const p = new URL(u)
    if (p.host.includes('music.126.net')) {
      p.searchParams.set('param', `${side}y${side}`)
      return p.href
    }
    // 历史数据里存过 albummid 为空时拼出来的空 mid 地址（…M000.jpg），必然 404。
    // 这里直接当无封面处理（返回透明像素，不触发任何请求），渲染走占位色块。
    if (p.host.includes('y.qq.com') && /M000\.jpg$/i.test(p.pathname)) return TRANSPARENT_PIXEL
    if (p.host.includes('y.qq.com') && /R\d+x\d+M/.test(p.pathname)) {
      /* QQ 只有 300/500/800 三档：实测 R96x96M 直接 404，最小得退到 300（32-53KB）；
         中间尺寸（如 400）同样 404，所以必须向上取到最近的合法档，不能按需拼边。 */
      const QQ_SIDES = [300, 500, 800]
      const qqSide = QQ_SIDES.find((s) => s >= side) || QQ_SIDES[QQ_SIDES.length - 1]
      p.pathname = p.pathname.replace(/R\d+x\d+M/, `R${qqSide}x${qqSide}M`)
      return p.href
    }
  } catch {
    return u
  }
  return u
}

// MediaSession artwork 的 MIME 得跟真实格式一致：写死 image/png 时系统媒体面板会不显示封面
export const artType = (url) => {
  const m = String(url || '').match(/\.(jpe?g|png|webp|gif)(?:$|\?|#)/i)
  const ext = m ? m[1].toLowerCase() : ''
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg'
  if (ext === 'webp') return 'image/webp'
  if (ext === 'gif') return 'image/gif'
  return 'image/png'
}
