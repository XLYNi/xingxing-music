/*
 * 播放器的纯工具与常量。
 *
 * 这里只放无副作用、不依赖 React 与 DOM 状态的逻辑：
 * - 时间与文件名解析、稳定 uid、列表 key 归一
 * - 音源平台表、筛选顺序、落雪主题词
 * - 热度排序、洗牌与洗牌袋
 * - 封面占位、MediaSession 的 MIME 推断
 */

/* preload 按用途暴露 namespaced API；这里合成一份扁平视图，
   现有调用点（api.qqSearch 等）保持不变。
   逐方法签名集中在 src/types/electronApi.d.ts，preload 与渲染层共用同一份契约；
   新增/改名 IPC 时先改契约，编译期就能发现调用点漏改。 */
/** @typedef {import('../types/electronApi').ElectronRawApi} ElectronRawApi */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/electronApi').ElectronFlatApi} ElectronFlatApi */
/** @typedef {import('../types/electronApi').SearchNamespaceApi} SearchNamespaceApi */
/** @typedef {import('../types/electronApi').LyricsNamespaceApi} LyricsNamespaceApi */
/** @typedef {import('../types/electronApi').WindowRawApi} WindowRawApi */
/** @type {ElectronRawApi | null} */
let flatRaw = null
/** @type {ElectronFlatApi | null} */
let flatApi = null
export const ElectronAPI = () => {
  if (typeof window === 'undefined') return null
  const raw = /** @type {Window & { electronAPI?: ElectronRawApi }} */ (window).electronAPI
  if (!raw) return null
  if (raw.openAudioFiles) return /** @type {ElectronFlatApi} */ (/** @type {unknown} */ (raw))
  if (flatRaw === raw) return flatApi
  const lib = raw.library || {}
  const dl = raw.downloads || {}
  const cache = raw.cache || {}
  const media = raw.media || {}
  const src = raw.sources || {}
  const win = /** @type {WindowRawApi} */ (raw.window || {})
  const lyr = /** @type {LyricsNamespaceApi} */ (raw.lyrics || {})
  const search = /** @type {SearchNamespaceApi} */ (raw.search || {})
  const auth = raw.auth || {}
  const playback = raw.playback || {}
  const data = raw.data || {}
  const settings = raw.settings || {}
  const danger = raw.danger || {}
  flatApi = /** @type {ElectronFlatApi} */ ({
    ...lib,
    ...dl,
    ...cache,
    ...media,
    ...(src.qq || {}),
    ...(src.netease || {}),
    ...(src.qishui || {}),
    ...(src.lx || {}),
    searchCancel: search.cancel,
    ...auth,
    ...playback,
    ...data,
    ...settings,
    ...danger,
    desktopLyricsOpen: lyr.open,
    desktopLyricsIsOpen: lyr.isOpen,
    desktopLyricsClose: lyr.close,
    desktopLyricsUpdate: lyr.update,
    desktopLyricsProgress: lyr.progress,
    desktopLyricsGetSettings: lyr.getSettings,
    desktopLyricsSetSettings: lyr.setSettings,
    onDesktopLyricsSettings: lyr.onSettings,
    onDesktopLyricsHidden: lyr.onHidden,
    onDesktopLyricsCommand: lyr.onCommand,
    minimize: win.minimize,
    maximize: win.maximize,
    isMaximized: win.isMaximized,
    onWindowMaximized: win.onMaximized,
    close: win.close,
  })
  flatRaw = raw
  return flatApi
}

// Fisher-Yates 洗牌：返回打乱后的索引数组，用于"不放回随机"播放（一轮内不重复）
/** @param {number} n */
export const shuffledIndices = (n) => {
  const a = Array.from({ length: n }, (_, i) => i)
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

// 每个播放器实例持有自己的洗牌袋，避免测试或多实例共享可变状态。
export const createShuffleBag = () => ({ key: '', signature: '', order: [], pos: -1, history: [] })
// 随机袋只认「同一份队列内容」：长度相同但顺序/曲目变化时，旧下标会指到别的歌。
/** @param {unknown} list */
export const queueSignature = (list) => {
  const tracks = /** @type {{ key?: string }[]} */ (Array.isArray(list) ? list : [])
  return tracks.map((track) => baseKey(track?.key)).join('\u0001')
}

export const PLATFORM = {
  qq: {
    name: 'QQ 音乐',
    scanHint: '请用手机 QQ 扫码',
    scanApp: '手机 QQ',
    create: 'loginQrCreate',
    check: 'loginQrCheck',
  },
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

export const SOURCE_NAME = {
  local: '本地曲库',
  qq: 'QQ 音乐',
  netease: '网易云音乐',
  lx: '落雪聚合',
  qishui: '汽水音乐',
}
// 搜索结果筛选栏：本地曲库 + 落雪聚合（全部落雪免费源）+ 纯官方平台（只含该平台官方源，不混入落雪）。
export const SOURCE_FILTER_ORDER = ['local', 'lx', 'qq', 'netease', 'qishui']
export const LX_PLATFORMS = /** @type {[string, string][]} */ ([
  ['', '全部'],
  ['tx', 'QQ'],
  ['wy', '网易'],
  ['kw', '酷我'],
  ['kg', '酷狗'],
])
// 榜单卡片来源徽标：区分官方榜（按平台着色）与主题歌单（搜索热度）
export const LX_BOARD_BADGE = {
  wy: { text: '网易', tone: 'badge-wy' },
  kg: { text: '酷狗', tone: 'badge-kg' },
  kw: { text: '酷我', tone: 'badge-kw' },
  tx: { text: 'QQ', tone: 'badge-tx' },
}
// 落雪主题歌单：CCNET 音源脚本无歌单接口，用多组主题热词并发搜索聚合，按跨平台出现频次排序去重，作为「搜索热度歌单」（非官方榜单），每首仍由落雪音源解析播放。
export const LX_THEMES = [
  {
    id: 'douyin',
    title: '抖音热歌',
    sub: '短视频神曲 · 搜索热度',
    icon: '♪',
    tone: 'hot',
    words: ['抖音', '神曲', '网络热歌'],
  },
  {
    id: 'pop',
    title: '华语流行',
    sub: '流行金曲 · 搜索热度',
    icon: '♫',
    tone: 'radio',
    words: ['流行', '华语', '金曲'],
  },
  {
    id: 'classic',
    title: '经典怀旧',
    sub: '怀旧老歌 · 搜索热度',
    icon: '◷',
    tone: 'fav',
    words: ['经典', '怀旧', '老歌'],
  },
  {
    id: 'sad',
    title: '伤感抒情',
    sub: '情歌慢歌 · 搜索热度',
    icon: '♡',
    tone: 'heart',
    words: ['伤感', '情歌', '失恋'],
  },
]

/** @typedef {{ platform?: string, mid?: string, id?: string, title?: string, artist?: string, duration?: number, [field: string]: unknown }} HeatItem */
/** @typedef {{ item: HeatItem, score: number }} HeatVariantEntry */
/** @typedef {{ item: HeatItem, score: number, bestWeight: number, duration: number, variants: Map<string, { item: HeatItem, score: number, bestWeight: number }> }} HeatCluster */

/*
 * 搜索热度排序：按搜索排名加权，结果越靠前权重越高。
 *
 * 权重 1/(1+idx/15)：第 1 名约 1，第 15 名约 0.5，第 100 名约 0.13。
 *
 * 同一首歌会被四个平台各返回一次，旧实现按 platform:mid 去重，界面上会变成
 * 四条同名记录且分数不叠加。这里改为按「歌手 + 歌名 + 版本标记」聚合：
 * - 歌手拆成成员后排序，避免合作曲目因为署名顺序不同被拆开；
 * - Live / 现场 / 伴奏 / Remix 等标记必须完全一致，录音室版不会和现场版合并；
 * - 两边都有有效时长且相差超过 3 秒时视为不同版本。
 *
 * 每首歌保留各平台自己的分数与代表条目（heatVariants），供平台筛选后重新排序；
 * 总榜仍按跨平台累加后的 heatScore 排序。代表源取单次权重最高的条目。
 */
const HEAT_DURATION_TOLERANCE = 3
const HEAT_VERSION_RE =
  /(?:\blive\b|\bunplugged\b|\bremix\b|\bcover\b|\bslowed\b|\breverb\b|\bdj\b|现场|演唱会|不插电|伴奏|纯音乐|翻唱|试听|片段|加速|降速|升调|降调)/gi

/** @param {unknown} value */
function heatText(value) {
  return String(value == null ? '' : value)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\s♪♫]/gu, '')
}

/** @param {unknown} value */
function heatVersion(value) {
  const tags = String(value == null ? '' : value).match(HEAT_VERSION_RE) || []
  return [...new Set(tags.map((tag) => tag.toLowerCase()))].sort().join(',')
}

/** @param {HeatItem} item */
function heatIdentity(item) {
  const title = heatText(item.title)
  if (!title) return 'id:' + (item.platform || 'tx') + ':' + (item.mid || item.id || '')
  const artists = String(item.artist == null ? '' : item.artist)
    .split(/[/&、,，]/)
    .map(heatText)
    .filter(Boolean)
    .sort()
    .join('+')
  return artists + '|' + title + '|' + heatVersion(item.title)
}

/** @param {HeatItem} item */
function heatDuration(item) {
  const value = Number(item.duration)
  return Number.isFinite(value) && value > 0 ? value : 0
}

/** @param {HeatCluster} cluster @param {number} duration */
function sameDuration(cluster, duration) {
  // 任一侧缺时长就无法证明是不同版本，先并在一起；两边都有值时留 3 秒容差。
  if (!duration || !cluster.duration) return true
  return Math.abs(cluster.duration - duration) <= HEAT_DURATION_TOLERANCE
}

/** @param {unknown[]} results */
export function heatRank(results) {
  /** @type {Map<string, HeatCluster[]>} */
  const groups = new Map() // 身份 -> 时长簇（同身份也可能有多个版本）
  for (const raw of results) {
    const res = /** @type {{ ok?: boolean, list?: HeatItem[] }} */ (raw)
    if (!res?.ok || !Array.isArray(res.list)) continue
    /** @type {Set<string>} */
    const seen = new Set() // 单个词结果内先去重，防止翻页重叠重复计分
    res.list.forEach((item, idx) => {
      if (!item || typeof item !== 'object') return
      const platform = item.platform || 'tx'
      const key = platform + ':' + (item.mid || item.title || '#' + idx)
      if (seen.has(key)) return
      seen.add(key)

      const weight = 1 / (1 + idx / 15)
      const duration = heatDuration(item)
      const identity = heatIdentity(item)
      let clusters = groups.get(identity)
      if (!clusters) {
        clusters = []
        groups.set(identity, clusters)
      }
      let cluster = clusters.find((entry) => sameDuration(entry, duration))
      if (!cluster) {
        cluster = { item, score: 0, bestWeight: -1, duration, variants: new Map() }
        clusters.push(cluster)
      }
      // 先出现的已知时长作为这一簇的基准；后面缺时长的条目直接并入。
      if (!cluster.duration && duration) cluster.duration = duration
      cluster.score += weight
      if (weight > cluster.bestWeight) {
        cluster.bestWeight = weight
        cluster.item = item
      }

      let variant = cluster.variants.get(platform)
      if (!variant) {
        variant = { item, score: 0, bestWeight: -1 }
        cluster.variants.set(platform, variant)
      }
      variant.score += weight
      if (weight > variant.bestWeight) {
        variant.bestWeight = weight
        variant.item = item
      }
    })
  }

  const entries = [...groups.values()].flat().sort((a, b) => b.score - a.score)
  return entries.map((entry) => {
    /** @type {Record<string, { item: HeatItem, score: number }>} */
    const variants = {}
    for (const [platform, variant] of entry.variants) {
      variants[platform] = { item: variant.item, score: variant.score }
    }
    return /** @type {Track} */ (
      /** @type {unknown} */ ({ ...entry.item, heatScore: entry.score, heatVariants: variants })
    )
  })
}

/*
 * 平台筛选：总榜按跨平台总分排；选中某一平台时必须改用该平台自己的分数，
 * 否则只是把全局榜过滤一遍，名次仍被其他平台拉高。
 */
/**
 * @param {Track[]} tracks
 * @param {string | null | undefined} platform
 * @returns {Track[]}
 */
export function pickHeatTracks(tracks, platform) {
  if (!platform) return tracks
  /** @type {{ item: HeatItem, score: number, variants?: Record<string, HeatVariantEntry> }[]} */
  const picked = []
  for (const track of tracks) {
    const variants = /** @type {Record<string, HeatVariantEntry> | undefined} */ (track?.heatVariants)
    const variant = variants?.[platform]
    if (!variant?.item) continue
    picked.push({ item: variant.item, score: Number(variant.score) || 0, variants })
  }
  picked.sort((a, b) => b.score - a.score)
  // 选平台榜时也要把整首的同曲变体带上，播放层才能在主源无版权时回退到其他平台。
  return picked.map(
    (entry) =>
      /** @type {Track} */ (
        /** @type {unknown} */ ({ ...entry.item, heatScore: entry.score, heatVariants: entry.variants })
      ),
  )
}

// "歌手 - 歌名.mp3" → { artist, title }
/** @param {unknown} fileName */
export function parseName(fileName) {
  const base = String(fileName).replace(/\.[^/.]+$/, '')
  const parts = base.split(' - ')
  if (parts.length >= 2) return { title: parts.slice(1).join(' - ').trim(), artist: parts[0].trim() }
  return { title: base, artist: '未知歌手' }
}

/** @param {number} sec */
export function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) return '0:00'
  const total = Math.floor(sec)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  // 超过 1 小时显示 h:mm:ss，而不是 72:15。
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
  return `${m}:${String(s).padStart(2, '0')}`
}

// 拖拽排序会改变数组下标，key 若含 i 会让整列重挂载。
// 用 WeakMap 给曲目对象分配稳定 uid（同一对象始终同一 key），且天然支持重复曲目。
/** @type {WeakMap<object, number>} */
const trackUidMap = new WeakMap()
let trackUidSeq = 0
/** @param {unknown} track @param {number} [index] */
export function trackUid(track, index) {
  // 曲目自带的 key 已经是稳定业务 ID（路径 / 平台 ID）；优先用它，避免歌单从磁盘重载后整列新对象、WeakMap 生成新 id 导致整列重挂载。
  if (track && typeof track === 'object' && 'key' in track && typeof track.key === 'string' && track.key) {
    const base = 'k:' + track.key
    return index == null ? base : `${base}#${index}`
  }
  // 空值必须返回稳定 key，不能每次自增造成 React 永久重挂载。
  if (track == null) return 'nil'
  if (typeof track !== 'object' && typeof track !== 'function') return 'p:' + String(track)
  if (!trackUidMap.has(track)) trackUidMap.set(track, ++trackUidSeq)
  return trackUidMap.get(track) ?? 'nil'
}

// 给列表里的曲目加页面前缀 key，便于跨页判断"同一首"
/** @template {{ key?: string }} T @param {(T | null | undefined)[]} list @param {string} listId @returns {(T & { key: string })[]} */
export const withListKey = (list, listId) =>
  list.filter((t) => t != null).map((t) => ({ ...t, key: listId + '|' + String(t.key || '') }))
// 取回列表前缀之前的原始 key：用于"同一首歌"去高亮/去重判断
// 只去掉第一个 `|` 之前的前缀；key 自身再含 `|`（如平台名里的竖线）时不会被截断。
/** @param {unknown} key */
export const baseKey = (key) => {
  const s = String(key || '')
  const at = s.indexOf('|')
  return at < 0 ? s : s.slice(at + 1)
}
// 播放模式四态：图标名（对应 ui/Icon.jsx）+ 文案 + 点击后切换到的下一态。order=顺序播完即停。
export const PLAY_MODES = {
  order: { icon: 'modeOrder', label: '顺序播放', next: 'loop', hint: '播完即停' },
  loop: { icon: 'modeLoop', label: '列表循环', next: 'single', hint: '列表循环' },
  single: { icon: 'modeSingle', label: '单曲循环', next: 'shuffle', hint: '单曲循环' },
  shuffle: { icon: 'shuffle', label: '随机播放', next: 'order', hint: '随机播放' },
}
// 封面 404 时换成"透明占位"而非直接改 DOM 的 visibility。
// 直接写 style.visibility 会绕过 React，跨曲复用同一个 <img> 时新歌封面也被永久隐藏
// 换成占位 src 后，React 下次因新歌写入新 src 就能自愈。
export const TRANSPARENT_PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
/** @param {import('react').SyntheticEvent<HTMLImageElement>} e */
export const onImgError = (e) => {
  const img = e.currentTarget
  if (img.src !== TRANSPARENT_PIXEL) img.src = TRANSPARENT_PIXEL
}
// 列表缩略图：行封面只显示 32px，队列却常有上百首，直接取原图会一次性下载并解码
// 几十 MB。这里按源白名单降尺寸：网易云 p*.music.126.net 支持 ?param=NyN
// （实测 1.2MB → 8KB，96px 以下显示足够清晰）；QQ 音乐替换文件名中的
// R300x300M 段。认不出的源原样返回，避免影响第三方或本地图。
/** @type {Map<string, string>} */
const thumbCache = new Map()
const THUMB_CACHE_MAX = 400
/** @param {unknown} url @param {number} [side] */
export const thumbUrl = (url, side = 96) => {
  const u = String(url || '')
  if (!/^https?:/i.test(u)) return u
  const key = `${side}|${u}`
  // 命中后挪到队尾，Map 迭代顺序才是真正的 LRU 淘汰顺序。
  const hit = thumbCache.get(key)
  if (hit !== undefined) {
    thumbCache.delete(key)
    thumbCache.set(key, hit)
    return hit
  }
  const out = computeThumbUrl(u, side)
  // 满额时只淘汰最老的一条，不能 clear 整表导致回列表时全部零命中。
  if (thumbCache.size >= THUMB_CACHE_MAX) {
    const oldest = thumbCache.keys().next().value
    if (oldest !== undefined) thumbCache.delete(oldest)
  }
  thumbCache.set(key, out)
  return out
}
/** @param {string} u @param {number} side */
const computeThumbUrl = (u, side) => {
  try {
    const p = new URL(u)
    if (p.host.includes('music.126.net')) {
      p.searchParams.set('param', `${side}y${side}`)
      return p.href
    }
    // albummid 为空时会拼出 …M000.jpg 的空地址，必然 404。这里直接当无封面处理：
    // 返回透明像素、不发起请求，渲染层使用占位色块。
    if (p.host.includes('y.qq.com') && /M000\.jpg$/i.test(p.pathname)) return TRANSPARENT_PIXEL
    if (p.host.includes('y.qq.com') && /R\d+x\d+M/.test(p.pathname)) {
      /* QQ 封面只有 300/500/800 三档，R96x96M 等中间尺寸会直接 404，
         因此向上取到最近的合法档。 */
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
/** @param {unknown} url */
export const artType = (url) => {
  const u = String(url || '')
  // 主进程把远端封面转成 data URL 后，扩展名已经不存在；必须读 data: 的 MIME。
  const dataMime = u.match(/^data:image\/([^;,]+)/i)?.[1]?.toLowerCase()
  if (dataMime) return dataMime === 'jpg' ? 'image/jpeg' : `image/${dataMime}`
  const m = u.match(/\.(jpe?g|png|webp|gif)(?:$|\?|#)/i)
  const ext = m ? m[1].toLowerCase() : ''
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg'
  if (ext === 'webp') return 'image/webp'
  if (ext === 'gif') return 'image/gif'
  return 'image/png'
}
