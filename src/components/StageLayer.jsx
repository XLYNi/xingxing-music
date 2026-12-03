/**
 * 舞台页形变层
 *
 * 影子、鼓包、描边和面板是同一块玻璃的四个部分：必须由同一个条件一起挂载、
 * 一起卸载，动画与 role=dialog 的生命周期才不会错位。
 */
/**
 * @typedef {Object} StageLayerProps
 * @property {boolean} open
 * @property {import('react').CSSProperties} [stageOriginStyle]
 * @property {import('react').Ref<SVGPathElement>} shSheetRef
 * @property {import('react').Ref<HTMLDivElement>} blobWrapRef
 * @property {import('react').Ref<HTMLDivElement>} blobRef
 * @property {import('react').Ref<SVGPathElement>} rimRef
 * @property {import('react').Ref<SVGPathElement>} archRimRef
 * @property {import('react').Ref<SVGPathElement>} sRimRef
 * @property {boolean} stageClosing
 * @property {import('react').Ref<HTMLDivElement>} sheetRef
 * @property {(event: import('react').WheelEvent<HTMLDivElement>) => void} onStageWheel
 * @property {(event: import('react').TouchEvent<HTMLDivElement>) => void} onStageTouchStart
 * @property {(event: import('react').TouchEvent<HTMLDivElement>) => void} onStageTouchEnd
 * @property {import('react').ReactNode} children
 */

/** @param {StageLayerProps} props */
export default function StageLayer({
  open,
  stageOriginStyle,
  shSheetRef,
  blobWrapRef,
  blobRef,
  rimRef,
  archRimRef,
  sRimRef,
  stageClosing,
  sheetRef,
  onStageWheel,
  onStageTouchStart,
  onStageTouchEnd,
  children,
}) {
  if (!open) return null
  return (
    <>
      <svg className="stage-shadow" style={stageOriginStyle} aria-hidden="true">
        <path ref={shSheetRef} className="sh-sheet" d="" />
      </svg>
      {/* 播放详情：条的轮廓被拽出去、抽细、拽断，断下来那块长成整屏；点封面/收起/Esc/下划收起 */}
      <div className="stage-blob" style={stageOriginStyle} ref={blobWrapRef} aria-hidden="true">
        {/* 和浮层是同一块料：鼓起来的那块就是面板的材料被挤出来 */}
        <div className="stage-blob-body" ref={blobRef} />
      </div>
      <svg className="stage-bar-rim" style={stageOriginStyle} aria-hidden="true">
        {/* 条的一整圈边：圆头上弧那段改道成鼓包，边线和形状是同一条路径 */}
        <path ref={rimRef} d="" />
        {/* 鼓出来那段再压一道更亮的边：玻璃只有“边”最亮 */}
        <path ref={archRimRef} d="" className="stage-arch-rim" />
        {/* 种子自己的边：断开后它带一条，长大时淡掉 */}
        <path ref={sRimRef} d="" className="stage-drop-rim" />
      </svg>
      <div
        className={`stage-sheet${stageClosing ? ' is-closing' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="正在播放"
        ref={sheetRef}
        style={stageOriginStyle}
        onWheel={onStageWheel}
        onTouchStart={onStageTouchStart}
        onTouchEnd={onStageTouchEnd}
      >
        {children}
      </div>
    </>
  )
}
