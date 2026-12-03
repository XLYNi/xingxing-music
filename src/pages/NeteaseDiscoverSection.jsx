/*
 * 网易云发现页：我的收藏入口卡 + 心动模式 / 私人漫游 / 私人雷达三张场景卡。
 * 三张场景卡都走网易云官方接口，未登录时与 QQ 页一样显示锁定空卡。
 */
import { EntryCard } from '../components/EntryCard.jsx'
import ScenarioCard from '../components/ScenarioCard.jsx'
import { HEARTBEAT_SCENES, ROAMING_SCENES, RADAR_NETEASE_SCENES } from '../lib/scenes.js'

/** @typedef {import('../types/models').Track} Track */
/** @typedef {import('../types/models').DiscoverState} DiscoverState */

/**
 * @param {{
 *   statuses: Record<string, { loggedIn?: boolean, ready?: boolean }>,
 *   discover: DiscoverState,
 *   neFavTracks: Track[],
 *   neHeartTracks: Track[],
 *   neRoamTracks: Track[],
 *   neRadarTracks: Track[],
 *   nePending: boolean,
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
export default function NeteaseDiscoverSection({
  statuses,
  discover,
  neFavTracks,
  neHeartTracks,
  neRoamTracks,
  neRadarTracks,
  nePending,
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
        pending={feedPending('netease', 'neteaseFavorite')}
        sub={
          !statuses.netease.loggedIn
            ? '扫码登录后可查看'
            : discover.neteaseFavorite?.ok
              ? `共 ${totalOf(discover.neteaseFavorite)} 首 · ${discover.neteaseFavorite.name}`
              : '我喜欢的音乐'
        }
        cover={neFavTracks[0]?.image}
        onOpen={() =>
          changeDetail({
            kind: 'ne-favorite',
            title: '我的收藏',
            sub: discover.neteaseFavorite?.ok
              ? `共 ${totalOf(discover.neteaseFavorite)} 首 · ${discover.neteaseFavorite.name}`
              : '网易云「我喜欢的音乐」',
          })
        }
      />
      {/* 三张场景卡：心动模式 / 私人漫游 / 私人雷达，均走网易云官方接口；未登录时与 QQ 页一样显示锁定空卡 */}
      <ScenarioCard
        tracks={neHeartTracks}
        onPlay={onTrackPlay}
        onNext={nextTrack}
        onPrev={prevTrack}
        onResume={togglePlay}
        current={current}
        isPlaying={isPlaying}
        listId="netease-heartbeat"
        label="心动模式 · 官方推荐"
        scenes={HEARTBEAT_SCENES}
        idleText="待播放 · 点▶开启心动模式"
        loading={nePending || (statuses.netease.loggedIn && discover.neteaseHeartbeat == null)}
      />
      <ScenarioCard
        tracks={neRoamTracks}
        onPlay={onTrackPlay}
        onNext={nextTrack}
        onPrev={prevTrack}
        onResume={togglePlay}
        current={current}
        isPlaying={isPlaying}
        listId="netease-roaming"
        label="私人漫游 · 私人 FM"
        scenes={ROAMING_SCENES}
        idleText="待播放 · 点▶开始私人漫游"
        loading={nePending || (statuses.netease.loggedIn && discover.neteaseRoaming == null)}
      />
      <ScenarioCard
        tracks={neRadarTracks}
        onPlay={onTrackPlay}
        onNext={nextTrack}
        onPrev={prevTrack}
        onResume={togglePlay}
        current={current}
        isPlaying={isPlaying}
        listId="netease-radar"
        label="私人雷达 · 每日推荐"
        scenes={RADAR_NETEASE_SCENES}
        idleText="待播放 · 点▶开启私人雷达"
        loading={nePending || (statuses.netease.loggedIn && discover.neteaseRadar == null)}
      />
    </div>
  )
}
