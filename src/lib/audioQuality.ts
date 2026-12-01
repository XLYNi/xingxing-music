// 各在线音源自己的官方音质档位。这里不做跨平台统一映射：QQ 音乐用「标准 / 高品质 / 无损」，网易云用「标准 / 较高 / 极高 / 无损」，落雪聚合用统一的「标准 / 高品质 /
// 无损」（由主进程映射到各平台引擎档位），汽水音乐车机接口已在 SVIP 账号下实测可取到 high，但无损仍不可用。
export type AudioSource = 'qq' | 'netease' | 'qishui' | 'lx'
export type AudioQuality = string
export interface AudioQualityOption {
  value: AudioQuality
  label: string
}
export type AudioQualityBySource = Record<AudioSource, AudioQuality>

export const AUDIO_QUALITY_OPTIONS: Record<AudioSource, readonly AudioQualityOption[]> = {
  qq: [
    { value: 'standard', label: '标准' },
    { value: 'high', label: '高品质' },
    { value: 'lossless', label: '无损' },
  ],
  netease: [
    { value: 'standard', label: '标准' },
    { value: 'higher', label: '较高' },
    { value: 'exhigh', label: '极高' },
    { value: 'lossless', label: '无损' },
  ],
  lx: [
    { value: 'standard', label: '标准' },
    { value: 'high', label: '高品质' },
    { value: 'lossless', label: '无损' },
  ],
  qishui: [
    { value: 'standard', label: '标准' },
    { value: 'high', label: '高品质' },
  ],
}

export const AUDIO_QUALITY_SOURCES: readonly AudioSource[] = ['qq', 'netease', 'lx', 'qishui']

export const AUDIO_QUALITY_SOURCE_NAMES: Record<AudioSource, string> = {
  qq: 'QQ 音乐',
  netease: '网易云音乐',
  lx: '落雪聚合',
  qishui: '汽水音乐',
}

// 控制栏位置很窄，只放各平台自己的短标签：QQ 的 HQ / SQ 是官方写法，网易云的档位名本来就是两字，汽水高品质也标 HQ。设置页仍显示完整名称。
const SHORT_LABELS: Partial<Record<AudioSource, Record<AudioQuality, string>>> = {
  qq: { standard: '标准', high: 'HQ', lossless: 'SQ' },
  lx: { high: '320k', lossless: 'FLAC' },
  qishui: { high: 'HQ' },
}

export function audioQualityLabel(source: AudioSource, value: AudioQuality, { short = false } = {}): string {
  const option = AUDIO_QUALITY_OPTIONS[source]?.find((item) => item.value === value)
  if (!option) return ''
  if (!short) return option.label
  return SHORT_LABELS[source]?.[value] || option.label
}

// 音质菜单里每档实际文件体积。拿不到就是破折号，不按码率乘时长估算：有的源会把 128k 的流当"无损"给回来，估出来的数字反而更误导。
export function formatFileSize(bytes?: number | null): string {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n <= 0) return '—'
  const mb = n / 1024 / 1024
  if (mb >= 100) return `${Math.round(mb)} MB`
  if (mb >= 1) return `${mb.toFixed(1)} MB`
  return `${Math.max(1, Math.round(n / 1024))} KB`
}

// 默认音质：QQ 标准、网易云极高、落雪聚合标准、汽水标准。
export const DEFAULT_AUDIO_QUALITY: AudioQualityBySource = {
  qq: 'standard',
  netease: 'exhigh',
  lx: 'standard',
  qishui: 'standard',
}

export function normalizeAudioQuality(value: unknown): AudioQualityBySource {
  const input: Partial<AudioQualityBySource> =
    value && typeof value === 'object' ? (value as Partial<AudioQualityBySource>) : {}
  const out = {} as AudioQualityBySource
  let changed = false
  for (const source of AUDIO_QUALITY_SOURCES) {
    const options = AUDIO_QUALITY_OPTIONS[source]
    const fallback = DEFAULT_AUDIO_QUALITY[source]
    const candidate = input[source]
    out[source] = options.some((option) => option.value === candidate)
      ? (candidate as AudioQuality)
      : fallback
    if (out[source] !== candidate) changed = true
  }
  // 值未变时复用入参，避免每次调用都制造新引用触发下游重渲染。
  return changed ? out : (input as AudioQualityBySource)
}
