import type { Box, ImportedImage, Keyframe, SopStep } from './types'
import { createId } from './storage'

export const MAX_TOTAL = 100
export const MAX_BATCHES = 2

export interface AiTaskSnapshot {
  id: string
  createdAt: number
  station: string
  sku: string
  sops: { text: string }[]
  keyframes: { time: number; note?: string }[]
  examples: { imageName: string; className: string }[]
  deliveryList: string[]
}

export interface ClassPlan {
  className: string
  target: number
}

export interface Candidate {
  id: string
  frameIndex: number
  time: number | null
  imageName: string | null
  imageId: string | null
  source: '关键帧' | '图片'
  nearManual: boolean
  sopOrder: number
  motion: number
  selected: boolean
  resultClass: string | null
}

export interface ProgressEntry {
  target: number
  got: number
}

/** 按类统计人工 VOC 框样本数量 */
export function classStats(images: ImportedImage[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const img of images) {
    for (const b of img.boxes ?? []) {
      m.set(b.label, (m.get(b.label) ?? 0) + 1)
    }
  }
  return m
}

/** 校验按类计划：0 跳过，合计上限 100 */
export function validatePlan(plans: ClassPlan[]): { total: number; error: string | null } {
  const total = plans.reduce((s, p) => s + Math.max(0, p.target), 0)
  if (total > MAX_TOTAL) return { total, error: `合计 ${total} 超过上限 ${MAX_TOTAL}` }
  return { total, error: null }
}

function mockMotion(t: number): number {
  const x = Math.sin(t * 1.7) * 0.5 + 0.5
  return Math.round(x * 100) / 100
}

/** 候选抽取（模拟 FFprobe/FFmpeg 跨时间抽候选）：关键帧 + 图片，按局部人工框/SOP/运动排序 */
export function extractCandidates(
  keyframes: Keyframe[],
  images: ImportedImage[],
  sops: SopStep[],
): Candidate[] {
  const cands: Candidate[] = []
  for (const kf of keyframes) {
    cands.push({
      id: createId(),
      frameIndex: 0,
      time: kf.time,
      imageName: null,
      imageId: null,
      source: '关键帧',
      nearManual: (kf.boxes?.length ?? 0) > 0,
      sopOrder: sops.findIndex((s) => s.id === kf.sopStepId),
      motion: mockMotion(kf.time),
      selected: true,
      resultClass: null,
    })
  }
  for (const img of images) {
    cands.push({
      id: createId(),
      frameIndex: 0,
      time: img.time,
      imageName: img.name,
      imageId: img.id,
      source: '图片',
      nearManual: (img.boxes?.length ?? 0) > 0,
      sopOrder: -1,
      motion: mockMotion(img.time ?? 0),
      selected: true,
      resultClass: null,
    })
  }
  cands.sort(
    (a, b) =>
      Number(b.nearManual) - Number(a.nearManual) ||
      (a.sopOrder < 0 ? 1 : a.sopOrder) - (b.sopOrder < 0 ? 1 : b.sopOrder) ||
      b.motion - a.motion ||
      (a.time ?? 0) - (b.time ?? 0),
  )
  cands.forEach((c, i) => {
    c.frameIndex = i + 1
  })
  return cands
}

/** 局部近重复过滤：时间差 < eps 秒时保留排序靠前者 */
export function filterNearDuplicates(cands: Candidate[], eps = 0.1): Candidate[] {
  const out: Candidate[] = []
  let last: Candidate | null = null
  for (const c of cands) {
    if (c.time === null) {
      out.push(c)
      continue
    }
    if (last && last.time !== null && Math.abs(c.time - last.time) < eps) continue
    out.push(c)
    last = c
  }
  return out
}

/** 分批（最多 2 批并行，模拟） */
export function splitBatches<T>(items: T[], maxBatches = MAX_BATCHES): T[][] {
  if (items.length === 0) return []
  const size = Math.ceil(items.length / maxBatches)
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** 模拟模型返回（按候选编号）：failFirst 时返回异常格式以触发重试 */
export function mockModelResponse(
  cands: { frameIndex: number }[],
  classes: string[],
  failFirst: boolean,
): string {
  if (failFirst) return '异常格式（缺少编号）'
  return cands.map((c) => `${c.frameIndex} ${classes[(c.frameIndex - 1) % classes.length]}`).join('\n')
}

/** 解析模型返回：编号 → 类别；格式异常返回 null */
export function parseModelResponse(text: string): Record<number, string> | null {
  const lines = text.trim().split('\n').filter(Boolean)
  if (lines.length === 0) return null
  const out: Record<number, string> = {}
  for (const line of lines) {
    const m = line.match(/^(\d+)\s+(\S+)$/)
    if (!m) return null
    out[Number(m[1])] = m[2]
  }
  return out
}

/** 执行标注（模拟）：分批调用、异常重试一次、达到目标提前结束、同帧可计入多类 */
export function runAnnotation(
  cands: Candidate[],
  classes: string[],
  plan: ClassPlan[],
): { candidates: Candidate[]; progress: Map<string, ProgressEntry>; calls: number } {
  const target = new Map(plan.map((p) => [p.className, Math.max(0, p.target)]))
  const remaining = new Map(plan.map((p) => [p.className, Math.max(0, p.target)]))
  const got = new Map(classes.map((c) => [c, 0]))
  const activeClasses = plan.filter((p) => p.target > 0).map((p) => p.className)

  const result: Candidate[] = []
  let calls = 0

  for (const batch of splitBatches(cands)) {
    if (activeClasses.every((c) => (remaining.get(c) ?? 0) <= 0)) break // 达到目标提前结束

    let parsed: Record<number, string> | null = null
    for (let attempt = 0; attempt < 2; attempt++) {
      calls++
      const failFirst = attempt === 0 && batch.length > 0 && batch[0].frameIndex % 3 === 0
      const text = mockModelResponse(batch, classes, failFirst)
      parsed = parseModelResponse(text)
      if (parsed) break
    }

    for (const c of batch) {
      const cls = parsed?.[c.frameIndex] ?? null
      const entry: Candidate = { ...c, resultClass: cls }
      if (cls && remaining.has(cls)) {
        const r = remaining.get(cls) ?? 0
        if (r > 0) {
          remaining.set(cls, r - 1)
          got.set(cls, (got.get(cls) ?? 0) + 1)
        }
      }
      result.push(entry)
    }
  }

  const progress = new Map<string, ProgressEntry>()
  for (const c of classes) {
    progress.set(c, { target: target.get(c) ?? 0, got: got.get(c) ?? 0 })
  }

  return { candidates: result, progress, calls }
}

/** 构建交付列表 */
export function buildDeliveryList(
  keyframes: Keyframe[],
  images: ImportedImage[],
  plan: ClassPlan[],
): string[] {
  const items = [
    `关键帧 ${keyframes.length} 个`,
    `图片 ${images.length} 张`,
    ...plan.filter((p) => p.target > 0).map((p) => `${p.className}：目标 ${p.target}`),
  ]
  return items
}

/** 复制人工审核任务快照 */
export function buildTaskSnapshot(
  station: string,
  sku: string,
  sops: SopStep[],
  keyframes: Keyframe[],
  images: ImportedImage[],
  plan: ClassPlan[],
): AiTaskSnapshot {
  const examples: { imageName: string; className: string }[] = []
  for (const img of images) {
    for (const b of img.boxes ?? []) {
      examples.push({ imageName: img.name, className: b.label })
    }
  }
  return {
    id: createId(),
    createdAt: Date.now(),
    station,
    sku,
    sops: sops.filter((s) => s.text.trim()).map((s) => ({ text: s.text.trim() })),
    keyframes: keyframes.map((k) => ({ time: k.time, ...(k.note ? { note: k.note } : {}) })),
    examples,
    deliveryList: buildDeliveryList(keyframes, images, plan),
  }
}

/** 供 UI 展示：把框归一化坐标格式化（x,y,w,h） */
export function formatBox(b: Box): string {
  return `${(b.x * 100).toFixed(0)},${(b.y * 100).toFixed(0)},${(b.w * 100).toFixed(0)},${(b.h * 100).toFixed(0)}`
}
