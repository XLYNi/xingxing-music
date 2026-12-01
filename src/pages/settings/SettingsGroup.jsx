/**
 * 设置分组外壳
 *
 * 一组一块内容面：行与行之间用分隔线，背景只在组与组之间露出。
 */
export default function SettingsGroup({ id, title, note, children }) {
  return (
    <section className="settings-group" aria-labelledby={`set-${id}`}>
      <h3 className="settings-group-title" id={`set-${id}`}>
        {title}
      </h3>
      <div className="settings-group-surface">{children}</div>
      {note}
    </section>
  )
}
