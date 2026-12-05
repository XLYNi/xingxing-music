/*
 * 域判定：按选择器里出现的 class 名归类。
 *
 * 关键：用「完整 class 名匹配前缀」而不是正则字符类，避免
 * `\.wall-[a-z]` 只匹配一个字母这种错误。
 */

// 每个域的前缀清单（class 名以这些前缀开头即归属该域）
const PREFIXES = {
  playerbar: ['playerbar', 'bar-', 'lq-slider', 'seg-liquid', 'controls', 'bar-tools', 'bar-center'],
  sidebar: ['side-nav', 'nav-', 'nav-group', 'nav-lift', 'nav-stage', 'nav-icon', 'nav-retry'],
  titlebar: ['titlebar', 'brand-', 'window-controls'],
  search: ['global-search', 'gs-'],
  tracklist: [
    'track-row',
    'track-list',
    'row-',
    'queue-list',
    'queue-',
    'playing-bars',
    'empty-hint',
    'empty-icon',
    'filter-row',
  ],
  card: [
    'entry-',
    'scenario-',
    'lx-card',
    'lx-load',
    'lx-fresh',
    'lx-home',
    'discover-',
    'stage-badge',
    'content-head',
    'content-sub',
  ],
  settings: ['settings', 'set-', 'cache-', 'wall-preset', 'wall-dim', 'glass-layer', 'glass-'],
  modal: [
    'modal',
    'ctx-',
    'pl-',
    'pl-dialog',
    'pl-pick',
    'confirm-',
    'login-',
    'ps-',
    'quality-menu',
    'shortcut-',
    'note-box',
    'tip-box',
    'qr-',
    'soft-btn',
  ],
  stage: [
    'stage-sheet',
    'stage-blob',
    'stage-back',
    'stage-source',
    'stage-cover',
    'stage-lyric',
    'stage-title',
    'stage-artist',
    'stage-badges',
    'stage-',
    'lyric-',
    'lyrics',
  ],
  wall: ['wall-', 'crash-', 'live-wall'],
  account: ['account-', 'login-btn'],
  // 页面级域
  downloads: ['download-'],
  history: ['history-'],
  discover: ['lx-', 'explore-', 'discover'],
  // 通用/基础
  base: [],
}

// 长前缀优先，避免 `bar-` 抢走 `bar-tools`
const ALL = Object.entries(PREFIXES)
  .flatMap(([dom, list]) => list.map((p) => ({ dom, prefix: p })))
  .sort((a, b) => b.prefix.length - a.prefix.length)

/** 从选择器里取出所有 class 名 */
function classNamesOf(sel) {
  const out = []
  for (const m of sel.matchAll(/\.([A-Za-z_][\w-]*)/g)) out.push(m[1])
  return out
}

export function domainOf(sel) {
  const classes = classNamesOf(sel)
  if (!classes.length) return 'base'
  // 统计每个域命中的 class 数，取最多的
  const score = {}
  for (const c of classes) {
    for (const { dom, prefix } of ALL) {
      if (c === prefix || c.startsWith(prefix)) {
        score[dom] = (score[dom] || 0) + prefix.length // 长前缀权重更高
        break
      }
    }
  }
  const best = Object.entries(score).sort((a, b) => b[1] - a[1])[0]
  return best ? best[0] : 'base'
}

export { PREFIXES, classNamesOf }
