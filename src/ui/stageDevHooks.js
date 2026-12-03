/*
 * 只给形状调试用的探针，与动画 hook 分离。
 * 打包时 import.meta.env.DEV 为 false，install 返回空清理，
 * pinnedStageTime 原样透传；生产代码不读写 window.__stageT 等全局。
 */

/** @typedef {Window & { __stageFrameOf?: (t: number) => unknown, __stagePaint?: (t: number) => unknown, __stageT?: number }} StageDevWindow */

/**
 * @param {{ frameOf: (t: number) => unknown, paint: (t: number) => unknown }} hooks
 */
export function installStageDevHooks({ frameOf, paint }) {
  if (!import.meta.env.DEV) return () => {}
  const w = /** @type {StageDevWindow} */ (window)
  w.__stageFrameOf = frameOf
  /* 钉帧钩子必须同时写 __stageT，否则下一拍 rAF 立刻用真实进度覆盖，钉帧白钉。 */
  w.__stagePaint = (/** @type {number} */ t) => {
    w.__stageT = t
    return paint(t)
  }
  return () => {
    delete w.__stagePaint
    delete w.__stageFrameOf
    delete w.__stageT
  }
}

/* live 循环每帧调用：dev 下若被 __stagePaint 钉住就用钉住的时间点。 */
/** @param {number} fallback @returns {number} */
export function pinnedStageTime(fallback) {
  if (!import.meta.env.DEV) return fallback
  const w = /** @type {StageDevWindow} */ (window)
  return typeof w.__stageT === 'number' ? w.__stageT : fallback
}
