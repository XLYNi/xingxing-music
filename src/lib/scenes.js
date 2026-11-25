/* 场景卡的静态文案与洗牌上下文表（拆分第 2 步：从 App.jsx 顶部搬出的纯数据）。
   这些都是常量数组，改动只影响文案，与播放逻辑无关。 */

// 场景卡各自用独立 bagKey，互不串台（QQ 两张 + 网易云三张 + 汽水两张；收藏/最近播放是列表不走洗牌）
export const SHUFFLE_LIST_IDS = [
  'discover-rec', 'discover-radio',
  'netease-heartbeat', 'netease-roaming', 'netease-radar',
  'qishui-feed', 'qishui-scene',
]

// 猜你想听：QQ 音乐风格场景推荐卡（显示 = 当前播放曲，切歌走统一洗牌袋）
export const RECOMMEND_SCENES = [
  { title: '放松吧', desc: '尝试来点儿音乐提提神吧~' },
  { title: '在路上', desc: '给通勤添一点好心情~' },
  { title: '独处时', desc: '安静下来，听一听自己~' },
  { title: '元气满满', desc: '把节奏调快，一起出发吧~' },
  { title: '深夜电台', desc: '让旋律陪你聊聊心事~' },
  { title: '微风午后', desc: '阳光正好，听首轻快的歌~' },
]
export const RADIO_SCENES = [
  { title: '猜你喜欢', desc: '根据你的口味，为你量身推荐~' },
  { title: '私人电台', desc: '让好音乐一直陪着你~' },
  { title: '此刻心情', desc: '总有一首歌，唱出现在的你~' },
  { title: '单曲循环', desc: '循环播放，还是随机更惊喜？~' },
  { title: '音乐漫游', desc: '闭上眼睛，跟着旋律走走~' },
  { title: '专属频道', desc: '你的品味，我们懂~' },
]
// 网易云三张场景卡的文案
export const HEARTBEAT_SCENES = [
  { title: '心动模式', desc: '根据你正在听的歌，发现更多心动好音乐~' },
  { title: '心跳为你', desc: '让熟悉的味道，遇见新的惊喜~' },
  { title: '顺着心情', desc: '从这一首出发，走进相似的世界~' },
  { title: '越听越懂', desc: '你的每一次心动，都被记住了~' },
]
export const ROAMING_SCENES = [
  { title: '私人漫游', desc: '私人 FM 无限播放，下一首永远新鲜~' },
  { title: '随心漫游', desc: '不用挑选，让音乐自己流淌~' },
  { title: '路上电台', desc: '随便听听，也许就遇到宝藏~' },
  { title: '发现新声', desc: '算法的惊喜，都藏在这里~' },
]
export const RADAR_NETEASE_SCENES = [
  { title: '私人雷达', desc: '每日推荐，探测你今天的音乐口味~' },
  { title: '今日推荐', desc: '每天刷新，总有一首恰好是你~' },
  { title: '口味雷达', desc: '根据你的喜好精准推荐~' },
  { title: '每日新鲜', desc: '新的一天，新的旋律~' },
]
// 汽水两张场景卡的文案（推荐流 / 场景电台）
export const QISHUI_FEED_SCENES = [
  { title: '为你推荐', desc: '汽水官方推荐流，刷到哪首听哪首~' },
  { title: '猜你喜欢', desc: '根据你的口味，为你挑了好歌~' },
  { title: '此刻心情', desc: '让旋律陪你度过这一刻~' },
  { title: '好歌不断', desc: '一首接一首，停不下来~' },
]
export const QISHUI_SCENE_SCENES = [
  { title: '场景电台', desc: '切换场景，换一种心情听歌~' },
  { title: '随心而听', desc: '此刻的氛围，交给汽水来配~' },
  { title: '换个频道', desc: '不同的场景，不同的旋律~' },
  { title: '沉浸时刻', desc: '戴上耳机，进入你的音乐场景~' },
]
