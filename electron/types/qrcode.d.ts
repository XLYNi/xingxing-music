// qrcode 没有随包类型声明，这里只声明主进程实际用到的 toDataURL。
declare module 'qrcode' {
  export function toDataURL(text: string, options?: Record<string, unknown>): Promise<string>
}
