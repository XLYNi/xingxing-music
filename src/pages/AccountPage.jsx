// 账号页（原 renderContent 末尾的兜底分支）
import { ContentHead } from '../components/EntryCard.jsx'

export default function AccountPage(p) {
  const { AccountCard } = p
  return (
    <>
      <ContentHead title="账号" sub="各音源平台的登录状态" />
      <div className="account-list"><AccountCard p="qq" /><AccountCard p="netease" /><AccountCard p="qishui" /></div>
      <div className="note-box">落雪聚合音源无需登录即可使用。</div>
    </>
  )
}
