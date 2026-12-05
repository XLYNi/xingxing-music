import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = path.join(root, 'src')
const contextPaths = {
  playerState: path.join(srcDir, 'hooks', 'usePlayerStateContextValue.js'),
  playerActions: path.join(srcDir, 'hooks', 'usePlayerActionsContextValue.js'),
  queue: path.join(srcDir, 'hooks', 'useQueueContextValue.js'),
  queueSelection: path.join(srcDir, 'hooks', 'useQueueSelectionContextValue.js'),
  library: path.join(srcDir, 'hooks', 'useLibraryContextValue.js'),
  download: path.join(srcDir, 'hooks', 'useDownloadContextValue.js'),
  history: path.join(srcDir, 'hooks', 'useHistoryContextValue.js'),
  search: path.join(srcDir, 'hooks', 'useSearchContextValue.js'),
  explore: path.join(srcDir, 'hooks', 'useExploreContextValue.js'),
  navigation: path.join(srcDir, 'hooks', 'useNavigationContextValue.js'),
  settings: path.join(srcDir, 'hooks', 'useSettingsContextValue.js'),
  appearance: path.join(srcDir, 'hooks', 'useAppearanceContextValue.js'),
  account: path.join(srcDir, 'hooks', 'useAccountContextValue.js'),
  appActions: path.join(srcDir, 'hooks', 'useAppActionsValue.js'),
}
const CONTEXT_NAMES = [
  'playerState',
  'playerActions',
  'queue',
  'queueSelection',
  'library',
  'download',
  'history',
  'search',
  'explore',
  'navigation',
  'settings',
  'appearance',
  'account',
  'appActions',
]

function walkJs(dir) {
  const out = []
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name)
    if (ent.isDirectory()) out.push(...walkJs(full))
    else if (/\.(js|jsx)$/.test(ent.name)) out.push(full)
  }
  return out
}

/*
 * Context 拆分后最容易犯的错：Provider 的 value 对象漏字段，页面解构到 undefined，表现为“点了没反应”而不是报错。这里静态对齐
 * usePlayerState/usePlayerActions/useQueue/useQueueSelection/useLibrary/useDownload/useHistory/useSearch/useExplore/useNavigation/useSettings/useAppearance/useAccount/useAppActions 的解构键
 * 与 hooks/use*ContextValue.js 中对应 Context value 的键。
 */
test('页面解构的 Context 字段都存在于 Provider value', () => {
  const contextKeys = {}
  for (const name of CONTEXT_NAMES) {
    const source = readFileSync(contextPaths[name], 'utf8')
    const start = source.indexOf('useMemo(')
    assert.ok(start !== -1, `${name}ContextValue 未找到`)
    // Prettier 会把 useMemo( => ({ ... }), [...]) 拆成多行，也可能压成一行；
    // 从箭头函数的对象起点做花括号配平，不依赖换行形状。
    const arrow = source.indexOf('=> ({', start)
    assert.ok(arrow !== -1, `${name}ContextValue 未找到`)
    const bodyStart = source.indexOf('{', arrow)
    let depth = 0
    let bodyEnd = -1
    for (let i = bodyStart; i < source.length; i++) {
      if (source[i] === '{') depth++
      else if (source[i] === '}') {
        depth--
        if (depth === 0) {
          bodyEnd = i
          break
        }
      }
    }
    assert.ok(bodyStart !== -1 && bodyEnd !== -1, `${name}ContextValue 未找到`)
    const body = source.slice(bodyStart + 1, bodyEnd)
    contextKeys[name] = new Set(
      body.split(/\r?\n/).flatMap((line) =>
        line
          .split(',')
          .map((part) => part.trim().split(':')[0].trim())
          .filter((key) => /^[A-Za-z_$][\w$]*$/.test(key)),
      ),
    )
  }

  const missing = []
  for (const file of walkJs(srcDir)) {
    const text = readFileSync(file, 'utf8')
    for (const name of CONTEXT_NAMES) {
      const re = new RegExp(
        `const\\s*\\{([^}]*)\\}\\s*=\\s*use${name[0].toUpperCase()}${name.slice(1)}\\(\\)`,
        'g',
      )
      for (const match of text.matchAll(re)) {
        for (const raw of match[1].split(',')) {
          const key = raw.trim().split(':')[0].trim().split('=')[0].trim()
          if (key && !contextKeys[name].has(key)) {
            missing.push(`${path.relative(root, file)} -> ${name}.${key}`)
          }
        }
      }
    }
  }
  assert.deepEqual(missing, [])
})
