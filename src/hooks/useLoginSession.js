import { useCallback, useEffect, useRef, useState } from 'react'
import { ElectronAPI, PLATFORM } from '../lib/trackUtils.js'
import useModalFocus from './useModalFocus.js'
import { errorText } from '../lib/errorText.js'

/** @typedef {{ loggedIn: boolean, ready: boolean, label: string, unknown?: boolean }} LoginStatus */
/** @typedef {Record<'qq' | 'netease' | 'qishui', LoginStatus>} LoginStatuses */

/* 登录会话：登录态查询、扫码轮询、过期与网络失败处理、关窗定时器。
   这里只负责会话本身；登录后如何刷新歌单由各页面消费 statuses。 */
export default function useLoginSession() {
  const loginRef = useRef(/** @type {HTMLDivElement | null} */ (null))
  const pollRef = useRef(/** @type {ReturnType<typeof setTimeout> | null} */ (null))
  const loginCloseTimerRef = useRef(/** @type {ReturnType<typeof setTimeout> | null} */ (null)) // 登录成功关窗定时器句柄
  const loginEpochRef = useRef(0) // 登录轮询代际：换平台/关弹层后旧 tick 立即作废
  const statusEpochRef = useRef(0) // 登录态刷新代际：旧请求晚到不能覆盖刚登出/刚登录的新状态
  const statusRetryTimerRef = useRef(/** @type {ReturnType<typeof setTimeout> | 0} */ (0))
  const statusRetryCountRef = useRef(0)
  const refreshLoginStatusRef = useRef(/** @type {((resetRetry?: boolean) => void) | null} */ (null))

  // ready=false 表示「登录态还没问过」——和「问过了，确认没登录」是两件事：前者卡片应该走骨架，不能先画成「扫码登录后可查看」再翻成 374 首。
  const [statuses, setStatuses] = useState(
    /** @type {LoginStatuses} */ ({
      qq: { loggedIn: false, ready: false, label: '' },
      netease: { loggedIn: false, ready: false, label: '' },
      qishui: { loggedIn: false, ready: false, label: '' },
    }),
  )
  const [loginPlatform, setLoginPlatform] = useState('qq')
  const [showLogin, setShowLogin] = useState(false)
  const [qrimg, setQrimg] = useState('')
  const [qrStatus, setQrStatus] = useState('')
  const [qrMsg, setQrMsg] = useState('')

  useModalFocus(showLogin, loginRef)

  const refreshLoginStatus = useCallback((resetRetry = false) => {
    const api = ElectronAPI()
    if (!api) return
    if (resetRetry) {
      statusRetryCountRef.current = 0
      if (statusRetryTimerRef.current) {
        clearTimeout(statusRetryTimerRef.current)
        statusRetryTimerRef.current = 0
      }
    }
    const epoch = ++statusEpochRef.current
    // 调用层异常/接口缺失也按“未知”处理，不能伪装成“未登录”。
    /** @type {(fn: (() => import('../types/electronApi').LoginStatusResult | Promise<import('../types/electronApi').LoginStatusResult>) | null | undefined) => Promise<import('../types/electronApi').LoginStatusResult>} */
    const call = (fn) =>
      typeof fn === 'function'
        ? Promise.resolve(fn()).catch(() => ({ __statusUnknown: true }))
        : Promise.resolve({ __statusUnknown: true })
    Promise.all([call(api.loginStatus), call(api.neteaseStatus), call(api.qishuiStatus)])
      .then(([qq, ne, qs]) => {
        if (epoch !== statusEpochRef.current) return
        // QQ 采用 validated（Cookie 过期会被判为 false），避免界面显示"已登录"但收藏实为失效
        const qqOk = !!qq?.loggedIn && qq?.validated !== false
        const qqUnknown = !qqOk && ((!!qq?.offline && !!qq?.present) || qq?.__statusUnknown === true)
        const neUnknown =
          !ne?.loggedIn &&
          ((!!ne?.offline && !!ne?.cached) || ne?.__statusUnknown === true || (ne?.ok === false && !!ne?.msg))
        setStatuses({
          qq: {
            loggedIn: qqOk,
            ready: true,
            unknown: qqUnknown,
            label: qqOk ? (qq.uin ? `QQ ${qq.uin}` : '') : qqUnknown ? '登录态未知' : '',
          },
          netease: {
            loggedIn: !!ne?.loggedIn,
            ready: true,
            unknown: neUnknown,
            label: ne?.loggedIn ? ne.nickname || '' : neUnknown ? '登录态未知' : '',
          },
          qishui: { loggedIn: !!qs?.loggedIn, ready: true, label: qs?.loggedIn ? qs.nickname || '' : '' },
        })
        // 启动时网络栈可能尚未就绪，单次失败不能把卡片永久钉在“网络不可用”。
        // 先补 3 次（1.2s / 2.4s / 4.8s）；仍未恢复则每 60 秒轻量重试一次。
        if (qqUnknown || neUnknown) {
          const attempt = statusRetryCountRef.current
          if (attempt < 3) {
            statusRetryCountRef.current = attempt + 1
            if (statusRetryTimerRef.current) clearTimeout(statusRetryTimerRef.current)
            statusRetryTimerRef.current = setTimeout(
              () => {
                statusRetryTimerRef.current = 0
                refreshLoginStatusRef.current?.(false)
              },
              1200 * 2 ** attempt,
            )
          } else {
            if (statusRetryTimerRef.current) clearTimeout(statusRetryTimerRef.current)
            statusRetryTimerRef.current = setTimeout(() => {
              statusRetryTimerRef.current = 0
              refreshLoginStatusRef.current?.(false)
            }, 60 * 1000)
          }
        } else {
          statusRetryCountRef.current = 0
          if (statusRetryTimerRef.current) {
            clearTimeout(statusRetryTimerRef.current)
            statusRetryTimerRef.current = 0
          }
        }
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    refreshLoginStatusRef.current = refreshLoginStatus
    const retryIfUnknown = () => {
      if (statusRetryCountRef.current > 0) refreshLoginStatus(true)
    }
    const onOnline = () => refreshLoginStatus(true)
    const onFocus = () => {
      if (document.visibilityState !== 'hidden') retryIfUnknown()
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('focus', onFocus)
    refreshLoginStatus()
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('focus', onFocus)
      if (statusRetryTimerRef.current) {
        clearTimeout(statusRetryTimerRef.current)
        statusRetryTimerRef.current = 0
      }
    }
  }, [refreshLoginStatus])
  useEffect(
    () => () => {
      if (pollRef.current) clearTimeout(pollRef.current)
      if (loginCloseTimerRef.current) clearTimeout(loginCloseTimerRef.current)
    },
    [],
  )

  /** @param {string} [platform] @param {string} [type] */
  const startLogin = async (platform = 'qq', type = 'qq') => {
    const api = ElectronAPI()
    const platformMap = /** @type {Record<string, typeof PLATFORM.qq>} */ (PLATFORM)
    const p = platformMap[platform] ? platform : 'qq'
    const platformInfo = platformMap[p]
    setLoginPlatform(p)
    setShowLogin(true)
    setQrimg('')
    setQrStatus('loading')
    setQrMsg('正在获取二维码…')
    if (pollRef.current) {
      clearTimeout(pollRef.current)
      pollRef.current = null
    }
    const epoch = ++loginEpochRef.current
    // 新开登录弹窗先清掉旧的关窗定时器，避免 900ms 内换平台时新弹窗被误关
    if (loginCloseTimerRef.current) {
      clearTimeout(loginCloseTimerRef.current)
      loginCloseTimerRef.current = null
    }
    // 浏览器预览（无 ElectronAPI）下也要给明确回报，不能对着 undefined 调成员
    if (!api) {
      setQrStatus('error')
      setQrMsg('请在桌面应用中使用扫码登录')
      return
    }
    try {
      const res =
        p === 'netease'
          ? await api.neteaseQrCreate()
          : p === 'qishui'
            ? await api.qishuiQrCreate()
            : await api.loginQrCreate(type)
      const checkFn =
        p === 'netease' ? api.neteaseQrCheck : p === 'qishui' ? api.qishuiQrCheck : api.loginQrCheck
      // 二维码创建是异步的：期间用户切了平台/关了弹窗，旧结果不能再覆盖新状态
      if (epoch !== loginEpochRef.current) return
      if (!res?.ok) {
        setQrStatus('error')
        setQrMsg(res?.msg || '获取二维码失败')
        return
      }
      // QQ 扫码把创建时拿到的 sessionId 带到每次轮询，旧弹窗不能串查新会话。
      // QQ/网易都必须把创建时的 sessionId 带回轮询，旧弹窗不能串查新会话。
      const qrSessionId = p === 'qq' || p === 'netease' || p === 'qishui' ? res.sessionId : undefined
      setQrimg(String(res.qrimg || ''))
      setQrStatus('waiting')
      setQrMsg(platformInfo.scanHint)
      // 用"上一次返回后再排下一次"的链式 setTimeout：检查接口慢于 2s 时不会叠加并发请求
      let failures = 0
      const tick = async () => {
        // 换平台 / 关弹层 / 重开登录：旧轮询立即停止，避免上一个平台的二维码状态串到新弹窗
        if (epoch !== loginEpochRef.current) return
        try {
          const check = await checkFn(qrSessionId || '')
          if (epoch !== loginEpochRef.current) return
          if (check.code === 802) {
            setQrStatus('scanned')
            setQrMsg(check.msg || '已扫码，请在手机上确认')
          } else if (check.code === 801) {
            // 继续等待
          } else if (check.ok && (check.code === 200 || check.code === 803)) {
            if (pollRef.current) {
              clearTimeout(pollRef.current)
              pollRef.current = null
            }
            setQrStatus('success')
            setQrMsg('登录成功')
            refreshLoginStatus(true)
            // 保存句柄，900ms 内关闭重开不会误关新弹窗
            if (loginCloseTimerRef.current) clearTimeout(loginCloseTimerRef.current)
            loginCloseTimerRef.current = setTimeout(() => {
              setShowLogin(false)
              loginCloseTimerRef.current = null
            }, 900)
            return
          } else {
            if (pollRef.current) {
              clearTimeout(pollRef.current)
              pollRef.current = null
            }
            setQrStatus(check.code === 800 ? 'expired' : 'error')
            setQrMsg(check.msg || (check.code === 800 ? '二维码已过期，请关闭后重新打开' : '登录失败'))
            return
          }
          failures = 0
        } catch (_) {
          // 网络抖动最多连续忽略 5 次；之后停止轮询并给出可操作提示，避免无限转圈。
          failures++
          if (failures >= 5) {
            if (pollRef.current) {
              clearTimeout(pollRef.current)
              pollRef.current = null
            }
            setQrStatus('error')
            setQrMsg('网络连接失败，请关闭弹窗后重试')
            return
          }
        }
        if (epoch === loginEpochRef.current) pollRef.current = setTimeout(tick, 2000)
      }
      pollRef.current = setTimeout(tick, 2000)
    } catch (e) {
      if (epoch !== loginEpochRef.current) return
      setQrStatus('error')
      setQrMsg(errorText(e, '获取二维码失败'))
    }
  }

  const closeLogin = useCallback(() => {
    loginEpochRef.current++
    if (pollRef.current) {
      clearTimeout(pollRef.current)
      pollRef.current = null
    }
    if (loginCloseTimerRef.current) {
      clearTimeout(loginCloseTimerRef.current)
      loginCloseTimerRef.current = null
    }
    setShowLogin(false)
  }, [])

  /** @param {string} platform */
  const doLogout = async (platform) => {
    const api = ElectronAPI()
    const fn =
      platform === 'netease'
        ? api?.neteaseLogout
        : platform === 'qishui'
          ? api?.qishuiLogout
          : api?.loginLogout
    if (typeof fn !== 'function') return { ok: false, msg: '当前环境不支持退出登录' }
    try {
      const res = await fn()
      // 平台接口返回 { ok:false } 也算退出失败，不能静默当成功。
      if (res && res.ok === false) return { ok: false, msg: res.msg || '退出登录失败' }
      return { ok: true }
    } catch (e) {
      return { ok: false, msg: '退出登录失败：' + errorText(e) }
    } finally {
      // 退出失败也要刷新真实状态：不能让界面继续假装已登出/已登录。
      refreshLoginStatus(true)
    }
  }

  return {
    loginRef,
    statuses,
    loginPlatform,
    showLogin,
    qrimg,
    qrStatus,
    qrMsg,
    refreshLoginStatus,
    startLogin,
    closeLogin,
    doLogout,
  }
}
