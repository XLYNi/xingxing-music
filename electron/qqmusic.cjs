/*
 * QQ 音乐音源（主进程）
 *
 * 只做装配与对外导出；HTTP、登录态、搜索、播放、歌词、收藏、推荐和 IPC 各自成模块。
 * Cookie 由 secure-store 加密后存于 userData/qq-cookie.txt，仅留在本地。
 */
const ipc = require('./qqmusic-ipc.cjs')
const play = require('./qqmusic-play.cjs')
const lyric = require('./qqmusic-lyric.cjs')
const search = require('./qqmusic-search.cjs')
const account = require('./qqmusic-account.cjs')
const recommend = require('./qqmusic-recommend.cjs')

module.exports = {
  register: ipc.register,
  search: search.search,
  getPlayUrl: play.getPlayUrl,
  getLyric: lyric.getLyric,
  getQrcForTrack: lyric.getQrcForTrack,
  getFavorite: account.getFavorite,
  getGuess: recommend.getGuess,
  getRadioTrack: recommend.getRadioTrack,
  getHot: recommend.getHot,
}
