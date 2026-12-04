/** 将秒数格式化为 m:ss 或 h:mm:ss */
export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0
  const total = Math.floor(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`
}

/** 关键帧时间，精确到 0.1 秒 */
export function formatTimeTenths(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0
  const tenth = Math.round(seconds * 10) / 10
  const whole = Math.floor(tenth)
  const frac = Math.round((tenth - whole) * 10)
  return `${formatTime(whole)}.${frac}`
}

export function moveItem<T>(arr: T[], from: number, to: number): T[] {
  const next = [...arr]
  if (from < 0 || from >= next.length || to < 0 || to >= next.length) return next
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

export function downloadText(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
