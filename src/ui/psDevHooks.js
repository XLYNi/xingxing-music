/* 取帧用的两个 dev 钩子，只在 dev 构建里挂上（生产构建里摇树掉）。`__psStop` 停掉 rAF；`__psPaint(t)` 把某一刻的形状直接钉上去。 */
/** @param {{ paint: (t: number) => void, stop: () => void }} hooks */
export function installPsDevHooks({ paint, stop }) {
  window.__psStop = stop
  window.__psPaint = paint
}
