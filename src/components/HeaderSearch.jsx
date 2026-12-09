import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ElectronAPI } from '../lib/trackUtils.js'

/** @typedef {import('../types/electronApi').SuggestItem} SuggestItem */

const TYPE_LABEL = { song: '单曲', singer: '歌手', album: '专辑', mv: 'MV' }
const DEBOUNCE_MS = 220
const MAX_ITEMS = 8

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
 * 输入联想走 QQ 的 smartbox：停 220ms 才发一次请求，响应带序号，迟到的旧请求直接丢；
 * 请求失败保持静默（下拉不出现），不把网络错误推到输入框上。
 */
/** @param {HeaderSearchProps} props */
export default function HeaderSearch({ value, setKeyword, onSearch, onClear, searching, inputRef, active }) {
  const [text, setText] = useState(value)
  const [sugs, setSugs] = useState(/** @type {SuggestItem[]} */ ([]))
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
      setSugs([])
      setOpen(false)
      return
    }
    const seq = ++seqRef.current
    const timer = setTimeout(() => {
      const api = ElectronAPI()
      if (!api || typeof api.qqSuggest !== 'function') return
      Promise.resolve(api.qqSuggest(kw))
        .then((res) => {
          if (seq !== seqRef.current) return
          const list = res?.ok && Array.isArray(res.list) ? res.list.slice(0, MAX_ITEMS) : []
          setSugs(list)
          setCursor(-1)
          setOpen(list.length > 0)
        })
        .catch(() => {
          if (seq !== seqRef.current) return
          setSugs([])
          setOpen(false)
        })
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [text])

  // 打开期间锚点跟随输入框；窗口尺寸变化、窗口失焦都收起。
  useEffect(() => {
    if (!open) return
    const el = inputRef?.current || formRef.current?.querySelector('input')
    if (!el) return
    const calc = () => {
      const r = el.getBoundingClientRect()
      setAnchor({ left: r.left, top: r.bottom, width: r.width })
    }
    calc()
    const hide = () => setOpen(false)
    window.addEventListener('resize', calc)
    window.addEventListener('blur', hide)
    return () => {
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

  /** @param {SuggestItem} item */
  const pick = (item) => {
    pickedRef.current = item.word
    setText(item.word)
    commit(item.word)
    setOpen(false)
    setSugs([])
    if (!searching) onSearch(null, item.word)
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
    setOpen(false)
    onSearch(e, kw)
  }

  /** @param {import('react').KeyboardEvent<HTMLInputElement>} e */
  const onKeyDown = (e) => {
    const native = /** @type {KeyboardEvent} */ (e.nativeEvent)
    if (native?.isComposing || native?.keyCode === 229) return
    if (e.key === 'Escape') {
      setOpen(false)
      return
    }
    if (!open || !sugs.length) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setCursor((i) => (i + 1) % sugs.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setCursor((i) => (i <= 0 ? sugs.length - 1 : i - 1))
    } else if (e.key === 'Tab') {
      setOpen(false)
    } else if (e.key === 'Enter' && cursor >= 0) {
      // 有选中项时 Enter 取这一条，不再落到表单提交
      e.preventDefault()
      pick(sugs[cursor])
    }
  }

  const width = anchor ? Math.max(anchor.width, 292) : 292
  const left = anchor ? Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8)) : 0
  const expanded = open && sugs.length > 0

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
              setSugs([])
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
            {sugs.map((item, i) => (
              <button
                type="button"
                id={`gs-suggest-opt-${i}`}
                key={`${item.type}:${item.word}`}
                role="option"
                aria-selected={i === cursor}
                className={`gs-suggest-item${i === cursor ? ' is-active' : ''}`}
                // 保持输入框焦点，否则点列表会先触发 blur 再收不到 click
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setCursor(i)}
                onClick={() => pick(item)}
              >
                <span className="gs-suggest-word">{item.word}</span>
                {item.sub && <span className="gs-suggest-sub">{item.sub}</span>}
                <span className="gs-suggest-type">{TYPE_LABEL[item.type]}</span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  )
}
