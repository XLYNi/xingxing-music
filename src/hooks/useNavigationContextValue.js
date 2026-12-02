/*
 * NavigationContext 的值构造：当前导航、切页、聚焦搜索与视图模式。
 *
 * 导航只随切页变化；独立成层后，切页不会带着设置、账号和下载页一起重渲染。
 */
import { useMemo } from 'react'

export default function useNavigationContextValue({ nav, selectNav, focusSearch, setView }) {
  return useMemo(() => ({ nav, selectNav, focusSearch, setView }), [nav, selectNav, focusSearch, setView])
}
