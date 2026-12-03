/*
 * QQ 音乐发现页：我的收藏 / 热歌榜两张入口卡 + 猜你喜欢 / 雷达推荐两张场景卡。
 * 未登录时卡片显示锁定空态，由 EntryCard 与 ScenarioCard 统一处理。
 */
import { EntryCard } from '../components/EntryCard.jsx'
import ScenarioCard from '../components/ScenarioCard.jsx'
import { RADIO_SCENES, RECOMMEND_SCENES } from '../lib/scenes.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').DiscoverState} DiscoverState */

/**
 * @param {{
 *   statuses: Record<string, { loggedIn?: boolean, ready?: boolean }>,
 *   discover: DiscoverState,
 *   favTracks: Track[],
 *   qqHotTracks: Track[],
 *   radioTracks: Track[],
 *   recTracks: Track[],
 *   qqPending: boolean,
 *   current: Track | null,
 *   isPlaying: boolean,
 *   feedPending: (src: 'qq' | 'netease' | 'qishui', key: string) => boolean,
 *   totalOf: (v: { total?: unknown } | null | undefined) => number | string,
 *   changeDetail: (detail: { kind: string, title: string, sub: string } | null) => void,
 *   onTrackPlay: (listId: string, index: number) => void,
 *   nextTrack: () => void,
 *   prevTrack: () => void,
 *   togglePlay: () => void,
 * }} props
 */
export default function QqDiscoverSection({
  statuses,
  discover,
  favTracks,
  qqHotTracks,
  radioTracks,
  recTracks,
  qqPending,
  current,
  isPlaying,
  feedPending,
  totalOf,
  changeDetail,
  onTrackPlay,
  nextTrack,
  prevTrack,
  togglePlay,
}) {
  return (
    <div className="discover-area">
      <EntryCard
        icon="♥"
        tone="fav"
        title="我的收藏"
        pending={feedPending('qq', 'favorite')}
        sub={
          discover.favorite?.ok
            ? `共 ${totalOf(discover.favorite)} 首 · ${discover.favorite.name}`
            : statuses.qq.loggedIn
              ? '加载失败，点开重试'
              : '扫码登录后可查看'
        }
        cover={favTracks[0]?.image}
        onOpen={() =>
          changeDetail({
            kind: 'favorite',
            title: '我的收藏',
            sub: discover.favorite?.ok
              ? `共 ${totalOf(discover.favorite)} 首 · ${discover.favorite.name}`
              : '你的 QQ 音乐私人歌单',
          })
        }
      />
      <EntryCard
        icon="♫"
        tone="hot"
        title="热歌榜"
        sub={discover.hot?.ok ? `${discover.hot.name} · ${totalOf(discover.hot)} 首` : 'QQ 音乐官方热歌榜'}
        cover={qqHotTracks[0]?.image}
        onOpen={() =>
          changeDetail({
            kind: 'hot',
            title: '热歌榜',
            sub: discover.hot?.ok
              ? `${discover.hot.name} · 共 ${totalOf(discover.hot)} 首`
              : 'QQ 音乐官方热歌榜',
          })
        }
      />
      {/* 卡1：猜你喜欢 → 官方电台 get_radio_track(id=99)；卡2：雷达推荐 → 官方 GetRadarSong */}
      <ScenarioCard
        tracks={radioTracks}
        onPlay={onTrackPlay}
        onNext={nextTrack}
        onPrev={prevTrack}
        onResume={togglePlay}
        current={current}
        isPlaying={isPlaying}
        listId="discover-radio"
        label="猜你喜欢 · 官方电台"
        scenes={RADIO_SCENES}
        idleText="待播放 · 点▶开始猜你喜欢"
        loading={qqPending || discover.radio == null}
      />
      <ScenarioCard
        tracks={recTracks}
        onPlay={onTrackPlay}
        onNext={nextTrack}
        onPrev={prevTrack}
        onResume={togglePlay}
        current={current}
        isPlaying={isPlaying}
        listId="discover-rec"
        label="雷达推荐 · 官方雷达"
        scenes={RECOMMEND_SCENES}
        idleText="待播放 · 点▶开始雷达推荐"
        loading={qqPending || discover.recommend == null}
      />
    </div>
  )
}
