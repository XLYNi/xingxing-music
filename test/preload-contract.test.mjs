import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const preloadPath = path.join(root, 'electron', 'preload.cjs')
const contractPath = path.join(root, 'src', 'types', 'electronApi.d.ts')

function parse(file, kind) {
  return ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, kind)
}

const preload = parse(preloadPath, ts.ScriptKind.JS)
const contract = parse(contractPath, ts.ScriptKind.TS)

/** @param {import('typescript').Node} node */
function propertyName(node) {
  if (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node)) return node.text
  return null
}

/** @param {import('typescript').ObjectLiteralExpression} object */
function objectKeys(object) {
  return object.properties.map((prop) => {
    if (ts.isShorthandPropertyAssignment(prop)) return prop.name.text
    if (ts.isPropertyAssignment(prop) || ts.isMethodDeclaration(prop)) return propertyName(prop.name)
    return null
  })
}

/** @param {string} name */
function variableObject(name) {
  let found = null
  /** @param {import('typescript').Node} node */
  const visit = (node) => {
    if (found) return
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) {
      if (node.initializer && ts.isObjectLiteralExpression(node.initializer)) found = node.initializer
    }
    ts.forEachChild(node, visit)
  }
  visit(preload)
  assert.ok(found, `preload 缺少对象变量 ${name}`)
  return found
}

/** @param {string} varName @param {string} key */
function nestedObjectKeys(varName, key) {
  const object = variableObject(varName)
  for (const prop of object.properties) {
    if (ts.isPropertyAssignment(prop) && propertyName(prop.name) === key) {
      assert.ok(ts.isObjectLiteralExpression(prop.initializer), `${varName}.${key} 必须是对象字面量`)
      return objectKeys(prop.initializer)
    }
  }
  assert.fail(`${varName} 缺少 ${key}`)
}

const exposeCall = (() => {
  let call = null
  /** @param {import('typescript').Node} node */
  const visit = (node) => {
    if (call) return
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'exposeInMainWorld' &&
      node.arguments.length >= 2 &&
      ts.isStringLiteral(node.arguments[0]) &&
      node.arguments[0].text === 'electronAPI' &&
      ts.isObjectLiteralExpression(node.arguments[1])
    ) {
      call = node
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(preload)
  assert.ok(call, 'preload 必须调用 contextBridge.exposeInMainWorld("electronAPI", ...)')
  return call
})()

const exposed = /** @type {import('typescript').ObjectLiteralExpression} */ (exposeCall.arguments[1])

/** @param {string} name */
function interfaceMembers(name) {
  const decl = contract.statements.find((node) => ts.isInterfaceDeclaration(node) && node.name.text === name)
  assert.ok(decl, `契约缺少 interface ${name}`)
  const names = new Set()
  for (const member of decl.members) {
    if (ts.isPropertySignature(member) || ts.isMethodSignature(member)) {
      const key = propertyName(member.name)
      if (key) names.add(key)
    }
  }
  for (const clause of decl.heritageClauses || []) {
    for (const type of clause.types) {
      const parent = type.expression.getText(contract)
      for (const key of interfaceMembers(parent)) names.add(key)
    }
  }
  return names
}

function flatApiMembers() {
  const alias = contract.statements.find(
    (node) => ts.isTypeAliasDeclaration(node) && node.name.text === 'ElectronFlatApi',
  )
  assert.ok(alias, '契约缺少 type ElectronFlatApi')
  assert.ok(ts.isIntersectionTypeNode(alias.type), 'ElectronFlatApi 必须是接口交集')
  const names = new Set()
  for (const item of alias.type.types) {
    assert.ok(ts.isTypeReferenceNode(item), 'ElectronFlatApi 只允许引用 interface')
    for (const key of interfaceMembers(item.typeName.getText(contract))) names.add(key)
  }
  return names
}

const NAMESPACES = [
  ['library', 'LibraryApi', 'library'],
  ['downloads', 'DownloadsApi', 'downloads'],
  ['cache', 'CacheApi', 'cache'],
  ['media', 'MediaApi', 'media'],
  ['search', 'SearchNamespaceApi', 'search'],
  ['auth', 'AuthApi', 'auth'],
  ['playback', 'PlaybackApi', 'playback'],
  ['lyrics', 'LyricsNamespaceApi', 'lyrics'],
  ['window', 'WindowRawApi', 'windowApi'],
  ['data', 'DataApi', 'data'],
  ['settings', 'SettingsApi', 'settings'],
  ['danger', 'DangerApi', 'danger'],
]

const SOURCES = [
  ['qq', 'QqApi'],
  ['netease', 'NeteaseApi'],
  ['qishui', 'QishuiApi'],
  ['lx', 'LxApi'],
]

test('preload 顶层命名空间与契约一一对应', () => {
  const exposedKeys = objectKeys(exposed).filter(Boolean).sort()
  const expected = [...NAMESPACES.map(([key]) => key), 'sources'].sort()
  assert.deepEqual(exposedKeys, expected)
})

test('每个 preload 命名空间的方法名与契约完全一致', () => {
  for (const [exposedKey, interfaceName, variable] of NAMESPACES) {
    const actual = objectKeys(variableObject(variable)).filter(Boolean).sort()
    const expected = [...interfaceMembers(interfaceName)].sort()
    assert.deepEqual(actual, expected, `${exposedKey} 与 ${interfaceName} 漂移`)
  }
})

test('sources 下的四个音源方法与契约完全一致', () => {
  const sourceKeys = objectKeys(variableObject('sources')).filter(Boolean).sort()
  assert.deepEqual(sourceKeys, SOURCES.map(([key]) => key).sort())
  for (const [source, interfaceName] of SOURCES) {
    const actual = nestedObjectKeys('sources', source).sort()
    const expected = [...interfaceMembers(interfaceName)].sort()
    assert.deepEqual(actual, expected, `sources.${source} 与 ${interfaceName} 漂移`)
  }
})

test('ElectronFlatApi 恰好覆盖所有命名空间及显式别名', () => {
  const expected = new Set()
  for (const [, interfaceName] of NAMESPACES) {
    if (interfaceName === 'SearchNamespaceApi' || interfaceName === 'LyricsNamespaceApi') continue
    if (interfaceName === 'WindowRawApi') {
      for (const key of interfaceMembers('WindowRawApi')) expected.add(key)
      continue
    }
    for (const key of interfaceMembers(interfaceName)) expected.add(key)
  }
  for (const [, interfaceName] of SOURCES) {
    for (const key of interfaceMembers(interfaceName)) expected.add(key)
  }
  expected.add('searchCancel')
  for (const key of interfaceMembers('LyricsNamespaceApi')) {
    const alias = {
      open: 'desktopLyricsOpen',
      isOpen: 'desktopLyricsIsOpen',
      close: 'desktopLyricsClose',
      update: 'desktopLyricsUpdate',
      progress: 'desktopLyricsProgress',
      onHidden: 'onDesktopLyricsHidden',
      onCommand: 'onDesktopLyricsCommand',
      getSettings: 'desktopLyricsGetSettings',
      setSettings: 'desktopLyricsSetSettings',
      onSettings: 'onDesktopLyricsSettings',
    }[key]
    assert.ok(alias, `歌词命名空间新增方法 ${key} 后必须同步扁平别名`)
    expected.add(alias)
  }
  expected.add('onWindowMaximized')

  assert.deepEqual([...flatApiMembers()].sort(), [...expected].sort())
})
