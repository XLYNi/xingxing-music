import React from 'react'
import { errorText } from '../lib/errorText.js'

/*
 * 全局兜底：渲染异常时给出可重载的界面，避免整页白屏。
 * compact 用于内容页级边界：只替换当前页，导航与播放条继续可用。
 */
/**
 * @typedef {Object} ErrorBoundaryProps
 * @property {React.ReactNode} [children]
 * @property {boolean} [compact]
 */
/** @extends {React.Component<ErrorBoundaryProps, { error: Error | null }>} */
export default class ErrorBoundary extends React.Component {
  /** @param {ErrorBoundaryProps} props */
  constructor(props) {
    super(props)
    this.state = /** @type {{ error: Error | null }} */ ({ error: null })
  }

  /** @param {Error} error */
  static getDerivedStateFromError(error) {
    return { error }
  }

  /** @param {Error} error @param {React.ErrorInfo} info */
  componentDidCatch(error, info) {
    console.error('[ErrorBoundary]', error, info?.componentStack)
  }

  render() {
    const err = this.state.error
    if (!err) return this.props.children
    if (this.props.compact) {
      return (
        <div className="crash-screen crash-inline" role="alert">
          <div className="crash-box">
            <h2 className="crash-title">这一页没能渲染</h2>
            <p className="crash-msg">{errorText(err)}</p>
            <div className="crash-actions">
              <button type="button" onClick={() => this.setState({ error: null })} className="crash-btn">
                重试这一页
              </button>
            </div>
            <p className="crash-hint">侧栏和播放控制仍可用，可以切到别的页面。</p>
          </div>
        </div>
      )
    }
    return (
      <div className="crash-screen">
        <div className="crash-box">
          <h2 className="crash-title">界面出了点问题</h2>
          <p className="crash-msg">{errorText(err)}</p>
          <div className="crash-actions">
            <button type="button" onClick={() => window.location.reload()} className="crash-btn">
              重新载入
            </button>
            <button type="button" onClick={() => this.setState({ error: null })} className="crash-btn ghost">
              只重试这次渲染
            </button>
          </div>
          <p className="crash-hint">如果反复出现，把上面这行错误发我。</p>
        </div>
      </div>
    )
  }
}
