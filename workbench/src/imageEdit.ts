import type { SopStep } from './types'

/** 类别选项排序：优先 SOP 步骤文本、已有类别、历史类别，再补导入类别，去重 */
export function buildClassOptions(
  sops: SopStep[],
  classes: string[],
  history: string[],
  importLabels: string[],
): string[] {
  const sopTexts = sops.map((s) => s.text.trim()).filter(Boolean)
  const seen = new Set<string>()
  const out: string[] = []
  for (const c of [...sopTexts, ...classes, ...history, ...importLabels]) {
    if (c && !seen.has(c)) {
      seen.add(c)
      out.push(c)
    }
  }
  return out
}

/** 将框坐标钳制到 [0,1]，负宽高取反 */
export function clampBox(b: { x: number; y: number; w: number; h: number }): {
  x: number
  y: number
  w: number
  h: number
} {
  let { x, y, w, h } = b
  if (w < 0) {
    x += w
    w = -w
  }
  if (h < 0) {
    y += h
    h = -h
  }
  x = Math.max(0, Math.min(1, x))
  y = Math.max(0, Math.min(1, y))
  w = Math.max(0, Math.min(1 - x, w))
  h = Math.max(0, Math.min(1 - y, h))
  return { x, y, w, h }
}
