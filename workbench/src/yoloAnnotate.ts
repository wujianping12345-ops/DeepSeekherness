import type { Keyframe } from './types'
import { createId } from './storage'

export const MAX_TOTAL_YOLO = 500
export const DEFAULT_FPS = 30

export interface YoloParams {
  modelFile: string
  classesFile: string
  scanStep: number
  confidence: number
  nmsIoU: number
}

export interface Detection {
  classId: number
  className: string
  confidence: number
  x: number
  y: number
  w: number
  h: number
}

export interface YoloFrame {
  id: string
  frameIndex: number
  time: number
  detections: Detection[]
  selected: boolean
}

export interface ClassPlan {
  className: string
  target: number
}

export interface ProgressEntry {
  target: number
  got: number
}

/** 解析训练类别 TXT（每行一个类别，按 ID 即行号） */
export function parseClassesTxt(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
}

/** 生成扫描时间点：0 到 maxTime，步长 step/fps 秒 */
export function scanTimes(maxTime: number, step: number, fps = DEFAULT_FPS): number[] {
  if (maxTime <= 0 || step <= 0) return []
  const dt = step / fps
  const out: number[] = []
  for (let t = 0; t <= maxTime + 1e-9; t += dt) out.push(Math.round(t * 1000) / 1000)
  return out
}

/** 模拟检测：确定性生成每帧 1–3 个框（类别/置信度/位置由 frameIndex 决定） */
export function mockDetect(frameIndex: number, classes: string[]): Detection[] {
  if (classes.length === 0) return []
  const count = 1 + (frameIndex % 3)
  const dets: Detection[] = []
  for (let i = 0; i < count; i++) {
    const ci = (frameIndex + i) % classes.length
    const conf = Math.round((0.4 + ((frameIndex * 7 + i * 13) % 50) / 100) * 100) / 100
    const x = ((frameIndex * 11 + i * 17) % 70) / 100
    const y = ((frameIndex * 5 + i * 19) % 70) / 100
    const w = 0.15 + ((i * 7) % 30) / 100
    const h = 0.15 + ((i * 11) % 30) / 100
    dets.push({ classId: ci, className: classes[ci], confidence: conf, x, y, w, h })
  }
  return dets
}

/** 按置信度过滤 */
export function filterByConfidence(dets: Detection[], confidence: number): Detection[] {
  return dets.filter((d) => d.confidence >= confidence)
}

/** 两框 IoU */
export function iou(a: Detection, b: Detection): number {
  const ax1 = a.x
  const ay1 = a.y
  const ax2 = a.x + a.w
  const ay2 = a.y + a.h
  const bx1 = b.x
  const by1 = b.y
  const bx2 = b.x + b.w
  const by2 = b.y + b.h
  const ix = Math.max(0, Math.min(ax2, bx2) - Math.max(ax1, bx1))
  const iy = Math.max(0, Math.min(ay2, by2) - Math.max(ay1, by1))
  const inter = ix * iy
  const union = a.w * a.h + b.w * b.h - inter
  return union <= 0 ? 0 : inter / union
}

/** 非极大值抑制：按置信度降序，抑制 IoU 超过阈值的框 */
export function applyNms(dets: Detection[], iouThresh: number): Detection[] {
  const sorted = [...dets].sort((a, b) => b.confidence - a.confidence)
  const out: Detection[] = []
  for (const d of sorted) {
    if (!out.some((o) => iou(o, d) > iouThresh)) out.push(d)
  }
  return out
}

/** 跳过已有示范附近帧：时间差 < eps 的扫描点被过滤 */
export function filterNearExamples(times: number[], exampleTimes: number[], eps: number): number[] {
  return times.filter((t) => exampleTimes.every((et) => Math.abs(t - et) >= eps))
}

/** 运行全量 YOLO（模拟）：扫描 → 检测 → 置信度过滤 → NMS → 按类计数 → 同帧多类框 */
export async function runYolo(
  keyframes: Keyframe[],
  classes: string[],
  plan: ClassPlan[],
  params: YoloParams,
  opts?: { signal?: AbortSignal },
): Promise<{ frames: YoloFrame[]; progress: Map<string, ProgressEntry>; totalDetections: number; aborted: boolean }> {
  const signal = opts?.signal
  const maxTime = keyframes.length > 0 ? Math.max(...keyframes.map((k) => k.time)) : 10
  const times = scanTimes(maxTime, params.scanStep, DEFAULT_FPS)
  const exampleTimes = keyframes.map((k) => k.time)
  const kept = filterNearExamples(times, exampleTimes, (2 * params.scanStep) / DEFAULT_FPS)

  const target = new Map(plan.map((p) => [p.className, Math.max(0, p.target)]))
  const got = new Map(classes.map((c) => [c, 0]))

  const frames: YoloFrame[] = []
  let totalDetections = 0
  let aborted = false

  for (let i = 0; i < kept.length; i++) {
    if (signal?.aborted) {
      aborted = true
      break
    }
    const t = kept[i]
    const dets = mockDetect(i + 1, classes)
    const filtered = filterByConfidence(dets, params.confidence)
    const nmsed = applyNms(filtered, params.nmsIoU)
    const keptDets = nmsed.filter((d) => {
      const r = target.get(d.className)
      if (r === undefined) return false
      return (got.get(d.className) ?? 0) < r
    })
    for (const d of keptDets) {
      got.set(d.className, (got.get(d.className) ?? 0) + 1)
      totalDetections++
    }
    if (keptDets.length > 0) {
      frames.push({ id: createId(), frameIndex: i + 1, time: t, detections: keptDets, selected: true })
    }
    // 让出事件循环，使「停止」按钮能及时响应
    await new Promise((r) => setTimeout(r, 0))
  }

  const progress = new Map<string, ProgressEntry>()
  for (const c of classes) {
    progress.set(c, { target: target.get(c) ?? 0, got: got.get(c) ?? 0 })
  }

  return { frames, progress, totalDetections, aborted }
}

/** 帧时间 → JPG 文件名（与第 2 阶段一致：MM_SS.jpg） */
export function yoloFrameFilename(time: number): string {
  const tenth = Math.round(time * 10) / 10
  const m = Math.floor(tenth / 60)
  const s = tenth % 60
  const fmt = (n: number) => String(n).padStart(2, '0')
  const secStr = Number.isInteger(s) ? fmt(Math.round(s)) : `${fmt(Math.floor(s))}.${Math.round((s - Math.floor(s)) * 10)}`
  return `${fmt(m)}_${secStr}.jpg`
}
