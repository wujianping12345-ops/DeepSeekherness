import type { Box, ImportedImage, Keyframe, SopStep } from './types'
import { createId } from './storage'

export const MAX_TOTAL = 100

/** 每次运行（「开始第一轮标注」或单次「补抽」）的成本上限（元） */
export const COST_CAP_CNY = 5

/** 固定换算率（人民币 / 美元），仅用于估算成本上限 */
const CNY_PER_USD = 7.2

/**
 * DeepSeek 官方定价（美元 / 1M tokens，峰值价，用于保守估算，保证不超过成本上限）。
 * 参见 https://api-docs.deepseek.com/quick_start/pricing/
 */
interface ModelPrice {
  inputPerM: number
  outputPerM: number
}

const MODEL_PRICES: Record<string, ModelPrice> = {
  // 视觉模型（支持图片输入）
  'deepseek-flash': { inputPerM: 0.3, outputPerM: 1.2 },
  'deepseek-v4-flash': { inputPerM: 0.3, outputPerM: 1.2 },
  'deepseek-v4-flash-vision-exp': { inputPerM: 0.3, outputPerM: 1.2 },
  // 文本/推理模型与旧模型名：按高价保守估算
  'deepseek-v4-pro': { inputPerM: 1.32, outputPerM: 3.96 },
  'deepseek-chat': { inputPerM: 1.32, outputPerM: 3.96 },
  'deepseek-reasoner': { inputPerM: 1.32, outputPerM: 3.96 },
}
const FALLBACK_PRICE: ModelPrice = { inputPerM: 1.32, outputPerM: 3.96 }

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

/** 归一化目标框（0..1，相对整图宽高） */
export interface NormalizedBox {
  x: number
  y: number
  w: number
  h: number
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
  /** 模型返回的目标框（归一化）；缺失表示模型未输出框 */
  boxes?: NormalizedBox[]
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

/** 候选抽取：关键帧 + 图片，按局部人工框/SOP/运动排序 */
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

/** 本次运行的成本跟踪器（每次运行 5 元上限） */
export class CostTracker {
  private spent = 0
  readonly budgetCny: number

  constructor(budgetCny: number = COST_CAP_CNY) {
    this.budgetCny = budgetCny
  }

  get spentCny(): number {
    return this.spent
  }

  get remainingCny(): number {
    return Math.max(0, this.budgetCny - this.spent)
  }

  get reachedCap(): boolean {
    return this.spent >= this.budgetCny
  }

  /** 累计一次模型调用的成本（按峰值价保守估算） */
  add(model: string, promptTokens: number, completionTokens: number): void {
    const p = MODEL_PRICES[model] ?? FALLBACK_PRICE
    const usd = (promptTokens * p.inputPerM + completionTokens * p.outputPerM) / 1e6
    this.spent += usd * CNY_PER_USD
  }
}

interface ChatUsage {
  promptTokens: number
  completionTokens: number
}

/** 底层 Chat Completions 调用（OpenAI 兼容格式，支持图片输入） */
async function chatCompletion(
  baseUrl: string,
  model: string,
  apiKey: string,
  messages: unknown[],
  opts?: { maxTokens?: number; jsonMode?: boolean; signal?: AbortSignal },
): Promise<{ content: string; usage: ChatUsage }> {
  const url = baseUrl.replace(/\/+$/, '') + '/chat/completions'
  const body: Record<string, unknown> = {
    model,
    messages,
    ...(opts?.maxTokens != null ? { max_tokens: opts.maxTokens } : {}),
    ...(opts?.jsonMode ? { response_format: { type: 'json_object' } } : {}),
  }
  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      ...(opts?.signal ? { signal: opts.signal } : {}),
    })
  } catch (e) {
    if (opts?.signal?.aborted) throw new DOMException('已取消', 'AbortError')
    throw new Error(`网络请求失败：${(e as Error).message}`)
  }
  if (!res.ok) {
    let detail = ''
    try {
      detail = (await res.text()).slice(0, 300)
    } catch {
      /* ignore */
    }
    throw new Error(`DeepSeek 请求失败（HTTP ${res.status}）：${detail || '无更多信息'}`)
  }
  const data = (await res.json()) as {
    choices?: { message?: { content?: string | unknown[] } }[]
    usage?: { prompt_tokens?: number; completion_tokens?: number }
  }
  const raw = data.choices?.[0]?.message?.content ?? ''
  const content = typeof raw === 'string' ? raw : JSON.stringify(raw)
  const usage = data.usage ?? {}
  return {
    content,
    usage: {
      promptTokens: Number(usage.prompt_tokens) || 0,
      completionTokens: Number(usage.completion_tokens) || 0,
    },
  }
}

/** 测试连接：发一次最小请求验证 Key/URL/模型 */
export async function testDeepSeekConnection(
  baseUrl: string,
  model: string,
  apiKey: string,
): Promise<{ ok: boolean; message: string; spentCny: number }> {
  const tracker = new CostTracker()
  try {
    const res = await chatCompletion(
      baseUrl,
      model,
      apiKey,
      [{ role: 'user', content: 'ping' }],
      { maxTokens: 1 },
    )
    tracker.add(model, res.usage.promptTokens, res.usage.completionTokens)
    return { ok: true, message: '连接成功', spentCny: tracker.spentCny }
  } catch (e) {
    return { ok: false, message: (e as Error).message, spentCny: 0 }
  }
}

/** 解析分类 + 目标框 JSON：{"class":"类别","boxes":[{"x":0.1,"y":0.2,"w":0.3,"h":0.4}]} */
function parseClassifyJson(content: string): { cls: string | null; boxes: NormalizedBox[] } {
  const empty = { cls: null, boxes: [] as NormalizedBox[] }
  try {
    const m = content.match(/\{[\s\S]*\}/)
    if (!m) return empty
    const obj = JSON.parse(m[0]) as { class?: unknown; boxes?: unknown }
    const cls =
      obj && typeof obj.class === 'string' && obj.class.trim() ? obj.class.trim() : null
    const boxes: NormalizedBox[] = []
    if (Array.isArray(obj?.boxes)) {
      for (const raw of obj.boxes as unknown[]) {
        const b = raw as { x?: unknown; y?: unknown; w?: unknown; h?: unknown }
        const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN)
        const x = num(b?.x)
        const y = num(b?.y)
        const w = num(b?.w)
        const h = num(b?.h)
        if ([x, y, w, h].some(Number.isNaN)) continue
        // 归一化坐标钳制到 0..1，过滤退化框
        const clamped = {
          x: Math.max(0, Math.min(1, x)),
          y: Math.max(0, Math.min(1, y)),
          w: Math.max(0, Math.min(1, w)),
          h: Math.max(0, Math.min(1, h)),
        }
        if (clamped.w <= 0 || clamped.h <= 0) continue
        if (clamped.x + clamped.w > 1.001 || clamped.y + clamped.h > 1.001) continue
        boxes.push(clamped)
      }
    }
    return { cls, boxes }
  } catch {
    return empty
  }
}

/** 把一张图片（object URL / 元素）缩放到 JPEG data URL，控制请求体积与成本 */
function toJpegDataUrl(
  source: HTMLImageElement | HTMLVideoElement,
  maxDim = 1024,
  quality = 0.85,
): string {
  let w = 0
  let h = 0
  if (source instanceof HTMLImageElement) {
    w = source.naturalWidth
    h = source.naturalHeight
  } else {
    w = source.videoWidth
    h = source.videoHeight
  }
  if (w === 0 || h === 0) throw new Error('无法获取图像尺寸')
  const scale = Math.min(1, maxDim / Math.max(w, h))
  const cw = Math.max(1, Math.round(w * scale))
  const ch = Math.max(1, Math.round(h * scale))
  const canvas = document.createElement('canvas')
  canvas.width = cw
  canvas.height = ch
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('无法创建画布')
  ctx.drawImage(source, 0, 0, cw, ch)
  return canvas.toDataURL('image/jpeg', quality)
}

/** 通过 object URL 加载图片并转成 JPEG data URL */
export async function imageUrlToJpegDataUrl(url: string, maxDim = 1024): Promise<string> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('图片加载失败'))
    el.src = url
  })
  return toJpegDataUrl(img, maxDim)
}

/** 把视频定位到指定时间并抽取该帧为 JPEG data URL */
export async function videoFrameToJpegDataUrl(
  video: HTMLVideoElement,
  time: number,
  maxDim = 1024,
): Promise<string> {
  if (video.videoWidth === 0 || video.videoHeight === 0) throw new Error('视频未就绪')
  const target = Math.max(0, Math.min(time, video.duration || time))
  await new Promise<void>((resolve, reject) => {
    let done = false
    let timer = 0
    const finish = (err?: Error) => {
      if (done) return
      done = true
      window.clearTimeout(timer)
      video.removeEventListener('seeked', onSeeked)
      video.removeEventListener('error', onError)
      if (err) reject(err)
      else resolve()
    }
    const onSeeked = () => finish()
    const onError = () => finish(new Error('视频定位失败'))
    video.addEventListener('seeked', onSeeked)
    video.addEventListener('error', onError)
    timer = window.setTimeout(() => finish(), 3000)
    if (Math.abs(video.currentTime - target) < 0.001) {
      finish()
      return
    }
    try {
      video.currentTime = target
    } catch (e) {
      finish(e as Error)
    }
  })
  return toJpegDataUrl(video, maxDim)
}

/** 单帧分类：把画面发给视觉模型，返回类别 + 归一化目标框（不属于列表或失败返回 null） */
async function classifyFrame(
  baseUrl: string,
  model: string,
  apiKey: string,
  dataUrl: string,
  classes: string[],
  sops: string[],
  signal?: AbortSignal,
): Promise<{ cls: string | null; boxes: NormalizedBox[]; usage: ChatUsage }> {
  const system =
    '你是工业视频质检标注助手。根据画面内容判断该帧属于哪个 SOP 步骤类别，并给出目标对象的边界框。' +
    '只输出 JSON：{"class":"<类别>","boxes":[{"x":0.1,"y":0.2,"w":0.3,"h":0.4}]}。' +
    'class 必须从给定列表中选择，若都不匹配输出 {"class":null,"boxes":[]}，不得自造类别。' +
    'boxes 为归一化坐标（0~1，相对整图宽高），x/y 为左上角、w/h 为宽高；同一帧可有多个目标框。'
  const userText = [
    `候选类别：${classes.length ? classes.join('、') : '（无）'}`,
    `SOP 步骤：${sops.length ? sops.join('；') : '（无）'}`,
    '请判断下面这张画面属于哪个类别，标出目标对象边界框，并只输出 JSON。',
  ].join('\n')
  const messages = [
    { role: 'system', content: system },
    {
      role: 'user',
      content: [
        { type: 'text', text: userText },
        { type: 'image_url', image_url: { url: dataUrl } },
      ],
    },
  ]
  const res = await chatCompletion(baseUrl, model, apiKey, messages, {
    jsonMode: true,
    maxTokens: 512,
    signal,
  })
  const parsed = parseClassifyJson(res.content)
  const cls = parsed.cls && classes.includes(parsed.cls) ? parsed.cls : null
  return { cls, boxes: cls ? parsed.boxes : [], usage: res.usage }
}

export interface RunAnnotationOptions {
  baseUrl: string
  model: string
  apiKey: string
  classes: string[]
  plan: ClassPlan[]
  sops: string[]
  /** 为候选获取 JPEG data URL（图片或视频帧），返回 null 表示无法获取画面 */
  getFrame: (cand: Candidate) => Promise<string | null>
  onProgress?: (info: { processed: number; total: number; spentCny: number }) => void
  /** 取消信号：用户点「停止」时中止本轮标注 */
  signal?: AbortSignal
}

export interface RunAnnotationResult {
  candidates: Candidate[]
  progress: Map<string, ProgressEntry>
  calls: number
  spentCny: number
  reachedCap: boolean
  skippedNoFrame: number
  aborted: boolean
}

/** 执行第一轮标注（真实调用）：逐候选调视觉模型，达到目标、成本上限或取消信号即提前结束 */
export async function runAnnotation(
  cands: Candidate[],
  opts: RunAnnotationOptions,
): Promise<RunAnnotationResult> {
  const { baseUrl, model, apiKey, classes, plan, sops, getFrame, onProgress, signal } = opts
  const tracker = new CostTracker()
  const target = new Map(plan.map((p) => [p.className, Math.max(0, p.target)]))
  const remaining = new Map(plan.map((p) => [p.className, Math.max(0, p.target)]))
  const got = new Map(classes.map((c) => [c, 0]))
  const activeClasses = plan.filter((p) => p.target > 0).map((p) => p.className)

  const result: Candidate[] = []
  let calls = 0
  let skippedNoFrame = 0
  let aborted = false

  for (let i = 0; i < cands.length; i++) {
    const c = cands[i]
    if (signal?.aborted) {
      aborted = true
      break
    }
    if (activeClasses.every((k) => (remaining.get(k) ?? 0) <= 0)) break
    if (tracker.reachedCap) break

    let cls: string | null = null
    let boxes: NormalizedBox[] = []
    let frame: string | null = null
    try {
      frame = await getFrame(c)
    } catch {
      frame = null
    }

    if (frame) {
      try {
        // 调用失败（如 401 / 网络错误）直接抛出，由调用方展示错误并中止，避免逐候选空跑
        const res = await classifyFrame(baseUrl, model, apiKey, frame, classes, sops, signal)
        calls++
        tracker.add(model, res.usage.promptTokens, res.usage.completionTokens)
        cls = res.cls
        boxes = res.boxes
      } catch (e) {
        if (signal?.aborted) {
          aborted = true
          break
        }
        throw e
      }
    } else {
      skippedNoFrame++
    }

    const entry: Candidate = { ...c, resultClass: cls, ...(boxes.length > 0 ? { boxes } : {}) }
    if (cls && remaining.has(cls)) {
      const r = remaining.get(cls) ?? 0
      if (r > 0) {
        remaining.set(cls, r - 1)
        got.set(cls, (got.get(cls) ?? 0) + 1)
      }
    }
    result.push(entry)
    onProgress?.({ processed: i + 1, total: cands.length, spentCny: tracker.spentCny })
  }

  const progress = new Map<string, ProgressEntry>()
  for (const c of classes) {
    progress.set(c, { target: target.get(c) ?? 0, got: got.get(c) ?? 0 })
  }

  return {
    candidates: result,
    progress,
    calls,
    spentCny: tracker.spentCny,
    reachedCap: tracker.reachedCap,
    skippedNoFrame,
    aborted,
  }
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
