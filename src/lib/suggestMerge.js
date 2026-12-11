/*
 * 搜索联想的合并层：一次输入向四个音源各要一份，合并成一份下拉。
 *
 * 单源联想的问题不是"不够准"，而是"只有那一个源有"。用户搜的是歌名，心里没有平台；
 * 只在 QQ 的 smartbox 里查，就等于告诉用户"这首歌不存在"——它只是不在 QQ。
 *
 * 合并规则有三条：
 *   1. 轮转取词，不是先到先得。按下发顺序依次取第一轮、第二轮……每个平台都能占到位置，
 *      否则 QQ 一家出满 8 条就把其余三家全挤没了，"全部平台"名存实亡。
 *   2. 同一个词只留一条（词 + 类型去重）。四个源对同一首热歌的联想高度重叠，
 *      不去重会看到四行一模一样的字。
 *   3. 每个源都有独立超时。联想的价值在于快，一个源卡住不能拖住整个下拉；
 *      超时就当这个源这次没有结果，其余照常合并。
 *
 * 失败一律静默：联想是辅助信息，不该把网络错误顶到输入框上（与单源时代的处理一致）。
 */

/** @typedef {import('../types/electronApi').SuggestItem} SuggestItem */
/** @typedef {import('../types/electronApi').SuggestResult} SuggestResult */
/** @typedef {{ id: string, label: string, timeout: number, call: (api: import('../types/electronApi').ElectronFlatApi, keyword: string) => Promise<SuggestResult> | undefined }} SuggestProvider */
/** @typedef {{ word: string, type: SuggestItem['type'], sub: string, src: string }} SrcSuggest */

/*
 * 下发顺序即展示优先级的第一顺位。落雪排在汽水后面：它查的是酷我/酷狗，
 * 曲库最全但冷启动最慢，放在最后不会拉长首屏等待。
 */
/** @type {SuggestProvider[]} */
const PROVIDERS = [
  { id: 'qq', label: 'QQ', timeout: 700, call: (api, kw) => api.qqSuggest?.(kw) },
  { id: 'netease', label: '网易', timeout: 700, call: (api, kw) => api.neteaseSuggest?.(kw) },
  { id: 'qishui', label: '汽水', timeout: 1000, call: (api, kw) => api.qishuiSuggest?.(kw) },
  { id: 'lx', label: '落雪', timeout: 1000, call: (api, kw) => api.lxSuggest?.(kw) },
]

/**
 * @param {Promise<SuggestResult>} task
 * @param {number} ms
 * @returns {Promise<SuggestResult>}
 */
function withTimeout(task, ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, list: [], msg: 'timeout' }), ms)
    task
      .then((res) => resolve(res))
      .catch(() => resolve({ ok: false, list: [], msg: 'failed' }))
      .finally(() => clearTimeout(timer))
  })
}

/**
 * 轮转合并：第一轮每个源各取一条，第二轮再各取一条，直到够数或取完。
 * @param {Array<{ label: string, list: SuggestItem[] }>} groups
 * @param {number} max
 * @returns {SrcSuggest[]}
 */
export function mergeSuggest(groups, max) {
  /** @type {SrcSuggest[]} */
  const out = []
  const seen = new Set()
  const queues = groups.map((group) => ({ ...group, at: 0 }))
  let progressed = true
  while (out.length < max && progressed) {
    progressed = false
    for (const queue of queues) {
      if (out.length >= max) break
      while (queue.at < queue.list.length) {
        const item = queue.list[queue.at]
        queue.at += 1
        const word = String(item?.word || '').trim()
        const key = `${item?.type || ''}:${word.toLowerCase()}`
        if (!word || seen.has(key)) continue
        seen.add(key)
        out.push({ word, type: item.type, sub: String(item.sub || ''), src: queue.label })
        progressed = true
        break
      }
    }
  }
  return out
}

/**
 * 向全部音源要联想并合并。
 *
 * 不再等四家全部回来才出下拉：谁先回来谁先上屏（onUpdate 增量回调），慢的源后补。
 * 全部齐了仍返回最终列表，调用方可以只认最后一次结果。
 * @param {import('../types/electronApi').ElectronFlatApi | null | undefined} api
 * @param {string} keyword
 * @param {{ max?: number, onUpdate?: (list: SrcSuggest[]) => void }} [options]
 * @returns {Promise<SrcSuggest[]>}
 */
export async function collectSuggest(api, keyword, options = {}) {
  const kw = String(keyword || '').trim()
  if (!kw || !api) return []
  const max = options.max || 8
  const onUpdate = options.onUpdate
  // 每个源一个槽位，按 PROVIDERS 顺序占位：后到的源补进来时顺序仍然稳定，
  // 不会出现"谁先回谁排前面"导致下拉每 100ms 重排一次。
  /** @type {Array<{ label: string, list: SuggestItem[] } | null>} */
  const slots = PROVIDERS.map(() => null)
  const publish = () => {
    if (!onUpdate) return
    /** @type {Array<{ label: string, list: SuggestItem[] }>} */
    const ready = []
    for (const slot of slots) if (slot) ready.push(slot)
    onUpdate(mergeSuggest(ready, max))
  }
  const tasks = PROVIDERS.map((provider, i) => {
    let task
    try {
      task = provider.call(api, kw)
    } catch {
      task = undefined
    }
    // 通道不存在（旧版本主进程/未注入）就当这个源没有联想，不要让整个下拉挂掉。
    if (!task) return Promise.resolve(null)
    return withTimeout(task, provider.timeout).then((res) => {
      if (res?.ok && Array.isArray(res.list) && res.list.length) {
        slots[i] = { label: provider.label, list: res.list }
        publish()
      }
      return res
    })
  })
  const results = await Promise.all(tasks)
  /** @type {Array<{ label: string, list: SuggestItem[] }>} */
  const groups = []
  results.forEach((res, i) => {
    if (!res?.ok || !Array.isArray(res.list)) return
    groups.push({ label: PROVIDERS[i].label, list: res.list })
  })
  return mergeSuggest(groups, max)
}

export { PROVIDERS }
