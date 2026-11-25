import React from 'react'

/* 全局兜底：任何一次渲染抛异常都不再整页白屏，给一条能重载的出路。
   之前出现过一次 CSS 语法错误导致白屏、只能靠开发者手动刷新 —— 这里补掉。 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('[ErrorBoundary]', error, info?.componentStack)
  }

  render() {
    const err = this.state.error
    if (!err) return this.props.children
    return (
      <div className="crash-screen">
        <div className="crash-box">
          <h2 className="crash-title">界面出了点问题</h2>
          <p className="crash-msg">{String(err?.message || err)}</p>
          <div className="crash-actions">
            <button onClick={() => window.location.reload()} className="crash-btn">重新载入</button>
            <button onClick={() => this.setState({ error: null })} className="crash-btn ghost">只重试这次渲染</button>
          </div>
          <p className="crash-hint">如果反复出现，把上面这行错误发我。</p>
        </div>
      </div>
    )
  }
}
