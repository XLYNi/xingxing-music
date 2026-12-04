/* QQ 音乐收藏：我的喜欢分页拉全，支持前端两段式先出首屏再补齐。 */
const { errorMessage } = require('./lib/errors.cjs')
const { getApi, mapSong, callPackage, requestCgi } = require('./qqmusic-client.cjs')
const { getCookie, isQqAuthFailure } = require('./qqmusic-auth.cjs')

/** @typedef {import('./qqmusic-types.cjs').QqPackageListResponse} QqPackageListResponse */
/** @typedef {import('./qqmusic-types.cjs').QqFavoriteResponse} QqFavoriteResponse */
/** @typedef {import('./qqmusic-types.cjs').QqMappedTrack} QqMappedTrack */
// 我的收藏（我喜欢）：QQ 音乐 App 同款官方 CGI（music.srfDissInfo.DissInfo/CgiGetDiss, dirid=201）
// 分页拉全 songlist（每页 30），确保收藏几百首都完整。
// start 让前端两段式：先拉前 100 首"立刻出卡"，剩下的从 start=100 后台补齐。
async function getFavorite(limit = 0, start = 0) {
  const from = Math.max(0, Number(start) || 0)
  const cookie = getCookie()
  if (!cookie) return { ok: false, needLogin: true, msg: '扫码登录后可查看我的收藏' }
  const api = await getApi()
  if (!api.requestCgi) {
    // 兜底：老包走 playlist_track_all
    const uRes = /** @type {QqPackageListResponse} */ (
      await callPackage(api, 'user_playlist', [{ cookie }], 'qq-user-playlist')
    )
    const playlists = uRes?.body?.data?.v_playlist || []
    if (!playlists.length) return { ok: false, needLogin: true, msg: '未获取到收藏歌单，请重新登录' }
    const fav = playlists.find((p) => p.dirName === '我喜欢') || playlists[0]
    if (!fav) return { ok: false, needLogin: true, msg: '未获取到收藏歌单，请重新登录' }
    const res = /** @type {QqPackageListResponse} */ (
      await callPackage(
        api,
        'playlist_track_all',
        [{ id: fav.tid, limit: 1000, offset: from, cookie }],
        'qq-playlist-all',
      )
    )
    const all = res?.body?.songs || []
    const list = limit > 0 ? all.slice(0, limit) : all
    return {
      ok: true,
      name: fav.dirName,
      total: res?.body?.total || fav.songNum || all.length,
      list: list.map(mapSong),
      start: from,
    }
  }
  /** @type {(songBegin: number, songNum: number) => Promise<unknown>} */
  const req = (songBegin, songNum) =>
    requestCgi(
      api,
      'music.srfDissInfo.DissInfo',
      'CgiGetDiss',
      {
        disstid: 0,
        dirid: 201,
        tag: true,
        song_begin: songBegin,
        song_num: songNum,
        userinfo: true,
        orderlist: true,
      },
      { platform: 'h5', sign: false, cookie, timeout: 10000 },
      `qq-favorite-${songBegin}`,
    )

  /** @type {QqMappedTrack[]} */
  const all = []
  let name = '我喜欢'
  let total = 0
  let partial = false
  const PAGE = 100
  // 按 hasmore 继续翻页，只保留 20000 的安全上限，避免异常 hasmore 导致无限循环。
  const maxCount = limit > 0 ? Math.min(limit, 20000) : 20000
  for (let begin = from; begin < from + maxCount; begin += PAGE) {
    let r
    try {
      r = await req(begin, PAGE)
    } catch (err) {
      // 第一页就失败时必须返回失败，不能返回 ok:true + 空列表，
      // 否则用户会以为收藏被清空。网络错误也不能伪装成“登录失效”。
      if (begin === from) {
        return { ok: false, msg: errorMessage(err) || '收藏加载失败，请稍后重试' }
      }
      partial = true
      console.warn('[qqmusic] 收藏后续分页失败:', begin, errorMessage(err))
      break
    }
    const body = /** @type {QqFavoriteResponse} */ (r)?.body || {}
    if (body.code !== 0 && begin === from) {
      const auth = isQqAuthFailure(body)
      return {
        ok: false,
        needLogin: auth,
        msg: body.msg || (auth ? '登录态失效，请重新扫码登录' : '收藏加载失败，请稍后重试'),
      }
    }
    if (body.code !== 0) {
      partial = true
      console.warn('[qqmusic] 收藏分页返回业务错误:', begin, body.code, body.msg || '')
      break
    }
    if (begin === from) {
      name = body.dirinfo?.title || '我喜欢'
      total = body.total_song_num || body.dirinfo?.songnum || 0
    }
    const songs = body.songlist || []
    for (const s of songs) if (s && s.mid) all.push(mapSong(s))
    if (!body.hasmore || !songs.length) break
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  const list = limit > 0 ? all.slice(0, limit) : all
  const totalKnown = total > 0
  return {
    ok: true,
    name,
    total: totalKnown ? total : list.length,
    totalKnown,
    list,
    start: from,
    ...(partial ? { partial: true, msg: '部分收藏加载失败，已展示已取到的歌曲' } : {}),
  }
}

module.exports = { getFavorite }
