/* 根目录不允许再出现与 src 同名的旧 CSS/JS 副本。这些文件不会被 index.html/src/main.jsx 引用，留着只会造成“改了没生效”。 */
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const forbidden = [
  'main.jsx',
  'styles.css',
  'ui-v2.css',
  'ui-liquid.css',
  'tokens.css',
  'content-layer.css',
  'functional-layer.css',
  'a11y.css',
]
const found = forbidden.filter((name) => fs.existsSync(path.join(root, name)))
if (found.length) {
  console.error('根目录存在未引用的旧副本：' + found.join(', '))
  console.error('请改用 src/ 下的实际文件。')
  process.exit(1)
}
console.log('OK 根目录无未引用的旧 CSS/JS 副本')
