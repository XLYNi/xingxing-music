import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { collectSuggest } from '../lib/suggestMerge.js'
import { ElectronAPI } from '../lib/trackUtils.js'

/** @typedef {{ word: string, type: 'song' | 'singer' | 'album' | 'mv' | 'query', sub: string, src: string }} Row */

/** @type {Record<string, string>} */
const TYPE_LABEL = { song: '单曲', singer: '歌手', album: '专辑', mv: 'MV' }
const DEBOUNCE_MS = 160
// 真正的建议条数；末尾还会补一条「搜索当前词」，所以总行数是 MAX_ITEMS + 1。
const MAX_ITEMS = 7

/**
 * @typedef {Object} HeaderSearchProps
 * @property {string} value
 * @property {(keyword: string) => void} setKeyword
 * @property {(event: import('react').FormEvent<HTMLFormElement> | null, keyword: string) => void} onSearch
 * @property {() => void} [onClear]
 * @property {boolean} [searching]
 * @property {import('react').RefObject<HTMLInputElement | null>} [inputRef]
 * @property {boolean} [active]
 */

/*
 * 搜索框自己持有输入值，敲字只重渲染这一小块；提交时才把关键词写回 App 并触发全源搜索。
 *
 * 输入联想向 QQ / 网易 / 汽水 / 落雪四个音源同时要一份，按下发顺序轮转合并（见
 * lib/suggestMerge.js）。停 160ms 才发一轮；谁先回来谁先上屏，慢源后补，
 * 不再等四家齐活。响应带序号，迟到的旧请求直接丢；
 * 请求失败保持静默（下拉只剩「搜索当前词」这一条），不把网络错误推到输入框上。
 */
/** @param {HeaderSearchProps} props */
export default function HeaderSearch({ value, setKeyword, onSearch, onClear, searching, inputRef, active }) {
  const [text, setText] = useState(value)
  const [rows, setRows] = useState(/** @type {Row[]} */ ([]))
  const [open, setOpen] = useState(false)
  const [cursor, setCursor] = useState(-1)
  const [anchor, setAnchor] = useState(
    /** @type {{ left: number, top: number, width: number } | null} */ (null),
  )
  const formRef = useRef(/** @type {HTMLFormElement | null} */ (null))
  const listRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  const seqRef = useRef(0)
  // 最近一次由「选中建议」写回的词：写回会改 text，不能让它再触发一轮联想，否则下拉会自己又弹一遍
  const pickedRef = useRef('')

  useEffect(() => {
    setText(value)
  }, [value])

  // 输入 → 去抖取联想。空输入、失败、卸载都不留下残余下拉。
  useEffect(() => {
    const kw = text.trim()
    if (pickedRef.current) {
      const picked = pickedRef.current
      pickedRef.current = ''
      // 选中后写回同一个词：这次变化来自选择本身，不再请求
      if (kw === picked) return
    }
    if (!kw) {
      seqRef.current += 1
      setRows([])
      setOpen(false)
      return
    }
    const seq = ++seqRef.current
    /** @type {(list: import('../lib/suggestMerge').SrcSuggest[], partial: boolean) => void} */
    const show = (list, partial) => {
      // 末尾永远留一条「搜索当前词」：既是最稳的出口，也让方向键选到底时仍然有落点。
      /** @type {Row[]} */
      const next = list.map((item) => ({
        word: item.word,
        type: item.type,
        sub: item.sub,
        src: item.src,
      }))
      next.push({ word: kw, type: 'query', sub: '', src: '' })
      setRows(next)
      // 增量补源时别推翻用户已经按方向键选中的行，只在越界时收回到末行
      if (partial) setCursor((c) => (c >= next.length ? next.length - 1 : c))
      else setCursor(-1)
      setOpen(true)
    }
    const timer = setTimeout(() => {
      collectSuggest(ElectronAPI(), kw, {
        max: MAX_ITEMS,
        // 谁先回来谁先上屏：不再等四家全部到齐（慢源最多拖 1 秒）
        onUpdate: (list) => {
          if (seq !== seqRef.current) return
          show(list, true)
        },
      })
        .then((list) => {
          if (seq !== seqRef.current) return
          show(list, false)
        })
        .catch(() => {
          if (seq !== seqRef.current) return
          show([], false)
        })
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [text])

  // 打开期间锚点跟随输入框。窗口尺寸变化、输入框自身尺寸变化、窗口失焦都要正确处理：
  // 只监听 resize 会让「侧栏收起 / 字号缩放 / 导航态切换」后的下拉错位。
  useEffect(() => {
    if (!open) return
    const el = inputRef?.current || formRef.current?.querySelector('input')
    if (!el) return
    const calc = () => {
      const r = el.getBoundingClientRect()
      setAnchor({ left: r.left, top: r.bottom, width: r.width })
    }
    calc()
    const hide = () => {
      seqRef.current += 1
      setOpen(false)
    }
    const observer = new ResizeObserver(calc)
    observer.observe(el)
    if (formRef.current) observer.observe(formRef.current)
    window.addEventListener('resize', calc)
    window.addEventListener('blur', hide)
    // 位置也可能在没有尺寸变化的情况下被推走（导航态切换给搜索框加了外边距），
    // 轮询重算比监听所有可能的祖先布局变化便宜得多，而且只在展开期间跑。
    const tick = setInterval(calc, 200)
    return () => {
      clearInterval(tick)
      observer.disconnect()
      window.removeEventListener('resize', calc)
      window.removeEventListener('blur', hide)
    }
  }, [open, inputRef])

  // 点外部收起：列表挂到 body，不能靠表单 blur 判断。
  useEffect(() => {
    if (!open) return
    /** @param {PointerEvent} e */
    const onDown = (e) => {
      const t = /** @type {Node | null} */ (e.target)
      if (!t) return
      if (formRef.current?.contains(t) || listRef.current?.contains(t)) return
      // 点外面关掉后，在途联想回来也不许再把下拉顶开
      seqRef.current += 1
      setOpen(false)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  /** @param {string} kw */
  const commit = (kw) => {
    setKeyword(kw)
    return kw
  }

  /** @param {Row} row */
  const pick = (row) => {
    // 选中即作废在途联想：不回填，否则迟到的响应会把刚收起的下拉重新弹出来。
    seqRef.current += 1
    pickedRef.current = row.word
    setText(row.word)
    commit(row.word)
    setOpen(false)
    setRows([])
    // 搜索进行中也要能换词再搜：旧逻辑用 searching 拦住这一句，导致点建议只改词不出结果。
    onSearch(null, row.word)
  }

  /** @param {import('react').FormEvent<HTMLFormElement>} e */
  const submit = (e) => {
    e.preventDefault()
    // 中文输入法选词时按 Enter 只确认候选，不能顺手发起搜索。
    const native = /** @type {KeyboardEvent} */ (e.nativeEvent)
    if (native?.isComposing || native?.keyCode === 229) return
    // 只在按钮上 disabled 不够：表单 Enter / 程序化 submit 仍会重复发起搜索。
    if (searching) return
    const kw = text.trim()
    if (!kw) return
    commit(kw)
    // 和点选一样要作废在途联想：否则回车后晚到的响应会把刚收起的下拉又弹出来
    seqRef.current += 1
    setRows([])
    setOpen(false)
    onSearch(e, kw)
  }

  /** @param {import('react').KeyboardEvent<HTMLInputElement>} e */
  const onKeyDown = (e) => {
    const native = /** @type {KeyboardEvent} */ (e.nativeEvent)
    if (native?.isComposing || native?.keyCode === 229) return
    if (e.key === 'Escape') {
      // 关掉就彻底作废这一轮：在途请求回来时不能再弹
      seqRef.current += 1
      setRows([])
      setOpen(false)
      return
    }
    if (!open || !rows.length) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setCursor((i) => (i + 1) % rows.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setCursor((i) => (i <= 0 ? rows.length - 1 : i - 1))
    } else if (e.key === 'Tab') {
      seqRef.current += 1
      setRows([])
      setOpen(false)
    } else if (e.key === 'Enter' && cursor >= 0) {
      // 有选中项时 Enter 取这一条，不再落到表单提交
      e.preventDefault()
      pick(rows[cursor])
    }
  }

  const width = anchor ? Math.max(anchor.width, 292) : 292
  const left = anchor ? Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8)) : 0
  const expanded = open && rows.length > 0

  return (
    <>
      <form
        ref={formRef}
        className={`global-search nav-search ${active ? 'search-active' : ''}`}
        onSubmit={submit}
        role="search"
        aria-busy={searching ? 'true' : undefined}
      >
        <svg className="gs-icon" viewBox="0 0 20 20" aria-hidden="true">
          <circle cx="8.5" cy="8.5" r="5.5" />
          <line x1="12.6" y1="12.6" x2="17" y2="17" />
        </svg>
        <input
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="搜索歌曲、歌手"
          aria-label="全局搜索"
          // combobox 才能声明展开态与活动项；textbox 不接受 aria-expanded
          role="combobox"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-expanded={expanded}
          aria-controls={expanded ? 'gs-suggest-listbox' : undefined}
          aria-activedescendant={expanded && cursor >= 0 ? `gs-suggest-opt-${cursor}` : undefined}
        />
        {text && (
          <button
            type="button"
            className="gs-clear"
            onClick={() => {
              pickedRef.current = ''
              setText('')
              commit('')
              setOpen(false)
              setRows([])
              onClear?.()
              inputRef?.current?.focus()
            }}
            title="清空"
            aria-label="清空"
          >
            <svg viewBox="0 0 12 12">
              <line x1="2.5" y1="2.5" x2="9.5" y2="9.5" />
              <line x1="9.5" y1="2.5" x2="2.5" y2="9.5" />
            </svg>
          </button>
        )}
        <button type="submit" className="gs-submit" disabled={searching} title="搜索" aria-label="搜索">
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <circle cx="8.5" cy="8.5" r="5.5" />
            <line x1="12.6" y1="12.6" x2="17" y2="17" />
          </svg>
        </button>
      </form>
      {expanded &&
        anchor &&
        createPortal(
          <div
            ref={listRef}
            id="gs-suggest-listbox"
            className="gs-suggest"
            role="listbox"
            aria-label="搜索建议"
            style={{ left, top: anchor.top + 6, width }}
          >
            {rows.map((row, i) => (
              <button
                type="button"
                id={`gs-suggest-opt-${i}`}
                key={`${row.src}:${row.type}:${row.word}`}
                role="option"
                aria-selected={i === cursor}
                className={`gs-suggest-item${i === cursor ? ' is-active' : ''}${
                  row.type === 'query' ? ' is-query' : ''
                }`}
                // 保持输入框焦点，否则点列表会先触发 blur 再收不到 click
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(row)}
              >
                {row.type === 'query' ? (
                  <span className="gs-suggest-word">搜索“{row.word}”</span>
                ) : (
                  <>
                    <span className="gs-suggest-word">{row.word}</span>
                    {row.sub && <span className="gs-suggest-sub">{row.sub}</span>}
                    <span className="gs-suggest-src">{row.src}</span>
                    <span className="gs-suggest-type">{TYPE_LABEL[row.type]}</span>
                  </>
                )}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  )
}
