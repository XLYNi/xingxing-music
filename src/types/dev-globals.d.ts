/*
 * 开发探针挂在 window 上的句柄。
 *
 * 这些字段只在 import.meta.env.DEV 分支读写，生产构建不会执行；集中声明可以
 * 避免每个 hook 各自用 any 强转，也让 checkJs 能继续检查 call site 的拼写。
 */
export {}

declare global {
  interface Window {
    __psSlow?: number
    __psDur?: number
    __psT0?: number
    __psGeo?: unknown
    __psG?: unknown
    __psStop?: unknown
    __psPaint?: unknown
    __stageShot?: unknown
    __stageFrameOf?: unknown
    __stagePaint?: unknown
    __stageT?: number
  }
}
