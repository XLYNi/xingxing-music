/**
 * 播放设置弹层
 *
 * 倍速、睡眠定时和均衡器共用播放条下方的一个玻璃口袋。口袋形状由 PlayerBar
 * 的形变 hook 计算，三条 SVG 路径与 blob 由外部 ref 传入，组件只负责内容。
 */
import ModalMask from './ModalMask.jsx'
import SleepCountdown from './SleepCountdown.jsx'
import SegLiquid from '../ui/SegLiquid.jsx'
import LiquidSlider from '../ui/LiquidSlider.jsx'

const EQ_BANDS = ['low', 'mid', 'high']
const EQ_LABELS = { low: '低音', mid: '中音', high: '高音' }

/**
 * @typedef {Object} PlayerSettingsPopoverProps
 * @property {boolean} open
 * @property {() => void} close
 * @property {number} playbackRate
 * @property {(value: number) => void} changePlaybackRate
 * @property {number} sleepMinutes
 * @property {(value: number) => void} setSleepMinutes
 * @property {import('react').MutableRefObject<number>} [sleepEndRef]
 * @property {boolean} eqOn
 * @property {() => void} toggleEq
 * @property {Record<string, number>} eqBands
 * @property {(band: string, value: number) => void} setEqGain
 * @property {import('react').RefObject<HTMLDivElement | null>} [psBlobRef]
 * @property {import('react').RefObject<HTMLDivElement | null>} [psBlobBodyRef]
 * @property {import('react').RefObject<SVGPathElement | null>} [psRimBaseRef]
 * @property {import('react').RefObject<SVGPathElement | null>} [psRimRef]
 * @property {import('react').RefObject<SVGPathElement | null>} [psDropRef]
 * @property {import('react').RefObject<HTMLDivElement | null>} [psPopRef]
 */

/** @param {PlayerSettingsPopoverProps} props */
export default function PlayerSettingsPopover({
  open,
  close,
  playbackRate,
  changePlaybackRate,
  sleepMinutes,
  setSleepMinutes,
  sleepEndRef,
  eqOn,
  toggleEq,
  eqBands,
  setEqGain,
  psBlobRef,
  psBlobBodyRef,
  psRimBaseRef,
  psRimRef,
  psDropRef,
  psPopRef,
}) {
  if (!open) return null
  return (
    <>
      <ModalMask className="ctx-mask ps-mask" onClose={close} />
      {/* 鼓包那块料：条自己的那层薄膜，被 clip 成口袋的形状（和封面页那边同一套） */}
      <div className="ps-blob" ref={psBlobRef} aria-hidden="true">
        <div className="ps-blob-body" ref={psBlobBodyRef} />
      </div>
      {/* 条的一整圈边 + 水珠自己的边，都由 SVG 描出来；口袋那段就是条轮廓的一段 */}
      <svg className="ps-rim" aria-hidden="true">
        <path ref={psRimBaseRef} d="" />
        <path ref={psRimRef} d="" />
        <path ref={psDropRef} d="" className="ps-drop-rim" />
      </svg>
      <div ref={psPopRef} className="player-settings-pop" tabIndex={-1}>
        <div className="ps-inner">
          {/* 标题与关闭按钮让弹层可以自主关闭，不必只依赖点遮罩。 */}
          <div className="ps-head">
            <h3>播放设置</h3>
            <button type="button" className="modal-close" onClick={close} aria-label="关闭播放设置">
              ×
            </button>
          </div>
          <div className="ps-row">
            <span className="ps-label">播放速度</span>
            <SegLiquid
              value={playbackRate}
              onChange={changePlaybackRate}
              items={[
                [0.5, '0.5×'],
                [0.75, '0.75×'],
                [1, '1×'],
                [1.25, '1.25×'],
                [1.5, '1.5×'],
                [2, '2×'],
              ]}
            />
          </div>
          <div className="ps-row">
            <span className="ps-label">睡眠定时</span>
            <SegLiquid
              value={sleepMinutes}
              onChange={setSleepMinutes}
              items={[
                [0, '关闭'],
                [15, '15分'],
                [30, '30分'],
                [45, '45分'],
                [60, '60分'],
              ]}
            />
            <SleepCountdown sleepEndRef={sleepEndRef} sleepMinutes={sleepMinutes} />
          </div>
          <div className="ps-row ps-eq">
            <span className="ps-label">均衡器</span>
            <button type="button" className={`ps-eq-switch ${eqOn ? 'on' : ''}`} onClick={toggleEq}>
              {eqOn ? '已开启' : '关闭'}
            </button>
            {EQ_BANDS.map((band) => (
              <label key={band} className="ps-eq-band">
                <span>{/** @type {Record<string, string>} */ (EQ_LABELS)[band]}</span>
                {/* 均衡器三条也是滑杆：和进度/音量同一套自绘件，
                    否则弹层里会出现三种不同的滑块（原生小圆点 + 两条自绘）。 */}
                <LiquidSlider
                  className="ps-eq-slider"
                  value={eqBands[band]}
                  min={-12}
                  max={12}
                  step={1}
                  onChange={(v) => setEqGain(band, v)}
                  ariaLabel={`${/** @type {Record<string, string>} */ (EQ_LABELS)[band]}增益`}
                  ariaValueText={`${eqBands[band] > 0 ? '+' : ''}${eqBands[band]} dB`}
                />
                <b>
                  {eqBands[band] > 0 ? '+' : ''}
                  {eqBands[band]}
                </b>
              </label>
            ))}
            <span className="ps-hint">
              在线音源会先检测跨域许可；支持时可直接开启，无法跨域的音源会自动关闭均衡器并继续正常播放。
            </span>
          </div>
        </div>
      </div>
    </>
  )
}
