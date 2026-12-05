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

/** 从图片 URL 裁剪归一化框区域，返回 JPEG 缩略图 data URL */
export async function cropBoxRegion(
  url: string,
  box: { x: number; y: number; w: number; h: number },
  maxDim = 160,
): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('图片加载失败'))
    el.src = url
  })
  const clamped = clampBox(box)
  const sx = clamped.x * img.naturalWidth
  const sy = clamped.y * img.naturalHeight
  const sw = clamped.w * img.naturalWidth
  const sh = clamped.h * img.naturalHeight
  if (sw < 1 || sh < 1) throw new Error('裁剪区域过小')
  const scale = Math.min(1, maxDim / Math.max(sw, sh))
  const cw = Math.max(1, Math.round(sw * scale))
  const ch = Math.max(1, Math.round(sh * scale))
  const canvas = document.createElement('canvas')
  canvas.width = cw
  canvas.height = ch
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建画布')
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch)
  return canvas.toDataURL('image/jpeg', 0.85)
}
