/* 场景推荐卡（猜你想听 / 电台 / 心动 / 漫游 / 雷达 / 汽水推荐流）
   拆分第 4 步：从 App.jsx 搬出，行为与文案逻辑未改。 */
import { memo, useState, useEffect } from 'react'
import Icon from '../ui/Icon.jsx'
import { onImgError, thumbUrl } from '../lib/trackUtils.js'
import { RECOMMEND_SCENES } from '../lib/scenes.js'

const ScenarioCard = memo(function ScenarioCard({ tracks, onPlay, onNext, onPrev, onResume, current, isPlaying, listId, label = '猜你想听', badge = '荐', tone = '', scenes = RECOMMEND_SCENES, idleText = '待播放 · 点▶开始猜你喜欢', loading = false }) {
  const n = tracks.length
  const poolKey = n ? tracks.map((t) => t.key).join('|') : ''
  const [previewIdx, setPreviewIdx] = useState(0)

  // 未播放推荐池时随机挑一首做预览；池变化后重新随机
  useEffect(() => {
    if (n) setPreviewIdx(Math.floor(Math.random() * n))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poolKey])

  if (!n) return (
    <div className={`scenario-card scenario-loading ${tone ? `tone-${tone}` : ''}`}>
      <div className="scenario-inner">
        <div className="scenario-text">
          <span className="scenario-label">{label}</span>
          <h3>{loading ? '推荐加载中…' : '暂无推荐'}</h3>
          <p>{loading ? `正在获取你的个性化推荐，请稍候~` : '数据加载失败或暂无内容，请登录后重试'}</p>
        </div>
        <div className="scenario-art"><div className="scenario-vinyl" /><div className="scenario-cover scenario-cover-ph">{loading ? <Icon name="refresh" size={30} /> : <Icon name="music" size={30} />}</div></div>
      </div>
    </div>
  )

  // 卡片永远显示「当前正在播放的那首推荐曲」，控制栏/自动切歌后自然同步
  const playingIdx = current ? tracks.findIndex((t) => t.key === current.key) : -1
  const inPool = playingIdx >= 0
  const showIdx = inPool ? playingIdx : previewIdx % n
  const track = tracks[showIdx]
  const scene = scenes[showIdx % scenes.length]

  // M-03：上一首 / 下一首分成两个方向。在池中时走控制栏同款切歌；
  // 未入池时仅切换"预览展示曲"（不打断正在播的别的歌）。
  const switchNext = () => {
    if (inPool) onNext?.()
    else setPreviewIdx((showIdx + 1) % n)
  }
  const switchPrev = () => {
    if (inPool) onPrev?.()
    else setPreviewIdx((showIdx - 1 + n) % n)
  }
  // M-14：播放键图标与语义一致——未播该池→播展示曲；播放中→暂停；暂停→继续。
  // 不再出现"播放中点一下却跳下一首、图标永远是▶"的错位。
  const onPlayClick = () => {
    if (!inPool) onPlay(listId, showIdx)
    else onResume?.()
  }

  return (
    <div className={`scenario-card ${tone ? `tone-${tone}` : ''}`}>
      <div className="scenario-inner">
        <div className="scenario-text">
          <span className="scenario-label">{label}</span>
          <h3>{scene.title}</h3>
          <p>{scene.desc}</p>
          <button className="scenario-play" onClick={onPlayClick} aria-label={inPool && isPlaying ? '暂停' : '播放'}>{inPool && isPlaying ? <Icon name="pause" size={18} /> : <Icon name="play" size={18} />}</button>
        </div>
        <div className="scenario-art">
          <div className={`scenario-vinyl ${inPool && isPlaying ? 'spinning' : ''}`} />
          {track.image
            ? <img className="scenario-cover" src={thumbUrl(track.image, 300)} alt="" loading="lazy" decoding="async" onError={onImgError} />
            : <div className="scenario-cover scenario-cover-ph">♪</div>}
          {!inPool && <span className="scenario-preview-tag">{badge}</span>}
          {/* 上一首 / 下一首挂在封面上（滑轮式预览），不再贴卡片边缘 */}
          <button className="scenario-nav prev" onClick={switchPrev} aria-label="上一首"><Icon name="chevronLeft" size={14} /></button>
          <button className="scenario-nav next" onClick={switchNext} aria-label="下一首"><Icon name="chevronRight" size={14} /></button>
        </div>
      </div>
      <div className="scenario-foot">
        <span className="scenario-song">{track.title} - {track.artist}</span>
        {inPool
          ? <span className="scenario-src">正在播放 · 沉浸刷歌</span>
          : <span className="scenario-src scenario-src-idle">{idleText}</span>}
      </div>
    </div>
  )
})

export default ScenarioCard
