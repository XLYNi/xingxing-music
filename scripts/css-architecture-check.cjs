/*
 * CSS 架构契约检查。
 * 把“层序、文件归层、z-index token、!important 边界”变成可失败的测试，
 * 防止新增文件重新让 import 顺序决定胜负，或让裸 z-index 散落各处。
 */
const fs = require('fs')
const path = require('path')
const postcss = require('postcss')

const ROOT = path.resolve(__dirname, '..')
const SRC = path.join(ROOT, 'src')
const LAYER_ORDER = [
  'legacy.styles',
  'legacy.v2',
  'legacy.liquid',
  'tokens',
  'content',
  'functional',
  'a11y',
  'overrides',
]
const LAYERS_FILE = path.join(SRC, 'design', 'layers.css')
const MAIN_FILE = path.join(SRC, 'main.jsx')
const EXPECTED_LAYER = new Map([
  ['styles.css', 'legacy.styles'],
  ['styles-2.css', 'legacy.styles'],
  ['styles-3.css', 'legacy.styles'],
  ['ui-v2.css', 'legacy.v2'],
  ['ui-v2-2.css', 'legacy.v2'],
  ['ui-v2-3.css', 'legacy.v2'],
  ['ui-v2-4.css', 'legacy.v2'],
  ['ui-liquid.css', 'legacy.liquid'],
  ['ui-liquid-2.css', 'legacy.liquid'],
  ['ui-liquid-3.css', 'legacy.liquid'],
  ['design/ui-liquid/02-content.css', 'legacy.liquid'],
  ['design/ui-liquid/03-playerbar.css', 'legacy.liquid'],
  ['design/ui-liquid/03-playerbar-2.css', 'legacy.liquid'],
  ['design/ui-liquid/03-playerbar-3.css', 'legacy.liquid'],
  ['design/ui-liquid/04-popovers-stage.css', 'legacy.liquid'],
  ['design/ui-liquid/04-popovers-stage-2.css', 'legacy.liquid'],
  ['design/ui-liquid/05-overlays.css', 'legacy.liquid'],
  ['design/ui-liquid/05-overlays-2.css', 'legacy.liquid'],
  ['design/ui-liquid/06-controls.css', 'legacy.liquid'],
  ['design/tokens.css', 'tokens'],
  ['design/content-layer.css', 'content'],
  ['design/functional-layer.css', 'functional'],
  ['design/a11y.css', 'a11y'],
  ['design/overrides.css', 'overrides'],
])

let failed = 0
const fail = (msg) => {
  failed++
  console.error('FAIL ' + msg)
}
const ok = (msg) => console.log('OK ' + msg)

function walkCss(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walkCss(full, out)
    else if (entry.name.endsWith('.css')) out.push(full)
  }
  return out
}

/* 1. layers.css 只能有一条 @layer 声明，且顺序固定。 */
const layersRaw = fs.readFileSync(LAYERS_FILE, 'utf8')
const layersRoot = postcss.parse(layersRaw, { from: LAYERS_FILE })
const topNodes = layersRoot.nodes.filter((n) => n.type !== 'comment')
if (
  topNodes.length !== 1 ||
  topNodes[0].type !== 'atrule' ||
  topNodes[0].name !== 'layer' ||
  topNodes[0].nodes
) {
  fail('design/layers.css 必须只包含一条无块 @layer 声明')
} else {
  const declared = topNodes[0].params.split(',').map((s) => s.trim())
  if (declared.join(',') !== LAYER_ORDER.join(',')) {
    fail(`层序错误：期望 ${LAYER_ORDER.join(' → ')}，实际 ${declared.join(' → ')}`)
  } else {
    ok(`层序固定：${declared.join(' → ')}`)
  }
}

/* 2. 每个 CSS 文件必须整文件处于自己的 @layer，且不得出现未归层规则。 */
for (const file of walkCss(SRC)) {
  const rel = path.relative(SRC, file).replace(/\\/g, '/')
  if (rel === 'design/layers.css') continue
  const expected = EXPECTED_LAYER.get(rel)
  if (!expected) {
    fail(`${rel} 未登记所属层`)
    continue
  }
  const root = postcss.parse(fs.readFileSync(file, 'utf8'), { from: file })
  const nonComment = root.nodes.filter((n) => n.type !== 'comment')
  const blocks = nonComment.filter((n) => n.type === 'atrule' && n.name === 'layer' && n.nodes)
  if (blocks.length !== 1) {
    fail(`${rel} 必须恰好有一个 @layer 块，实际 ${blocks.length}`)
    continue
  }
  if (blocks[0].params.trim() !== expected) {
    fail(`${rel} 层名错误：期望 ${expected}，实际 ${blocks[0].params.trim()}`)
  }
  const outside = nonComment.filter((n) => n !== blocks[0])
  if (outside.length) fail(`${rel} 有 ${outside.length} 个未归层的顶层节点`)
  if (!failed) ok(`${rel} → @layer ${expected}`)
}

/* 3. 所有 z-index 声明必须走 var(--z-*)，禁止再写裸数值。 */
let zDecls = 0
for (const file of walkCss(SRC)) {
  const root = postcss.parse(fs.readFileSync(file, 'utf8'), { from: file })
  root.walkDecls('z-index', (decl) => {
    zDecls++
    const value = decl.value.trim()
    const pureToken = /^var\(--z-[a-z0-9-]+(?:, *-?\d+)?\)$/.test(value)
    const tokenCalc = /^calc\(.*var\(--z-[a-z0-9-]+/.test(value)
    if (!pureToken && !tokenCalc) {
      fail(`${path.relative(SRC, file)}:${decl.source.start.line} z-index 裸值 ${decl.value}`)
    }
  })
}
if (!failed) ok(`z-index 全部走 token（${zDecls} 处）`)

/* 4. 断点只允许四档：980 / 900 / 860 宽，620 高。 */
const ALLOWED_WIDTH = new Set(['980', '900', '860'])
const ALLOWED_HEIGHT = new Set(['620'])
let breakpoints = 0
for (const file of walkCss(SRC)) {
  const root = postcss.parse(fs.readFileSync(file, 'utf8'), { from: file })
  root.walkAtRules('media', (at) => {
    const params = at.params
    for (const match of params.matchAll(/\(max-width:\s*(\d+(?:\.\d+)?)px\)/g)) {
      breakpoints++
      if (!ALLOWED_WIDTH.has(match[1]))
        fail(`${path.relative(SRC, file)}:${at.source.start.line} 未登记断点 max-width:${match[1]}px`)
    }
    for (const match of params.matchAll(/\(max-height:\s*(\d+(?:\.\d+)?)px\)/g)) {
      breakpoints++
      if (!ALLOWED_HEIGHT.has(match[1]))
        fail(`${path.relative(SRC, file)}:${at.source.start.line} 未登记断点 max-height:${match[1]}px`)
    }
  })
}
if (!failed) ok(`断点口径固定（${breakpoints} 处：980 / 900 / 860 / 高 620）`)

/* 5. !important 只允许出现在 a11y 层。 */
for (const file of walkCss(SRC)) {
  const rel = path.relative(SRC, file).replace(/\\/g, '/')
  if (rel === 'design/a11y.css') continue
  const root = postcss.parse(fs.readFileSync(file, 'utf8'), { from: file })
  root.walkDecls((decl) => {
    if (decl.important) fail(`${rel}:${decl.source.start.line} 非 a11y 层出现 !important`)
  })
}
if (!failed) ok('!important 仅限 a11y 层')

/*
 * 6. 玻璃只用于功能层，禁止叠玻璃。- 内容层文件不得出现任何 backdrop-filter（none 除外）；- 弹窗本体（.login-modal / .modal-mask > div）不得再挂
 * backdrop-filter，遮罩 .modal-mask 自己那层全屏模糊已经是唯一的一层。
 */
{
  const contentCss = path.join(SRC, 'design', 'content-layer.css')
  const contentRoot = postcss.parse(fs.readFileSync(contentCss, 'utf8'), { from: contentCss })
  contentRoot.walkDecls('backdrop-filter', (decl) => {
    if (decl.value.trim() !== 'none') {
      fail(`design/content-layer.css:${decl.source.start.line} 内容层出现 backdrop-filter: ${decl.value}`)
    }
  })

  const overlayFiles = [
    path.join(SRC, 'design', 'ui-liquid', '04-popovers-stage.css'),
    path.join(SRC, 'design', 'ui-liquid', '05-overlays.css'),
  ]
  for (const overlayCss of overlayFiles) {
    const overlayRoot = postcss.parse(fs.readFileSync(overlayCss, 'utf8'), { from: overlayCss })
    overlayRoot.walkRules((rule) => {
      if (!/\.login-modal|\.modal-mask\s*>/.test(rule.selector)) return
      rule.walkDecls('backdrop-filter', (decl) => {
        if (decl.value.trim() !== 'none') {
          fail(
            `${path.relative(SRC, overlayCss)}:${decl.source.start.line} 弹窗本体叠了第二层玻璃: ${decl.value}`,
          )
        }
      })
    })
  }
}
if (!failed) ok('内容层与弹窗本体没有叠玻璃')

/* 5. main.jsx 的 CSS import 顺序必须与层契约一致。 */
const mainRaw = fs.readFileSync(MAIN_FILE, 'utf8')
const cssImports = [...mainRaw.matchAll(/import\s+['"](.+?\.css)['"]/g)].map((m) => m[1].replace(/^\.\//, ''))
const expectedImports = [
  'design/layers.css',
  'styles.css',
  'styles-2.css',
  'styles-3.css',
  'ui-v2.css',
  'ui-v2-2.css',
  'ui-v2-3.css',
  'ui-v2-4.css',
  'ui-liquid.css',
  'ui-liquid-2.css',
  'ui-liquid-3.css',
  'design/ui-liquid/02-content.css',
  'design/ui-liquid/03-playerbar.css',
  'design/ui-liquid/03-playerbar-2.css',
  'design/ui-liquid/03-playerbar-3.css',
  'design/ui-liquid/04-popovers-stage.css',
  'design/ui-liquid/04-popovers-stage-2.css',
  'design/ui-liquid/05-overlays.css',
  'design/ui-liquid/05-overlays-2.css',
  'design/ui-liquid/06-controls.css',
  'design/tokens.css',
  'design/content-layer.css',
  'design/functional-layer.css',
  'design/a11y.css',
  'design/overrides.css',
]
if (cssImports.join('|') !== expectedImports.join('|')) {
  fail(`main.jsx CSS import 顺序错误：${cssImports.join(' → ')}`)
} else {
  ok('main.jsx CSS import 顺序与层契约一致')
}
for (const imp of cssImports) {
  if (!fs.existsSync(path.join(SRC, imp))) fail(`main.jsx 引用了不存在的 CSS：${imp}`)
}

if (failed) {
  console.error(`\nCSS 架构契约失败 ${failed} 项`)
  process.exit(1)
}
console.log('\nCSS 架构契约通过')
