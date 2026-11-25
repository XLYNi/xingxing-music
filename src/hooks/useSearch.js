/* 搜索：单源搜索、全源并发合并（谁先回谁先上屏）、关键词历史。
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
  // ---------- 搜索 ----------
  const doSearch = async (kw, src = source, platformOverride) => {
    const api = ElectronAPI()
    if (!api) return
    const token = ++searchTokenRef.current   // F-03：过期结果不得覆盖新搜索
    setSearching(true)
    setSearchErr('')
    try {
      let res
      // P0-05：落雪平台筛选接回搜索链路，platformOverride 优先于 state（避免 setState 异步导致用旧平台）
      if (src === 'lx') res = await api.lxSearch(kw, platformOverride ?? lxPlatform, 20)
      else if (src === 'qishui') res = await api.qishuiSearch(kw, 20)
      else res = await api.qqSearch(kw, 1, 20)
      if (token !== searchTokenRef.current) return
      if (res?.ok) {
        setSearchResults(res.list)
        if (!res.list.length) setSearchErr('没有找到相关歌曲')
      } else {
        setSearchErr(res?.msg || '搜索失败')
        setSearchResults([])
      }
    } catch (err) {
      if (token !== searchTokenRef.current) return
      setSearchErr('搜索失败：' + (err.message || err))
      setSearchResults([])
    } finally {
      if (token === searchTokenRef.current) setSearching(false)
    }
  }

  // P2-12：搜索历史（localStorage，最多 12 条，最新在前，去重）
  const pushSearchHistory = useCallback((kw) => {
    setSearchHistory((prev) => {
      const next = [kw, ...prev.filter((x) => x !== kw)].slice(0, 12)
      try { localStorage.setItem('xx-search-history', JSON.stringify(next)) } catch (_) {}
      return next
    })
  }, [setSearchHistory])
  const clearSearchHistory = () => {
    setSearchHistory([])
    try { localStorage.removeItem('xx-search-history') } catch (_) {}
  }
  const handleGlobalSearch = async (e, kwOverride) => {
    e?.preventDefault()
    const kw = (kwOverride ?? keyword).trim()
    if (!kw) return
    pushSearchHistory(kw)
    const api = ElectronAPI()
    setNav('all')        // 顶部搜索 = 全源结果页
    setView('browse')
    setAllFilter('')     // 新搜索重置来源筛选
    const token = ++searchTokenRef.current   // F-03：过期结果不得覆盖新搜索
    setSearching(true)
    setSearchErr('')
    setSearchNotice('')
    if (!api) { // P1-05：无 Electron 环境（浏览器预览）时优雅降级，不再对 undefined 取 .catch
      setSearchResults([])
      setSearchErr('请在桌面应用中搜索在线音乐')
      setSearching(false)
      return
    }
    let watchdog = null
    try {
      // F-03：safe 必须捕获"同步 throw"——函数体在 Promise.resolve 参数位置执行，
      // 同步抛错会逃逸出 Promise 链、击穿整个搜索。用 async 包装把同步异常转成 rejected Promise。
      const safe = async (p) => {
        try { return await (typeof p === 'function' ? p() : null) } catch (_) { return null }
      }
      // H-04：全源搜索改成"谁先回谁先上屏"。
      // 实测各音源冷启动耗时差极大：落雪·酷我 0.1s、酷狗 0.3s、QQ 0.5s，而落雪·网易 11s、
      // 汽水 10s（服务不可达）、网易云官方 5s 超时。原来 Promise.all 要等最慢的一路，
      // 于是整页白等 10 秒以上。现在每个音源独立一轮，回来就合并上屏，最慢的那路只补后排。
      // 按来源平台分桶：qq / netease(官方) / tx(QQ曲库) / wy / kw / kg / qishui
      // 注意：不去重——同一首歌在每个平台的版本都保留，方便按平台选播放源
      const buckets = { qq: [], netease: [], qishui: [] }
      let pending = 0
      let painted = false
      const failedSources = []
      // 兜底看门狗：任何一路 IPC 卡死，也不能让"搜索中"永久转圈
      watchdog = setTimeout(() => {
        if (token !== searchTokenRef.current) return
        setSearching(false)
        if (!painted) setSearchErr('搜索超时，请稍后重试')
      }, 20000)
      const mergeNow = () => {
        // 每个平台各取前 8 条，再按平台轮转交错合并，保证各平台的结果都出现
        const PER = 8
        const keys = Object.keys(buckets).filter((k) => buckets[k].length)
        const merged = []
        for (let i = 0; i < PER; i++) {
          for (const k of keys) {
            if (buckets[k][i]) merged.push(buckets[k][i])
          }
        }
        return merged
      }
      const flush = () => {
        if (token !== searchTokenRef.current) return
        const merged = mergeNow()
        setSearchResults(merged)
        if (merged.length && !painted) {
          painted = true
          setSearching(false)      // 第一批结果一到就撤掉"搜索中"，不等慢音源
          setSearchErr('')
        }
        return merged
      }
      const runSource = (name, call, put) => {
        pending++
        safe(call).then((res) => {
          pending--
          if (token !== searchTokenRef.current) return
          const list = res?.ok && Array.isArray(res.list) ? res.list : []
          if (list.length) put(list)
          else failedSources.push(name)
          const merged = flush()
          if (pending === 0) {
            clearTimeout(watchdog)
            // 全部回来：收口提示。H-03：某音源 0 条时明说，避免"静默降级"让人以为全网都没有
            if (!painted) {
              setSearching(false)
              setSearchErr('没有找到相关歌曲')
            } else if (failedSources.length) {
              setSearchNotice(`${failedSources.join('、')}暂无结果，已显示其他音源`)
            } else {
              setSearchNotice('')
            }
            if (!merged?.length && !painted) setSearchResults([])
          }
        })
      }
      runSource('QQ 音乐', () => api.qqSearch(kw, 1, 20), (l) => l.forEach((x) => buckets.qq.push({ ...x, __source: 'qq' })))
      runSource('网易云', () => api.neteaseSearch(kw, 20), (l) => l.forEach((x) => buckets.netease.push({ ...x, __source: 'netease' })))
      runSource('汽水', () => api.qishuiSearch(kw, 20), (l) => l.forEach((x) => buckets.qishui.push({ ...x, __source: 'qishui' })))
      // 落雪拆成四个平台各走一路：酷狗/酷我 0.3 秒就回，不能被落雪·网易那一路拖住
      for (const p of ['tx', 'wy', 'kw', 'kg']) {
        runSource(`落雪·${p.toUpperCase()}`, () => api.lxSearch(kw, p, 20), (l) => l.forEach((x) => {
          const k = x.platform || p
          if (!buckets[k]) buckets[k] = []
          buckets[k].push({ ...x, __source: 'lx' })
        }))
      }
      // 不去重：同一首歌各平台版本都保留（如"晴天"的 QQ官方/落雪·TX/网易/落雪·WY 各一份），
      // 靠下方"平台"筛选栏区分，让用户自己挑免费落雪源还是需 VIP 的官方源。
    } catch (err) {
      if (token !== searchTokenRef.current) return
      clearTimeout(watchdog)
      setSearchErr('搜索失败：' + (err.message || err))
      setSearchResults([])
      setSearching(false)
    }
  }

  // 从历史词发起搜索：同步设置输入框，并把关键词显式传给搜索函数（避开 setState 异步）
  const runSearchFromHistory = (kw) => {
    setKeyword(kw)
    handleGlobalSearch(null, kw)
  }


  return { doSearch, pushSearchHistory, clearSearchHistory, handleGlobalSearch, runSearchFromHistory }
}
