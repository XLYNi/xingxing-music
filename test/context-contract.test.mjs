import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const srcDir = path.join(root, 'src')
const appPath = path.join(srcDir, 'App.jsx')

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
 * usePlayer/useLibrary/useUI 的解构键
 * 与 App.jsx 中对应 Context value 的键。
 */
test('页面解构的 Context 字段都存在于 Provider value', () => {
  const app = readFileSync(appPath, 'utf8')
  const contextKeys = {}
  for (const name of ['player', 'library', 'ui']) {
    const start = app.indexOf(`const ${name}ContextValue = useMemo(`)
    assert.ok(start !== -1, `${name}ContextValue 未找到`)
    // Prettier 会把 useMemo( => ({ ... }), [...]) 拆成多行，不能再依赖
    // 单行 `useMemo( => ({` 的字面量；从箭头函数的对象起点找配对的 `}), [`。
    const arrow = app.indexOf('=> ({', start)
    assert.ok(arrow !== -1, `${name}ContextValue 未找到`)
    const bodyStart = app.indexOf('{', arrow)
    const tail = /\n\s*\}\),\s*\[/.exec(app.slice(bodyStart))
    assert.ok(bodyStart !== -1 && tail, `${name}ContextValue 未找到`)
    const body = app.slice(bodyStart + 1, bodyStart + tail.index)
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
    for (const name of ['player', 'library', 'ui']) {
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
