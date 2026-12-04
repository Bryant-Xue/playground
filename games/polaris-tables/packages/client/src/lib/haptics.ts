/** 轻触觉反馈（支持的设备上） */
export function buzz(ms: number | number[] = 12): void {
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* 忽略 */
  }
}
