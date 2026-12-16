/*
 * 快捷键的唯一前端格式化/匹配入口。主进程只存规范化字符串（如 Control+ArrowRight），这里负责把 KeyboardEvent
 * 转成同一种写法，避免录制、显示、匹配三套逻辑各写各的。
 */
export const SHORTCUT_ITEMS = [
  { id: 'playPause', label: '播放 / 暂停' },
  { id: 'next', label: '下一首' },
  { id: 'prev', label: '上一首' },
  { id: 'volumeUp', label: '音量 +5%' },
  { id: 'volumeDown', label: '音量 -5%' },
  { id: 'mute', label: '静音开关' },
  { id: 'seekForward', label: '快进 5 秒' },
  { id: 'seekBack', label: '快退 5 秒' },
  { id: 'focusSearch', label: '聚焦搜索' },
  { id: 'focusSearchAlt', label: '聚焦搜索（备用）' },
  { id: 'openSettings', label: '打开设置' },
  { id: 'showShortcuts', label: '快捷键说明' },
]

export const DEFAULT_SHORTCUTS = {
  playPause: 'Space',
  next: 'ArrowRight',
  prev: 'ArrowLeft',
  volumeUp: 'ArrowUp',
  volumeDown: 'ArrowDown',
  mute: 'KeyM',
  seekForward: 'Shift+ArrowRight',
  seekBack: 'Shift+ArrowLeft',
  focusSearch: 'Control+KeyF',
  focusSearchAlt: 'Slash',
  openSettings: 'Control+Comma',
  showShortcuts: 'Shift+Slash',
}

const MOD_ORDER = ['Control', 'Alt', 'Shift']
const CODE_ALLOW =
  /^(?:Key[A-Z]|Digit[0-9]|F(?:[1-9]|1[0-2])|Space|Arrow(?:Up|Down|Left|Right)|Comma|Period|Slash|Semicolon|Quote|BracketLeft|BracketRight|Minus|Equal|Backquote|Home|End|PageUp|PageDown|Insert|Delete)$/
const NO_MOD_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyM', 'Slash'])

/** @param {unknown} input */
export function normalizeShortcut(input) {
  if (typeof input !== 'string') return null
  const parts = input.split('+').map((s) => s.trim())
  if (!parts.length || parts.some((s) => !s)) return null
  const code = parts[parts.length - 1]
  if (!CODE_ALLOW.test(code)) return null
  // Cmd 统一归一为 Control：旧数据里残留的 Meta 当 Control 别名处理，同按两个键（Control+Meta）视为重复非法。
  const mods = parts.slice(0, -1).map((m) => (m === 'Meta' ? 'Control' : m))
  if (mods.some((m) => !MOD_ORDER.includes(m))) return null
  if (new Set(mods).size !== mods.length) return null
  if (!mods.length && !NO_MOD_KEYS.has(code)) return null
  const ordered = MOD_ORDER.filter((m) => mods.includes(m))
  return [...ordered, code].join('+')
}

/** @param {unknown} input */
export function normalizeShortcuts(input) {
  const src = /** @type {Record<string, unknown>} */ (input && typeof input === 'object' ? input : {})
  /** @type {Record<string, string>} */
  const out = { ...DEFAULT_SHORTCUTS }
  for (const { id } of SHORTCUT_ITEMS) {
    const value = normalizeShortcut(src[id])
    if (value) out[id] = value
  }
  return out
}

/** @param {KeyboardEvent} e */
export function shortcutFromEvent(e) {
  if (!e || !CODE_ALLOW.test(String(e.code || ''))) return null
  /** @type {string[]} */
  const mods = []
  if (e.ctrlKey || e.metaKey) mods.push('Control')
  if (e.altKey) mods.push('Alt')
  if (e.shiftKey) mods.push('Shift')
  if (!mods.length && !NO_MOD_KEYS.has(e.code)) return null
  // Cmd/Ctrl 同义：只记成 Control，不再额外记 Meta（否则录出来是 Control+Meta+KeyF，匹配不上默认键）。
  const ordered = MOD_ORDER.filter((m) => mods.includes(m))
  return [...ordered, e.code].join('+')
}

/** @param {KeyboardEvent} e @param {string} combo */
export function matchesShortcut(e, combo) {
  const spec = normalizeShortcut(combo)
  if (!spec) return false
  const parts = spec.split('+')
  const code = parts[parts.length - 1]
  if (e.code !== code) return false
  const mods = new Set(parts.slice(0, -1))
  const ctrl = e.ctrlKey || e.metaKey
  if (mods.has('Control') !== ctrl) return false
  if (mods.has('Alt') !== e.altKey) return false
  if (mods.has('Shift') !== e.shiftKey) return false
  return true
}

/** @param {string} combo */
export function shortcutLabel(combo) {
  const spec = normalizeShortcut(combo)
  if (!spec) return '未设置'
  return spec
    .split('+')
    .map((part) => {
      if (part === 'Control') return 'Ctrl'
      if (part === 'Space') return '空格'
      if (part === 'ArrowUp') return '↑'
      if (part === 'ArrowDown') return '↓'
      if (part === 'ArrowLeft') return '←'
      if (part === 'ArrowRight') return '→'
      if (part === 'Comma') return ','
      if (part === 'Period') return '.'
      if (part === 'Slash') return '/'
      if (part === 'Semicolon') return ';'
      if (part === 'Quote') return "'"
      if (part === 'BracketLeft') return '['
      if (part === 'BracketRight') return ']'
      if (part === 'Minus') return '-'
      if (part === 'Equal') return '='
      if (part === 'Backquote') return '`'
      if (part.startsWith('Key')) return part.slice(3)
      if (part.startsWith('Digit')) return part.slice(5)
      return part
    })
    .join(' + ')
}
