/*
 * 场景推荐卡（猜你想听 / 电台 / 心动 / 漫游 / 雷达 / 汽水推荐流）
 * 行为与文案逻辑未改。
 */
import { memo, useState, useEffect } from 'react'
import Icon from '../ui/Icon.jsx'
import { onImgError, thumbUrl, baseKey } from '../lib/trackUtils.js'
import { RECOMMEND_SCENES } from '../lib/scenes.js'

/**
 * @typedef {Object} ScenarioTrack
 * @property {string} key
 * @property {string} title
 * @property {string} artist
 * @property {string} [image]
 */

/**
 * @typedef {Object} ScenarioScene
 * @property {string} title
 * @property {string} desc
 */

/**
 * @typedef {Object} ScenarioCardProps
 * @property {ScenarioTrack[] | null} [tracks]
 * @property {(listId: string, index: number) => void} onPlay
 * @property {() => void} [onNext]
 * @property {() => void} [onPrev]
 * @property {() => void} [onResume]
 * @property {ScenarioTrack | null} [current]
 * @property {boolean} [isPlaying]
 * @property {string} listId
 * @property {string} [label]
 * @property {ScenarioScene[]} [scenes]
 * @property {string} [idleText]
 * @property {boolean} [loading]
 * @property {(track: ScenarioTrack) => void} [onDislike]
 */

/** @type {import('react').NamedExoticComponent<ScenarioCardProps>} */
const ScenarioCard = memo(function ScenarioCard(/** @type {ScenarioCardProps} */ props) {
  const {
    tracks,
    onPlay,
    onNext,
    onPrev,
    onResume,
    current,
    isPlaying,
    listId,
    label = '猜你想听',
    scenes = RECOMMEND_SCENES,
    idleText = '待播放 · 点▶开始猜你喜欢',
    loading = false,
    onDislike,
  } = props
  // 推荐池可能从接口带回空洞/undefined，先过滤再算长度和索引，避免 track.title 崩。
  const list = Array.isArray(tracks) ? tracks.filter(Boolean) : []
  const n = list.length
  const poolKey = n ? list.map((t) => t.key).join('|') : ''
  const [previewIdx, setPreviewIdx] = useState(0)

  // 未播放推荐池时随机挑一首做预览；池变化后重新随机
  useEffect(() => {
    if (n) setPreviewIdx(Math.floor(Math.random() * n))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poolKey])

  if (!n)
    return loading ? (
      /* 加载态用骨架而不是一段"推荐加载中…"：卡片的版式和真卡一致，数据回来时只有内容替换，不会整块变高度，观感上"已经在加载"而不是"空着等"。 */
      <div className="scenario-card scenario-skeleton" aria-busy="true" aria-label={`${label}加载中`}>
        <div className="scenario-inner">
          <div className="scenario-text">
            <span className="scenario-label">{label}</span>
            <span className="sk-line sk-title" />
            <span className="sk-line sk-desc" />
            <span className="sk-dot" />
          </div>
          <div className="scenario-art">
            <div className="scenario-cover sk-cover" />
          </div>
        </div>
        <div className="scenario-foot">
          <span className="sk-line sk-foot" />
        </div>
      </div>
    ) : (
      <div className="scenario-card scenario-loading">
        <div className="scenario-inner">
          <div className="scenario-text">
            <span className="scenario-label">{label}</span>
            <h3>暂无推荐</h3>
            <p>数据加载失败或暂无内容，请登录后重试</p>
          </div>
          <div className="scenario-art">
            <div className="scenario-cover scenario-cover-ph">
              <Icon name="music" size={30} />
            </div>
          </div>
        </div>
      </div>
    )

  // 卡片永远显示「当前正在播放的那首推荐曲」，控制栏/自动切歌后自然同步
  const curKey = current ? baseKey(current.key) : ''
  const playingIdx = curKey ? list.findIndex((t) => baseKey(t.key) === curKey) : -1
  const inPool = playingIdx >= 0
  const showIdx = inPool ? playingIdx : Math.min(previewIdx, n - 1)
  const track = list[showIdx]
  const scene = (scenes && scenes.length ? scenes[showIdx % scenes.length] : null) ||
    RECOMMEND_SCENES[0] || { title: '', desc: '' }

  // 上一首 / 下一首分成两个方向。在池中时走控制栏同款切歌
  // 未入池时仅切换"预览展示曲"（不打断正在播的别的歌）。
  const switchNext = () => {
    if (inPool) onNext?.()
    else setPreviewIdx((showIdx + 1) % n)
  }
  const switchPrev = () => {
    if (inPool) onPrev?.()
    else setPreviewIdx((showIdx - 1 + n) % n)
  }
  // 播放键图标与语义一致——未播该池→播展示曲；播放中→暂停；暂停→继续。
  // 不再出现"播放中点一下却跳下一首、图标永远是▶"的错位。
  const onPlayClick = () => {
    if (!inPool) onPlay(listId, showIdx)
    else onResume?.()
  }
  // 汽水官方「不感兴趣」负反馈：只对当前正在播放的曲生效，点了反馈后自动切下一首。
  const handleDislike = () => {
    if (!inPool || !onDislike) return
    onDislike(track)
    onNext?.()
  }

  return (
    <div className="scenario-card">
      <div className="scenario-inner">
        <button
          type="button"
          className="scenario-text"
          onClick={onPlayClick}
          aria-label={`${label}：${inPool && isPlaying ? '暂停' : `播放 ${track.title}`}`}
          title={inPool && isPlaying ? '点击暂停' : '点击播放'}
        >
          <span className="scenario-label">{label}</span>
          <h3>{scene.title}</h3>
          <p>{scene.desc}</p>
          <span className="scenario-play" aria-hidden="true">
            {inPool && isPlaying ? <Icon name="pause" size={18} /> : <Icon name="play" size={18} />}
          </span>
        </button>
        <div className="scenario-art">
          {track.image ? (
            <img
              className="scenario-cover"
              src={thumbUrl(track.image, 300)}
              alt=""
              loading="lazy"
              decoding="async"
              onError={onImgError}
            />
          ) : (
            <div className="scenario-cover scenario-cover-ph">♪</div>
          )}
          {/* 上一首 / 下一首挂在封面上（滑轮式预览），不再贴卡片边缘 */}
          <button
            type="button"
            className="scenario-nav prev"
            onClick={(e) => {
              e.stopPropagation()
              switchPrev()
            }}
            aria-label="上一首"
          >
            <Icon name="chevronLeft" size={14} />
          </button>
          <button
            type="button"
            className="scenario-nav next"
            onClick={(e) => {
              e.stopPropagation()
              switchNext()
            }}
            aria-label="下一首"
          >
            <Icon name="chevronRight" size={14} />
          </button>
        </div>
      </div>
      <div className="scenario-foot">
        <span className="scenario-song">
          {track.title} - {track.artist}
        </span>
        {inPool && onDislike ? (
          <button
            type="button"
            className="scenario-dislike"
            onClick={handleDislike}
            title="不感兴趣 · 减少此类推荐"
            aria-label="不感兴趣"
          >
            <Icon name="trash" size={13} />
            <span>不感兴趣</span>
          </button>
        ) : inPool ? (
          <span className="scenario-src">正在播放 · 沉浸刷歌</span>
        ) : (
          <span className="scenario-src scenario-src-idle">{idleText}</span>
        )}
      </div>
    </div>
  )
})

export default ScenarioCard
