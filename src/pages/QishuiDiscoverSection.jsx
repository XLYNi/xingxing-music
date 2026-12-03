import { EntryCard } from '../components/EntryCard.jsx'
import ScenarioCard from '../components/ScenarioCard.jsx'
import { QISHUI_FEED_SCENES, QISHUI_SCENE_SCENES } from '../lib/scenes.js'
/*
 * 汽水音乐发现页：喜欢 / 最近播放两张账号卡 + 推荐流 / 场景电台两张匿名场景卡。
 * 未登录时账号卡显示锁定空态，场景卡仍可用。
 */
/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').DiscoverState} DiscoverState */

/**
 * @param {{
 *   statuses: Record<string, { loggedIn?: boolean, ready?: boolean }>,
 *   discover: DiscoverState,
 *   qsLikedTracks: Track[],
 *   qsRecentTracks: Track[],
 *   qsFeedTracks: Track[],
 *   qsSceneTracks: Track[],
 *   qsPending: boolean,
 *   current: Track | null,
 *   isPlaying: boolean,
 *   feedPending: (src: 'qq' | 'netease' | 'qishui', key: string) => boolean,
 *   totalOf: (v: { total?: unknown } | null | undefined) => number | string,
 *   qishuiLikedSub: (v: { total?: unknown, expected?: unknown } | null | undefined) => string,
 *   changeDetail: (detail: { kind: string, title: string, sub: string } | null) => void,
 *   onTrackPlay: (listId: string, index: number) => void,
 *   nextTrack: () => void,
 *   prevTrack: () => void,
 *   togglePlay: () => void,
 *   onDislike: (track: Track) => void,
 * }} props
 */
export default function QishuiDiscoverSection({
  statuses,
  discover,
  qsLikedTracks,
  qsRecentTracks,
  qsFeedTracks,
  qsSceneTracks,
  qsPending,
  current,
  isPlaying,
  feedPending,
  totalOf,
  qishuiLikedSub,
  changeDetail,
  onTrackPlay,
  nextTrack,
  prevTrack,
  togglePlay,
  onDislike,
}) {
  return (
    <div className="discover-area">
      <EntryCard
        icon="♥"
        tone="fav"
        title="我的喜欢"
        pending={feedPending('qishui', 'qishuiLiked')}
        sub={
          !statuses.qishui.loggedIn
            ? '扫码登录后可查看'
            : discover.qishuiLiked?.ok
              ? qishuiLikedSub(discover.qishuiLiked)
              : '登录后查看汽水红心歌曲'
        }
        cover={qsLikedTracks[0]?.image}
        onOpen={() =>
          changeDetail({
            kind: 'qs-liked',
            title: '我的喜欢',
            sub: discover.qishuiLiked?.ok ? qishuiLikedSub(discover.qishuiLiked) : '汽水音乐「我喜欢的音乐」',
          })
        }
      />
      <EntryCard
        icon="◷"
        tone="hot"
        title="最近播放"
        pending={feedPending('qishui', 'qishuiRecent')}
        sub={
          !statuses.qishui.loggedIn
            ? '扫码登录后可查看'
            : discover.qishuiRecent?.ok
              ? `最近 ${totalOf(discover.qishuiRecent)} 首 · 你的播放足迹`
              : '登录后查看最近播放'
        }
        cover={qsRecentTracks[0]?.image}
        onOpen={() =>
          changeDetail({
            kind: 'qs-recent',
            title: '最近播放',
            sub: discover.qishuiRecent?.ok
              ? `最近 ${totalOf(discover.qishuiRecent)} 首 · 你的播放足迹`
              : '汽水音乐最近播放',
          })
        }
      />
      {/* 两张场景卡：推荐流 / 场景电台；未登录时同样显示锁定空卡 */}
      <ScenarioCard
        tracks={qsFeedTracks}
        onPlay={onTrackPlay}
        onNext={nextTrack}
        onPrev={prevTrack}
        onResume={togglePlay}
        current={current}
        isPlaying={isPlaying}
        listId="qishui-feed"
        label="推荐流 · 汽水官方"
        scenes={QISHUI_FEED_SCENES}
        idleText="待播放 · 点▶开始推荐流"
        loading={qsPending || discover.qishuiFeed == null}
        onDislike={onDislike}
      />
      <ScenarioCard
        tracks={qsSceneTracks}
        onPlay={onTrackPlay}
        onNext={nextTrack}
        onPrev={prevTrack}
        onResume={togglePlay}
        current={current}
        isPlaying={isPlaying}
        listId="qishui-scene"
        label={`场景电台 · ${discover.qishuiScene?.scene || '汽水官方'}`}
        scenes={QISHUI_SCENE_SCENES}
        idleText="待播放 · 点▶开始场景电台"
        loading={qsPending || discover.qishuiScene == null}
        onDislike={onDislike}
      />
    </div>
  )
}
