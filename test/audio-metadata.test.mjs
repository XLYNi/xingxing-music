import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import iconv from 'iconv-lite'
import metadata from '../electron/audioMetadata.cjs'
import { toLocalTrack } from '../src/lib/trackParse.js'

const {
  cleanTitle,
  splitArtists,
  buildPinyinIndex,
  decodeChineseBuffer,
  parseAudioFile,
  parseMetaWithTimeout,
  enrichAudioFiles,
} = metadata

function writeSilentWav(file, seconds = 1, sampleRate = 8000) {
  const dataSize = sampleRate * seconds * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(1, 22) // mono
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  fs.writeFileSync(file, buf)
}

function writeId3v1Mp3(file, { title, artist, album, encoding = 'utf8' }) {
  const encode = (text) => (encoding === 'gbk' ? iconv.encode(text, 'gbk') : Buffer.from(text, 'utf8'))
  const body = Buffer.alloc(512, 0)
  const tag = Buffer.alloc(128, 0)
  tag.write('TAG', 0)
  const titleBytes = encode(title)
  const artistBytes = encode(artist)
  const albumBytes = encode(album)
  titleBytes.copy(tag, 3, 0, Math.min(30, titleBytes.length))
  artistBytes.copy(tag, 33, 0, Math.min(30, artistBytes.length))
  albumBytes.copy(tag, 63, 0, Math.min(30, albumBytes.length))
  fs.writeFileSync(file, Buffer.concat([body, tag]))
}

test('decodeChineseBuffer：GBK 字节不被误判为 UTF-8', () => {
  const gbk = iconv.encode('周杰伦', 'gbk')
  assert.equal(decodeChineseBuffer(gbk), '周杰伦')
  assert.equal(decodeChineseBuffer(Buffer.from('Beyoncé', 'utf8')), 'Beyoncé')
})

test('splitArtists / cleanTitle / buildPinyinIndex', () => {
  // `&`、`/` 属于艺人名本身，不再拆分；只认 feat./ft.、分号与顿号。
  assert.deepEqual(splitArtists('周杰伦 feat. 袁咏琳 & 杨瑞代'), ['周杰伦', '袁咏琳 & 杨瑞代'])
  assert.deepEqual(splitArtists('AC/DC'), ['AC/DC'])
  assert.deepEqual(splitArtists('Simon & Garfunkel'), ['Simon & Garfunkel'])
  assert.deepEqual(splitArtists('周杰伦、袁咏琳'), ['周杰伦', '袁咏琳'])
  assert.deepEqual(splitArtists('Taylor Swift'), ['Taylor Swift'])
  assert.equal(cleanTitle('&nbsp;♪晴天))'), '晴天)')
  const py = buildPinyinIndex('周杰伦 晴天')
  assert.equal(py.full, 'zhoujielunqingtian')
  assert.equal(py.initials, 'zjlqt')
})

test('toLocalTrack：优先使用主进程标签，旧数据仍按文件名兜底', () => {
  const tagged = toLocalTrack({
    path: 'C:\\music\\晴天.mp3',
    name: '周杰伦 - 晴天.mp3',
    title: '晴天',
    artist: '周杰伦',
    album: '叶惠美',
    duration: 269,
    pinyin: 'qingtian',
    pinyinInitials: 'qt',
  })
  assert.equal(tagged.key, 'local:C:\\music\\晴天.mp3')
  assert.equal(tagged.title, '晴天')
  assert.equal(tagged.artist, '周杰伦')
  assert.equal(tagged.album, '叶惠美')
  assert.equal(tagged.duration, 269)

  const legacy = toLocalTrack({ path: 'C:\\music\\A - B.mp3', name: 'A - B.mp3' })
  assert.equal(legacy.title, 'B')
  assert.equal(legacy.artist, 'A')
  assert.equal(legacy.duration, 0)
})

test('parseAudioFile：ID3v1 中文 UTF-8/GBK 乱码都能修复', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xx-id3v1-'))
  try {
    for (const encoding of ['utf8', 'gbk']) {
      const file = path.join(dir, `tagged-${encoding}.mp3`)
      writeId3v1Mp3(file, { title: '晴天', artist: '周杰伦', album: '叶惠美', encoding })
      const info = await parseAudioFile(file)
      assert.equal(info.title, '晴天')
      assert.equal(info.artist, '周杰伦')
      assert.equal(info.album, '叶惠美')
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('parseAudioFile：无标签 WAV 用“艺人 - 标题”文件名兜底，并读出时长', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xx-meta-'))
  const file = path.join(dir, '周杰伦 - 晴天.wav')
  try {
    writeSilentWav(file, 1)
    const info = await parseAudioFile(file)
    assert.equal(info.title, '晴天')
    assert.equal(info.artist, '周杰伦')
    assert.deepEqual(info.artists, ['周杰伦'])
    assert.ok(info.duration >= 0.99)
    assert.equal(info.path, file)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('enrichAudioFiles：并发解析保持输入顺序，坏文件降级不丢项', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xx-enrich-'))
  const good = path.join(dir, 'A - B.wav')
  const bad = path.join(dir, 'C - D.mp3')
  try {
    writeSilentWav(good, 1)
    fs.writeFileSync(bad, 'not an audio file')
    const files = [
      { path: good, name: path.basename(good) },
      { path: bad, name: path.basename(bad) },
    ]
    const out = await enrichAudioFiles(files)
    assert.equal(out.length, 2)
    assert.equal(out[0].title, 'B')
    assert.equal(out[0].artist, 'A')
    assert.equal(out[1].title, 'D')
    assert.equal(out[1].artist, 'C')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('enrichAudioFiles：null/非对象条目不会二次崩溃', async () => {
  const out = await enrichAudioFiles([null, { path: 'C:\\music\\missing.mp3' }])
  assert.equal(out.length, 2)
  assert.equal(out[0].title, '未知曲目')
  assert.equal(out[0].path, '')
  assert.equal(out[1].path, 'C:\\music\\missing.mp3')
})

test('parseMetaWithTimeout：超时会中止读流并拒绝 ETIMEDOUT', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xx-meta-timeout-'))
  const file = path.join(dir, 'A - B.wav')
  try {
    writeSilentWav(file, 1)
    let stream = null
    const fake = {
      parseStream: (readStream) => {
        stream = readStream
        return new Promise(() => {})
      },
      parseFile: () => {
        throw new Error('超时路径不应回退到 parseFile')
      },
    }
    await assert.rejects(
      parseMetaWithTimeout(fake, file, { duration: false, skipCovers: true }, 30, 'test'),
      (err) => err?.code === 'ETIMEDOUT',
    )
    assert.ok(stream, 'parseStream 应收到读流')
    assert.equal(stream.destroyed, true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('parseMetaWithTimeout：流式不支持时回退 parseFile', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xx-meta-fallback-'))
  const file = path.join(dir, 'A - B.wav')
  try {
    writeSilentWav(file, 1)
    const fake = {
      parseStream: async () => {
        throw new Error('需要随机访问')
      },
      parseFile: async () => ({ common: { title: '回退成功' }, format: { duration: 1 } }),
    }
    const meta = await parseMetaWithTimeout(fake, file, { duration: false, skipCovers: true }, 100, 'test')
    assert.equal(meta.common.title, '回退成功')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
