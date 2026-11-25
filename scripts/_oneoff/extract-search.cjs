/* 拆分第 10 步：搜索（单源搜索 / 全源并发合并 / 历史）搬到 hooks/useSearch.js。
   镜像搬迁：逻辑一字不改，依赖参数注入。selectNav 留在 App（属导航）。 */
const fs = require('fs')
const p = 'src/App.jsx'
let src = fs.readFileSync(p, 'utf8')

const s = src.indexOf('  // ---------- 搜索 ----------')
if (s < 0) throw new Error('搜索起点缺失')
const e = src.indexOf('  const selectNav = (key) => {', s)
if (e < 0) throw new Error('搜索终点缺失')
const body = src.slice(s, e).replace(/\n+$/, '\n')
src = src.slice(0, s) + src.slice(e)

const hook = `/* 搜索：单源搜索、全源并发合并（谁先回谁先上屏）、关键词历史。
   拆分第 10 步，从 App.jsx 镜像搬迁——逻辑一字未改。

   保留的关键行为：
   - F-03 searchToken 让过期结果无法覆盖最新结果（包括同步 throw 被 async 包装吃掉）；
   - H-04 全源搜索不分平台等最慢一路，按平台桶轮转交错合并，第一批到就撤"搜索中"；
   - H-03 某音源 0 条时给出"已显示其他音源"的温和提示。 */
import { useCallback } from 'react'
import { ElectronAPI } from '../lib/trackUtils.js'

export default function useSearch({
  source, lxPlatform, keyword, searchTokenRef,
  setSearching, setSearchErr, setSearchResults, setSearchNotice,
  setNav, setView, setAllFilter, setKeyword, setSearchHistory,
}) {
${body}
  return { doSearch, pushSearchHistory, clearSearchHistory, handleGlobalSearch, runSearchFromHistory }
}
`
fs.writeFileSync('src/hooks/useSearch.js', hook, 'utf8')

const at = src.indexOf('  const selectNav = (key) => {')
const call = `  // ---------- 搜索（hooks/useSearch.js） ----------
  const { doSearch, pushSearchHistory, clearSearchHistory, handleGlobalSearch, runSearchFromHistory } = useSearch({
    source, lxPlatform, keyword, searchTokenRef,
    setSearching, setSearchErr, setSearchResults, setSearchNotice,
    setNav, setView, setAllFilter, setKeyword, setSearchHistory,
  })

`
src = src.slice(0, at) + call + src.slice(at)
src = src.replace(
  "import useEqualizer from './hooks/useEqualizer.js'",
  "import useEqualizer from './hooks/useEqualizer.js'\nimport useSearch from './hooks/useSearch.js'",
)
fs.writeFileSync(p, src, 'utf8')
console.log('App.jsx lines =', src.split('\n').length, '| hook lines =', hook.split('\n').length)
