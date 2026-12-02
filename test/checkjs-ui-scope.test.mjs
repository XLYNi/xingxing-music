/*
 * checkJs 范围回归：组件、hooks 与 pages/App 必须留在 UI 渐进类型层里，
 * 不能因为改 tsconfig 或 typecheck 脚本而静默退出质量门。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const config = JSON.parse(readFileSync(path.join(root, 'tsconfig.checkjs-ui.json'), 'utf8'))
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))

test('checkjs-ui 配置覆盖组件、hooks 与页面入口', () => {
  assert.equal(config.compilerOptions?.checkJs, true)
  assert.ok(config.include.includes('src/components/**/*.jsx'))
  assert.ok(config.include.includes('src/hooks/**/*.js'))
  assert.ok(config.include.includes('src/pages/**/*.jsx'))
  assert.ok(config.include.includes('src/App.jsx'))
  assert.ok(config.include.includes('src/types/**/*.d.ts'))
})

test('typecheck 脚本会执行 checkjs-ui 配置', () => {
  assert.match(pkg.scripts.typecheck, /tsconfig\.checkjs-ui\.json/)
  assert.match(pkg.scripts['typecheck:ui'], /tsconfig\.checkjs-ui\.json/)
})

test('页面/共享组件边界使用具名 props 类型', () => {
  const boundaries = [
    ['src/components/EntryCard.jsx', 'EntryCardProps'],
    ['src/components/ScenarioCard.jsx', 'ScenarioCardProps'],
    ['src/components/AccountCard.jsx', 'AccountCardProps'],
    ['src/components/PlayerBar.jsx', 'PlayerBarProps'],
    ['src/components/PlayerSettingsPopover.jsx', 'PlayerSettingsPopoverProps'],
    ['src/components/TrackRow.jsx', 'TrackRowProps'],
    ['src/hooks/useSystemMedia.js', 'SystemMediaOptions'],
    ['src/pages/settings/SettingsGroup.jsx', 'SettingsGroupProps'],
    ['src/ui/PlaybackArea.jsx', 'PlaybackAreaProps'],
  ]
  for (const [file, typeName] of boundaries) {
    const source = readFileSync(path.join(root, file), 'utf8')
    assert.match(source, new RegExp(typeName), `${file} 缺少 ${typeName}`)
    assert.doesNotMatch(source, /@param \{any\} props/, `${file} 仍把 props 声明为 any`)
    assert.doesNotMatch(source, /NamedExoticComponent<any>/, `${file} 仍把组件 props 声明为 any`)
  }
})
