import { useEffect, useState } from 'react'

/* 搜索框自己持有输入值，敲字只重渲染这一小块；提交时才把关键词写回 App 并触发全源搜索。 */
export default function HeaderSearch({ value, setKeyword, onSearch, onClear, searching, inputRef, active }) {
  const [text, setText] = useState(value)
  useEffect(() => {
    setText(value)
  }, [value])
  const commit = (kw) => {
    setKeyword(kw)
    return kw
  }
  const submit = (e) => {
    e.preventDefault()
    // 中文输入法选词时按 Enter 只确认候选，不能顺手发起搜索。
    if (e.nativeEvent?.isComposing || e.nativeEvent?.keyCode === 229) return
    // 只在按钮上 disabled 不够：表单 Enter / 程序化 submit 仍会重复发起搜索。
    if (searching) return
    const kw = text.trim()
    if (!kw) return
    commit(kw)
    onSearch(e, kw)
  }
  return (
    <form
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
        placeholder="搜索歌曲、歌手"
        aria-label="全局搜索"
      />
      {text && (
        <button
          type="button"
          className="gs-clear"
          onClick={() => {
            setText('')
            commit('')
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
  )
}
