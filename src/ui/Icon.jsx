/*
 * ============================================================
 * 星星Music 统一图标集
 * - 全部 24×24 网格、线性描边、统一 strokeWidth（1.7）
 * - 用 SVG 组件替代散落的字形图标，保证跨平台形状一致
 * ============================================================
 */

const P = {
  /* 品牌 / 通用 */
  sparkle: (
    <>
      <path d="M12 3.2l1.7 4.6 4.6 1.7-4.6 1.7L12 15.8l-1.7-4.6L5.7 9.5l4.6-1.7z" />
      <path d="M18.4 15.6l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8z" />
    </>
  ),
  music: (
    <>
      <path d="M9 17.5V5.2l10.5-1.8v12.1" />
      <circle cx="6.2" cy="18" r="2.8" />
      <circle cx="16.7" cy="15.5" r="2.8" />
    </>
  ),
  note: (
    <>
      <path d="M10.5 18V4.6l7.5 2.2" />
      <ellipse cx="7.6" cy="18.2" rx="2.9" ry="2.5" transform="rotate(-18 7.6 18.2)" />
    </>
  ),
  disc: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <circle cx="12" cy="12" r="2.4" />
      <path d="M12 3.4a8.6 8.6 0 0 1 6.1 2.5" opacity=".55" />
    </>
  ),
  /* 云：给「网易云」这类名称里自带意象的音源一个可区分的标识 */
  cloud: (
    <>
      <path d="M7.4 18.6a4.1 4.1 0 0 1-.6-8.1 5.2 5.2 0 0 1 10-1.1 3.7 3.7 0 0 1 2.2 6.6 4.4 4.4 0 0 1-2.6 2.6" />
      <path d="M7.4 18.6h8.9" opacity=".9" />
    </>
  ),
  heart: (
    <path d="M20.4 6.2a4.4 4.4 0 0 0-6.3 0L12 8.3l-2.1-2.1a4.4 4.4 0 1 0-6.3 6.3l8.4 8.1 8.4-8.1a4.4 4.4 0 0 0 0-6.3z" />
  ),
  list: (
    <>
      <path d="M9 6.5h11M9 12h11M9 17.5h11" />
      <circle cx="4.6" cy="6.5" r="1.1" />
      <circle cx="4.6" cy="12" r="1.1" />
      <circle cx="4.6" cy="17.5" r="1.1" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 7.4V12l3.1 2" />
    </>
  ),
  download: (
    <>
      <path d="M12 3.6v10.9" />
      <path d="M7.6 10.6L12 15l4.4-4.4" />
      <path d="M4.6 20.4h14.8" />
    </>
  ),
  snow: (
    <>
      <path d="M12 3.4v17.2M4.5 7.7l15 8.6M19.5 7.7l-15 8.6" />
      <path d="M9.4 5.2L12 7.1l2.6-1.9M9.4 18.8L12 16.9l2.6 1.9" opacity=".6" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8.4" r="3.9" />
      <path d="M4.8 20.2c.8-3.9 3.8-5.8 7.2-5.8s6.4 1.9 7.2 5.8" />
    </>
  ),
  keyboard: (
    <>
      <rect x="2.8" y="6.4" width="18.4" height="11.2" rx="2.4" />
      <path d="M6.6 10.5h2.1M10.4 10.5h2.1M14.2 10.5h3.2" opacity=".8" />
      <path d="M8.4 14.7h7.2" opacity=".8" />
    </>
  ),
  /* 播放控制 */
  play: <path d="M8.6 5.4l9.2 6.1c.5.3.5 1 0 1.3l-9.2 6.1c-.6.4-1.4-.1-1.4-.8V6.2c0-.7.8-1.2 1.4-.8z" />,
  pause: (
    <>
      <rect x="7.6" y="5.6" width="3.2" height="12.8" rx="1.1" />
      <rect x="13.2" y="5.6" width="3.2" height="12.8" rx="1.1" />
    </>
  ),
  prev: (
    <>
      <path d="M18.4 6.2v11.6c0 .6-.7 1-1.2.6l-7.3-5c-.5-.4-.5-1.1 0-1.5l7.3-5c.5-.4 1.2 0 1.2.6z" />
      <path d="M5.8 5.8v12.4" />
    </>
  ),
  next: (
    <>
      <path d="M5.6 6.2v11.6c0 .6.7 1 1.2.6l7.3-5c.5-.4.5-1.1 0-1.5l-7.3-5c-.5-.4-1.2 0-1.2.6z" />
      <path d="M18.2 5.8v12.4" />
    </>
  ),
  /*
   * 播放模式：顺序播完即停 / 列表循环 / 单曲循环 / 随机
   * 顺序＝列表 + 向下的箭头（"一条一条往下走，走完就停"）。刻意不用"箭头撞竖杠"（会和下一曲 ▶| 撞），箭头尾部只有 V 形箭头、没有托盘线，也不会被读成下载
   */
  modeOrder: (
    <>
      <path d="M4.8 7.2h7.2" />
      <path d="M4.8 12h7.2" />
      <path d="M4.8 16.8h7.2" />
      <path d="M17.4 6.8v8.4" />
      <path d="M14.8 12.4l2.6 2.6 2.6-2.6" />
    </>
  ),
  modeLoop: (
    <>
      <path d="M5.2 11.4V9.8a3 3 0 0 1 3-3h10" />
      <path d="M15.8 4.4l2.4 2.4-2.4 2.4" />
      <path d="M18.8 12.6v1.6a3 3 0 0 1-3 3h-10" />
      <path d="M8.2 19.6L5.8 17.2l2.4-2.4" />
    </>
  ),
  modeSingle: (
    <>
      <path d="M5.2 11.4V9.8a3 3 0 0 1 3-3h10" />
      <path d="M15.8 4.4l2.4 2.4-2.4 2.4" />
      <path d="M18.8 12.6v1.6a3 3 0 0 1-3 3h-10" />
      <path d="M8.2 19.6L5.8 17.2l2.4-2.4" />
      <path d="M10.6 10.4l1.6-1v4.2" strokeWidth="1.9" />
    </>
  ),
  shuffle: (
    <>
      <path d="M4.4 7.2h3.4l8.4 9.6h3.4" />
      <path d="M17.2 4.8l2.6 2.4-2.6 2.4" />
      <path d="M4.4 16.8h3.4l2.6-3" />
      <path d="M13.4 10.2l2.8-3h3.4" />
      <path d="M17.2 14.4l2.6 2.4-2.6 2.4" />
    </>
  ),
  /* 功能 */
  /* 齿轮：真正的 cog（外环 + 8 齿 + 内孔），用于"设置"入口 */
  gear: (
    <>
      <circle cx="12" cy="12" r="6.1" />
      <circle cx="12" cy="12" r="2.4" />
      <path d="M12 3.5v2.4M12 18.1v2.4M3.5 12h2.4M18.1 12h2.4M6 6l1.7 1.7M16.3 16.3l1.7 1.7M18 6l-1.7 1.7M7.7 16.3L6 18" />
    </>
  ),
  /* 播放设置：滑杆语义（倍速 / 定时 / EQ），比"太阳状齿轮"更不易被误读成亮度 */
  settings: (
    <>
      <path d="M4.4 7.4h9M17.6 7.4h2M4.4 16.6h2M10.6 16.6h9" />
      <circle cx="15.4" cy="7.4" r="2.2" />
      <circle cx="8.4" cy="16.6" r="2.2" />
    </>
  ),
  volumeHigh: (
    <>
      <path d="M4.2 9.4h3l4-3.2v11.6l-4-3.2h-3z" />
      <path d="M15 9.2a4 4 0 0 1 0 5.6" />
      <path d="M17.6 6.6a7.6 7.6 0 0 1 0 10.8" opacity=".7" />
    </>
  ),
  volumeLow: (
    <>
      <path d="M4.2 9.4h3l4-3.2v11.6l-4-3.2h-3z" />
      <path d="M15 9.2a4 4 0 0 1 0 5.6" />
    </>
  ),
  volumeMute: (
    <>
      <path d="M4.2 9.4h3l4-3.2v11.6l-4-3.2h-3z" />
      <path d="M15.4 9.8l4.4 4.4M19.8 9.8l-4.4 4.4" />
    </>
  ),
  lyrics: (
    <>
      <path d="M6 8.4h8.6M6 12h11.4M6 15.6h6.4" />
      <path d="M19.6 5.4v9.2" opacity=".5" />
    </>
  ),
  x: <path d="M6 6l12 12M18 6l-12 12" />,
  check: <path d="M5.4 12.6l4.4 4.4 8.8-9.6" />,
  plus: <path d="M12 5.2v13.6M5.2 12h13.6" />,
  folder: (
    <>
      <path d="M3.6 8.2a2 2 0 0 1 2-2h3.6l2 2.4h6.4a2 2 0 0 1 2 2v6.6a2 2 0 0 1-2 2H5.6a2 2 0 0 1-2-2z" />
    </>
  ),
  refresh: (
    <>
      <path d="M19.2 12a7.2 7.2 0 1 1-2.2-5.1" />
      <path d="M19.4 5.2v3.6h-3.6" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 11v5.6" />
      <circle cx="12" cy="8" r="1" />
    </>
  ),
  search: (
    <>
      <circle cx="10.8" cy="10.8" r="6.2" />
      <path d="M15.4 15.4l4.2 4.2" />
    </>
  ),
  chevronRight: <path d="M9 5.6l6.4 6.4-6.4 6.4" />,
  chevronLeft: <path d="M15 5.6L8.6 12l6.4 6.4" />,
  chevronDown: <path d="M6.6 9.4l5.4 5.2 5.4-5.2" />,
  /* 队列排序：纯上下箭头，和翻页用的 chevron 区分开 */
  arrowUp: (
    <>
      <path d="M12 19.4V5.2" />
      <path d="M6.4 10.8 12 5.2l5.6 5.6" />
    </>
  ),
  arrowDown: (
    <>
      <path d="M12 4.6v14.2" />
      <path d="M6.4 13.2 12 18.8l5.6-5.6" />
    </>
  ),
  trash: (
    <>
      <path d="M4.8 7.4h14.4" />
      <path d="M9.4 7.4V5.6h5.2v1.8" />
      <path d="M6.6 7.4l.9 11a1.8 1.8 0 0 0 1.8 1.6h5.4a1.8 1.8 0 0 0 1.8-1.6l.9-11" />
    </>
  ),
}

/* 旧代码里以字形当图标的位置，统一映射到新图标名 */
export const GLYPH_TO_NAME = {
  '♫': 'music',
  '♪': 'note',
  '♩': 'music',
  '♬': 'music',
  '♡': 'heart',
  '≡': 'list',
  '◷': 'clock',
  '⇣': 'download',
  '❄': 'snow',
  '◍': 'disc',
  '◉': 'user',
  '⌨': 'keyboard',
  '✦': 'sparkle',
  '⚙': 'settings',
  '▶': 'play',
  '❚❚': 'pause',
  '‹': 'chevronLeft',
  '›': 'chevronRight',
  '✓': 'check',
  '×': 'x',
}

/** @param {string} g */
export const glyphName = (g) => /** @type {Record<string, string>} */ (GLYPH_TO_NAME)[g] || 'music'

/*
 * HIG 要求导航栏优先使用实心符号：选中项改用实心/加粗图标，其余保持线性，让"选中"这件事有第三种信号（颜色 + 字重 + 图形密度）
 * 注意：**线性图标不能靠 fill 直接"填实"**。开放折线被填充后会得到错误形状（时钟的指针会变成一块三角、雪花会糊成一团），所以需要实心的图标必须单独给一份 solid 版本 —— 这也正是 SF
 * Symbols 的做法：outline 与 fill 是两套图形，不是同一套改个属性。
 */
const FILLABLE = new Set(['heart', 'disc', 'user', 'music', 'note'])

const SOLID = {
  /* 播放队列：三条实心条 + 三个实心圆点 */
  list: (
    <>
      <rect x="8.8" y="5.4" width="11.2" height="2.2" rx="1.1" fill="currentColor" stroke="none" />
      <rect x="8.8" y="10.9" width="11.2" height="2.2" rx="1.1" fill="currentColor" stroke="none" />
      <rect x="8.8" y="16.4" width="11.2" height="2.2" rx="1.1" fill="currentColor" stroke="none" />
      <circle cx="4.8" cy="6.5" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="4.8" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="4.8" cy="17.5" r="1.5" fill="currentColor" stroke="none" />
    </>
  ),
  /* 最近播放：实心盘 + 用 evenodd 挖出"指针"缺口。挖空比"再画一层白针"稳：缺口透出的是底下的选中胶囊，浅色/深色主题都成立。 */
  clock: (
    <path
      fillRule="evenodd"
      d="M12 3.6a8.4 8.4 0 1 0 0 16.8 8.4 8.4 0 1 0 0-16.8zM11.2 6.9h1.6v4.3h5.3v1.6h-6.9z"
      fill="currentColor"
      stroke="none"
    />
  ),
  /* 下载管理：实心箭头 + 实心底座 */
  download: (
    <>
      <path d="M10.85 3.4h2.3v8.6h3.6L12 16.9l-4.75-4.9h3.6z" fill="currentColor" stroke="none" />
      <rect x="4.6" y="19.2" width="14.8" height="2.3" rx="1.15" fill="currentColor" stroke="none" />
    </>
  ),
  /* 落雪聚合：加厚的六出雪花 + 实心花心 */
  snow: (
    <>
      <path d="M12 3.4v17.2M4.5 7.7l15 8.6M19.5 7.7l-15 8.6" fill="none" strokeWidth="2.9" />
      <circle cx="12" cy="12" r="2.1" fill="currentColor" stroke="none" />
    </>
  ),
  /* 网易云：实心云块（三团 + 一道平底） */
  cloud: (
    <>
      <circle cx="8" cy="13.9" r="4.6" fill="currentColor" stroke="none" />
      <circle cx="12.4" cy="11.2" r="5.2" fill="currentColor" stroke="none" />
      <circle cx="16.5" cy="14.1" r="4.3" fill="currentColor" stroke="none" />
      <rect x="7.4" y="13.4" width="9.6" height="5.4" rx="2.7" fill="currentColor" stroke="none" />
    </>
  ),
  /* 设置：实心盘 + 挖空内孔（evenodd）+ 加厚的八齿 */
  gear: (
    <>
      <path
        fillRule="evenodd"
        d="M12 5.9a6.1 6.1 0 1 0 0 12.2 6.1 6.1 0 1 0 0-12.2zm0 3.7a2.4 2.4 0 1 1 0 4.8 2.4 2.4 0 1 1 0-4.8z"
        fill="currentColor"
        stroke="none"
      />
      <path
        d="M12 3.1v2.9M12 18v2.9M3.1 12h2.9M18 12h2.9M6 6l1.9 1.9M16.1 16.1l1.9 1.9M18 6l-1.9 1.9M7.9 16.1L6 18"
        fill="none"
        strokeWidth="2.2"
      />
    </>
  ),
}

/**
 * @typedef {Omit<import('react').SVGProps<SVGSVGElement>, 'name' | 'strokeWidth'> & {
 *   name: string,
 *   size?: number,
 *   className?: string,
 *   strokeWidth?: number,
 *   filled?: boolean,
 * }} IconProps
 */

/** @param {IconProps} props */
export default function Icon({
  name,
  size = 18,
  className = '',
  strokeWidth = 1.7,
  filled = false,
  ...rest
}) {
  const solids = /** @type {Record<string, import('react').ReactNode>} */ (SOLID)
  const paths = /** @type {Record<string, import('react').ReactNode>} */ (P)
  const solidBody = filled ? solids[name] : null
  const body = solidBody || paths[name] || P.music
  /*
   * 两条实心路径：① 有专门 solid 图形的（list/clock/download/snow/cloud/gear）→ 直接换图形，svg 的 fill 交空，由图形自己声明哪几块是实心、哪几笔仍是线；②
   * 本身是闭合轮廓、填充即得实心的（heart/disc/user/music/note）→ fill 整块填色。
   */
  const fillBody = !solidBody && filled && FILLABLE.has(name)
  return (
    <svg
      className={`ic ${filled ? 'ic-filled' : ''} ${className}`.trim()}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={fillBody ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 2.15 : strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {body}
    </svg>
  )
}
