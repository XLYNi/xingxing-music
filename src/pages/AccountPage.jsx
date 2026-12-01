// 账号页（原 renderContent 末尾的兜底分支）
import { ContentHead } from '../components/EntryCard.jsx'
import { useUI } from '../ui/AppContexts.jsx'

export default function AccountPage() {
  const { AccountCard, statuses, startLogin, doLogout, setToast } = useUI()
  // 退出失败（含平台返回 ok:false）必须给可见反馈，不能点了没反应。
  const logout = async (platform) => {
    const res = await doLogout(platform)
    if (res?.ok === false) setToast({ text: res.msg || '退出登录失败，请重试' })
  }
  const card = (platform) => (
    <AccountCard
      key={platform}
      platform={platform}
      status={statuses?.[platform] || {}}
      onLogin={startLogin}
      onLogout={logout}
    />
  )
  return (
    <>
      <ContentHead title="账号" sub="各音源平台的登录状态" />
      <div className="account-list">
        {card('qq')}
        {card('netease')}
        {card('qishui')}
      </div>
      <div className="note-box">落雪聚合音源无需登录即可使用。</div>
    </>
  )
}
