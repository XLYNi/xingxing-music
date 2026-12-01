import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { LX_QUALITY_DEFAULT, normalizeLxQuality, toEngineQuality } = require('../electron/lx/quality.cjs')
const { createSettings } = require('../electron/store/settings.cjs')
const {
  normalizeKuwoRid,
  toKuwoBr,
  buildKuwoApiUrl,
  kuwoQualityMeets,
  kuwoAlbumCover,
  inspectAudioHead,
  estimateBitrate,
  kuwoProbeMeets,
} = require('../electron/lx/kuwo.cjs')
const {
  kugouHashes,
  buildKugouTrackerUrl,
  qualityFromKugouTracker,
  normalizeKugouPlayUrl,
  pickQqMatch,
} = require('../electron/lx/kugou.cjs')

test('LX 音质：UI 三档映射到引擎 type', () => {
  assert.equal(normalizeLxQuality('standard'), 'standard')
  assert.equal(toEngineQuality('standard'), '128k')
  assert.equal(toEngineQuality('high'), '320k')
  assert.equal(toEngineQuality('lossless'), 'flac')
})

test('LX 音质：旧引擎原值兼容映射', () => {
  assert.equal(toEngineQuality('128k'), '128k')
  assert.equal(toEngineQuality('320k'), '320k')
  assert.equal(toEngineQuality('flac'), 'flac')
  assert.equal(toEngineQuality('flac24bit'), 'flac')
  assert.equal(toEngineQuality('FLAC'), 'flac')
})

test('LX 音质：未知/空值回退标准档', () => {
  assert.equal(LX_QUALITY_DEFAULT, 'standard')
  for (const value of [undefined, null, '', 'ultra', 123, {}]) {
    assert.equal(normalizeLxQuality(value), 'standard')
    assert.equal(toEngineQuality(value), '128k')
  }
})

test('LX 音质：主进程设置默认值与白名单包含 lx', () => {
  const settings = createSettings({
    getMainWindow: () => null,
    getLyricsWindow: () => null,
    onCloseActionChanged: () => {},
  })
  assert.equal(settings.get().audioQuality.lx, 'standard')
})

test('酷我官方：rid 提取与档位 token 映射', () => {
  assert.equal(normalizeKuwoRid({ musicInfo: { rid: 'MUSIC_540844' } }), '540844')
  assert.equal(normalizeKuwoRid({ musicInfo: { id: '540844' } }), '540844')
  assert.equal(normalizeKuwoRid({ mid: 'MUSIC_540844' }), '540844')
  assert.equal(normalizeKuwoRid({ mid: 'MUSIC_abc' }), '')
  assert.equal(toKuwoBr('standard'), '128kmp3')
  assert.equal(toKuwoBr('high'), '320kmp3')
  assert.equal(toKuwoBr('lossless'), '2000kflac')
})

test('酷我官方：实际码率不达标时不能冒充标准/高/无损', () => {
  assert.equal(kuwoQualityMeets('standard', { bitrate: 48, format: 'aac' }), false)
  assert.equal(kuwoQualityMeets('standard', { bitrate: 128, format: 'mp3' }), true)
  assert.equal(kuwoQualityMeets('standard', { bitrate: 2000, format: 'flac' }), true)
  assert.equal(kuwoQualityMeets('high', { bitrate: 128, format: 'mp3' }), false)
  assert.equal(kuwoQualityMeets('high', { bitrate: 320, format: 'mp3' }), true)
  assert.equal(kuwoQualityMeets('high', { bitrate: 2000, format: 'flac' }), true)
  assert.equal(kuwoQualityMeets('lossless', { bitrate: 320, format: 'mp3' }), false)
  assert.equal(kuwoQualityMeets('lossless', { bitrate: 2000, format: 'flac' }), true)
})

test('酷我官方：取流地址带 rid/br/surl 参数', () => {
  const url = buildKuwoApiUrl('540844', '320kmp3')
  assert.match(url, /rid=540844/)
  assert.match(url, /br=320kmp3/)
  assert.match(url, /type=convert_url_with_sign/)
  assert.match(url, /surl=1/)
})

test('CCNET 酷我：头部探测识别 FLAC / MP3 / MP4，并按真实码率验收', () => {
  const flac = Buffer.from('fLaC\x00\x00\x00\x22', 'latin1')
  assert.deepEqual(inspectAudioHead(flac), { format: 'flac', bitrate: 0 })

  const mp3_128 = Buffer.from([0xff, 0xfb, 0x90, 0x64, 0x00, 0x00])
  assert.deepEqual(inspectAudioHead(mp3_128), { format: 'mp3', bitrate: 128 })

  const mp3_320 = Buffer.from([0xff, 0xfb, 0xe0, 0x64, 0x00, 0x00])
  assert.deepEqual(inspectAudioHead(mp3_320), { format: 'mp3', bitrate: 320 })

  const mp4 = Buffer.from([0x00, 0x00, 0x00, 0x20, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32])
  assert.deepEqual(inspectAudioHead(mp4), { format: 'mp4', bitrate: 0 })

  assert.equal(estimateBitrate(1619592, 269), 48)
  assert.equal(kuwoProbeMeets('standard', { ok: true, format: 'mp4', bitrate: 48 }), false)
  assert.equal(kuwoProbeMeets('high', { ok: true, format: 'flac', bitrate: 0 }), true)
  assert.equal(kuwoProbeMeets('lossless', { ok: true, format: 'mp3', bitrate: 320 }), false)
  assert.equal(kuwoProbeMeets('standard', { ok: true, format: 'mp3', bitrate: 128 }), true)
  assert.equal(kuwoProbeMeets('high', { ok: true, format: 'mp3', bitrate: 320 }), true)
})

test('酷我搜索：web_albumpic_short 转成 300px 专辑封面', () => {
  assert.equal(
    kuwoAlbumCover('120/72/30/1353970321.jpg'),
    'https://img1.kuwo.cn/star/albumcover/300/72/30/1353970321.jpg',
  )
  assert.equal(kuwoAlbumCover(''), '')
  assert.equal(
    kuwoAlbumCover('https://img1.kuwo.cn/star/albumcover/120/72/30/1353970321.jpg'),
    'https://img1.kuwo.cn/star/albumcover/120/72/30/1353970321.jpg',
  )
})

test('酷狗：按音质选择 hash，并生成官方 tracker 地址', () => {
  const track = {
    musicInfo: {
      hash: 'FB6C0A7EC637ECFA8438A4B4475F0170',
      '320hash': 'F2CA7A1F537D760F731BA9CA2CF3096F',
      sqhash: 'E78226C6024CDF8152B1C49FB3428A63',
    },
  }
  assert.deepEqual(kugouHashes(track, 'standard')[0], track.musicInfo.hash)
  assert.deepEqual(kugouHashes(track, 'high')[0], track.musicInfo['320hash'])
  assert.deepEqual(kugouHashes(track, 'lossless')[0], track.musicInfo.sqhash)
  assert.equal(kugouHashes({ mid: 'not-a-hash' }, 'standard').length, 0)
  const url = buildKugouTrackerUrl(track.musicInfo.hash)
  assert.match(url, /trackercdn\.kugou\.com/)
  assert.match(url, /key=9e3141e96c2cb931e23fede476f9b10c/)
})

test('酷狗：tracker 码率标签与 http 直链升级', () => {
  assert.equal(qualityFromKugouTracker({ extName: 'mp3', bitRate: 128023 }), 'standard')
  assert.equal(qualityFromKugouTracker({ extName: 'mp3', bitRate: 320000 }), 'high')
  assert.equal(qualityFromKugouTracker({ extName: 'flac', bitRate: 0 }), 'lossless')
  assert.equal(
    normalizeKugouPlayUrl('http://fsandroid.tx.kugou.com/a.mp3'),
    'https://fsandroid.tx.kugou.com/a.mp3',
  )
  assert.equal(normalizeKugouPlayUrl('https://www.kugou.com/song/#hash=abc'), '')
  assert.equal(normalizeKugouPlayUrl('https://example.com/a.mp3'), '')
  assert.equal(normalizeKugouPlayUrl('not a url'), '')
})

test('酷狗跨源兜底：歌名和歌手都要匹配，拒绝同名错歌手', () => {
  const track = { title: '白日梦醒', artist: '周太初' }
  assert.equal(pickQqMatch([{ mid: 'x', title: '白日梦醒', artist: '周太初' }], track)?.mid, 'x')
  assert.equal(pickQqMatch([{ mid: 'y', title: '白日梦醒', artist: '别人' }], track), null)
  assert.equal(pickQqMatch([{ mid: 'z', title: '另一首', artist: '周太初' }], track), null)
  assert.equal(
    pickQqMatch([{ mid: 'q', title: '人世间', artist: '雷佳' }], {
      title: '人世间-《人世间》电视剧主题曲',
      artist: '雷佳',
    })?.mid,
    'q',
  )
})
