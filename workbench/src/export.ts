import type { Box, Keyframe } from './types'
import { createId } from './storage'

// File System Access API 最小类型声明
interface FsHandle {
  kind: 'file' | 'directory'
  name: string
}
interface FsFileHandle extends FsHandle {
  kind: 'file'
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>
}
interface FsDirectoryHandle extends FsHandle {
  kind: 'directory'
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FsDirectoryHandle>
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FsFileHandle>
}
interface WindowWithFs extends Window {
  showDirectoryPicker?: (options?: { mode?: string }) => Promise<FsDirectoryHandle>
}

export type ExportStatus = 'boxed' | 'unboxed' | 'unverified'

export interface ExportFrame {
  /** 四舍五入到 0.1 秒的时间 */
  time: number
  filename: string
  boxes: Box[]
  keyframeCount: number
  status: ExportStatus
}

export interface ExportPlan {
  frames: ExportFrame[]
  classes: string[]
}

export interface ExportResult {
  target: string
  newCount: number
  reuseCount: number
  items: { filename: string; status: ExportStatus; xmlWritten: boolean; thumbnailUrl: string | null }[]
}

/** 关键帧文件名：MM_SS.jpg / HH_MM_SS.jpg，秒可为小数（0.1 精度） */
export function frameFilename(time: number): string {
  const tenth = Math.round(time * 10) / 10
  const h = Math.floor(tenth / 3600)
  const m = Math.floor((tenth % 3600) / 60)
  const s = tenth % 60
  const fmt = (n: number) => String(n).padStart(2, '0')
  const secStr = Number.isInteger(s)
    ? fmt(Math.round(s))
    : `${fmt(Math.floor(s))}.${Math.round((s - Math.floor(s)) * 10)}`
  if (h > 0) return `${fmt(h)}_${fmt(m)}_${secStr}.jpg`
  return `${fmt(m)}_${secStr}.jpg`
}

function roundTenth(t: number): number {
  return Math.round(t * 10) / 10
}

function boxesEqual(a: Box, b: Box): boolean {
  const eps = 1e-4
  return (
    a.label === b.label &&
    Math.abs(a.x - b.x) < eps &&
    Math.abs(a.y - b.y) < eps &&
    Math.abs(a.w - b.w) < eps &&
    Math.abs(a.h - b.h) < eps
  )
}

/** 按时间（0.1 秒精度）归并关键帧，合并不重复的框 */
export function planExport(keyframes: Keyframe[]): ExportPlan {
  const groups = new Map<string, ExportFrame>()
  for (const kf of keyframes) {
    const time = roundTenth(kf.time)
    const filename = frameFilename(time)
    const existing = groups.get(filename)
    if (existing) {
      for (const box of kf.boxes ?? []) {
        if (!existing.boxes.some((b) => boxesEqual(b, box))) existing.boxes.push(box)
      }
      existing.keyframeCount += 1
    } else {
      groups.set(filename, {
        time,
        filename,
        boxes: [...(kf.boxes ?? [])],
        keyframeCount: 1,
        status: 'unboxed',
      })
    }
  }
  const frames = [...groups.values()].sort((a, b) => a.time - b.time)
  for (const f of frames) f.status = f.boxes.length > 0 ? 'boxed' : 'unboxed'

  const classSet = new Set<string>()
  for (const f of frames) for (const b of f.boxes) classSet.add(b.label)

  return { frames, classes: [...classSet].sort() }
}

/** Pascal VOC XML（对象坐标转为像素） */
export function buildVocXml(
  filename: string,
  boxes: Box[],
  width: number,
  height: number,
): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const objects = boxes
    .map((b) => {
      const xmin = Math.max(1, Math.round(b.x * width))
      const ymin = Math.max(1, Math.round(b.y * height))
      const xmax = Math.min(width, Math.round((b.x + b.w) * width))
      const ymax = Math.min(height, Math.round((b.y + b.h) * height))
      return `  <object>
    <name>${esc(b.label)}</name>
    <pose>Unspecified</pose>
    <truncated>0</truncated>
    <difficult>0</difficult>
    <bndbox>
      <xmin>${xmin}</xmin>
      <ymin>${ymin}</ymin>
      <xmax>${xmax}</xmax>
      <ymax>${ymax}</ymax>
    </bndbox>
  </object>`
    })
    .join('\n')
  return `<annotation>
  <folder>example/jpg</folder>
  <filename>${esc(filename)}</filename>
  <source>
    <database>标注工作台</database>
  </source>
  <size>
    <width>${width}</width>
    <height>${height}</height>
    <depth>3</depth>
  </size>
  <segmented>0</segmented>
${objects}
</annotation>
`
}

export function buildLabelsText(classes: string[]): string {
  return classes.join('\n') + (classes.length > 0 ? '\n' : '')
}

/** 关键帧 TSV：文件名 + 时间（秒）+ 备注 */
export function buildKeyframesTsv(keyframes: Keyframe[]): string {
  const rows = keyframes
    .slice()
    .sort((a, b) => a.time - b.time)
    .map((k) => `${frameFilename(k.time)}\t${k.time}\t${k.note ?? ''}`)
  return `文件名\t时间\t备注\n${rows.join('\n')}${rows.length > 0 ? '\n' : ''}`
}

/** 关键帧 TSV 文件名：keyframes_<工位>_<SKU>.tsv，工位/SKU 均为空时回退 keyframes.tsv */
export function keyframesTsvFilename(station: string, sku: string): string {
  const sanitize = (s: string) =>
    s
      .trim()
      .replace(/[\\/:*?"<>|\s]+/g, '_')
      .replace(/^_+|_+$/g, '')
  const parts = [sanitize(station), sanitize(sku)].filter(Boolean)
  return parts.length > 0 ? `keyframes_${parts.join('_')}.tsv` : 'keyframes.tsv'
}

/** 读取图片自然尺寸 */
export function loadImageSize(url: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight })
    img.onerror = () => reject(new Error('图片加载失败'))
    img.src = url
  })
}

/**
 * 收集 YOLO 类别映射：既定类别（labels.txt / classes.txt）保持原有顺序，
 * 随后按框出现顺序补全新增类别，去重并过滤空标签。
 * 这样每个框的 label 都能索引到唯一、有序、正确的 class_id。
 */
export function buildYoloClasses(established: string[], boxes: Box[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  const push = (raw: string) => {
    const label = raw.trim()
    if (!label || seen.has(label)) return
    seen.add(label)
    out.push(label)
  }
  for (const c of established) push(c)
  for (const b of boxes) push(b.label)
  return out
}

/** YOLO TXT：每框一行 class_id x_center y_center w h（归一化，class_id 为类别索引）。
 *  空标签与不在类别映射中的未知标签不写行，避免静默映射到 0。 */
export function buildYoloTxt(boxes: Box[], classes: string[]): string {
  const idx = new Map(classes.map((c, i) => [c, i]))
  const lines: string[] = []
  for (const b of boxes) {
    const label = b.label.trim()
    if (!label) continue
    const cid = idx.get(label)
    if (cid === undefined) continue
    const cx = b.x + b.w / 2
    const cy = b.y + b.h / 2
    lines.push(`${cid} ${cx.toFixed(6)} ${cy.toFixed(6)} ${b.w.toFixed(6)} ${b.h.toFixed(6)}`)
  }
  return lines.join('\n')
}

/** 解析 Pascal VOC XML → 归一化 Box[]（正则实现，便于无头测试） */
export function parseVocXml(text: string, width: number, height: number): Box[] {
  const boxes: Box[] = []
  const objRe = /<object>([\s\S]*?)<\/object>/g
  let m: RegExpExecArray | null
  while ((m = objRe.exec(text))) {
    const body = m[1]
    const name = body.match(/<name>([\s\S]*?)<\/name>/)?.[1]?.trim() ?? ''
    const xmin = Number(body.match(/<xmin>([\s\S]*?)<\/xmin>/)?.[1])
    const ymin = Number(body.match(/<ymin>([\s\S]*?)<\/ymin>/)?.[1])
    const xmax = Number(body.match(/<xmax>([\s\S]*?)<\/xmax>/)?.[1])
    const ymax = Number(body.match(/<ymax>([\s\S]*?)<\/ymax>/)?.[1])
    if (!name || ![xmin, ymin, xmax, ymax].every((n) => Number.isFinite(n))) continue
    boxes.push({
      id: createId(),
      label: name,
      x: xmin / width,
      y: ymin / height,
      w: (xmax - xmin) / width,
      h: (ymax - ymin) / height,
    })
  }
  return boxes
}

function seekTo(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      video.removeEventListener('seeked', finish)
      resolve()
    }
    video.addEventListener('seeked', finish)
    video.currentTime = Math.max(0, Math.min(time, video.duration || time))
    // 兜底：3 秒后仍未触发 seeked 也继续
    setTimeout(finish, 3000)
  })
}

/** 定位到指定时间并捕获视频帧 + 绘制标注框，返回 JPEG Blob */
export async function captureFrame(
  video: HTMLVideoElement,
  time: number,
  boxes: Box[],
): Promise<Blob | null> {
  const vw = video.videoWidth
  const vh = video.videoHeight
  if (!vw || !vh) return null
  await seekTo(video, time)
  const canvas = document.createElement('canvas')
  canvas.width = vw
  canvas.height = vh
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(video, 0, 0, vw, vh)
  ctx.strokeStyle = '#00e054'
  ctx.lineWidth = Math.max(2, Math.round(Math.min(vw, vh) / 300))
  for (const b of boxes) {
    ctx.strokeRect(b.x * vw, b.y * vh, b.w * vw, b.h * vh)
  }
  return await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.92)
  })
}

async function writeToDirectory(
  root: FsDirectoryHandle,
  path: string[],
  data: Blob,
): Promise<void> {
  let dir = root
  for (let i = 0; i < path.length - 1; i++) {
    dir = await dir.getDirectoryHandle(path[i], { create: true })
  }
  const file = await dir.getFileHandle(path[path.length - 1], { create: true })
  const writable = await file.createWritable()
  await writable.write(data)
  await writable.close()
}

async function exportToDirectoryImpl(
  video: HTMLVideoElement,
  plan: ExportPlan,
  keyframes: Keyframe[],
  tsvName: string,
): Promise<ExportResult> {
  const w = window as WindowWithFs
  if (!w.showDirectoryPicker) throw new Error('当前浏览器不支持写入目录，请改用导出 ZIP。')
  const root = await w.showDirectoryPicker()
  const items: ExportResult['items'] = []
  let newCount = 0
  let reuseCount = 0

  for (const frame of plan.frames) {
    const blob = await captureFrame(video, frame.time, frame.boxes)
    if (!blob) {
      items.push({ filename: frame.filename, status: 'unverified', xmlWritten: false, thumbnailUrl: null })
      continue
    }
    await writeToDirectory(root, ['example', 'jpg', frame.filename], blob)
    newCount += 1
    reuseCount += Math.max(0, frame.keyframeCount - 1)
    const xmlWritten = frame.boxes.length > 0
    if (xmlWritten) {
      const xml = buildVocXml(frame.filename, frame.boxes, video.videoWidth, video.videoHeight)
      await writeToDirectory(root, ['example', 'xml', frame.filename.replace(/\.jpg$/i, '.xml')], new Blob([xml], { type: 'application/xml' }))
    }
    items.push({
      filename: frame.filename,
      status: frame.status,
      xmlWritten,
      thumbnailUrl: URL.createObjectURL(blob),
    })
  }

  await writeToDirectory(root, ['example', 'labels.txt'], new Blob([buildLabelsText(plan.classes)], { type: 'text/plain' }))
  await writeToDirectory(root, ['example', tsvName], new Blob([buildKeyframesTsv(keyframes)], { type: 'text/tab-separated-values' }))

  return { target: root.name, newCount, reuseCount, items }
}

async function exportToZipImpl(
  video: HTMLVideoElement,
  plan: ExportPlan,
  keyframes: Keyframe[],
  tsvName: string,
): Promise<ExportResult> {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const items: ExportResult['items'] = []
  let newCount = 0
  let reuseCount = 0

  for (const frame of plan.frames) {
    const blob = await captureFrame(video, frame.time, frame.boxes)
    if (!blob) {
      items.push({ filename: frame.filename, status: 'unverified', xmlWritten: false, thumbnailUrl: null })
      continue
    }
    zip.file(`example/jpg/${frame.filename}`, blob)
    newCount += 1
    reuseCount += Math.max(0, frame.keyframeCount - 1)
    const xmlWritten = frame.boxes.length > 0
    if (xmlWritten) {
      const xml = buildVocXml(frame.filename, frame.boxes, video.videoWidth, video.videoHeight)
      zip.file(`example/xml/${frame.filename.replace(/\.jpg$/i, '.xml')}`, xml)
    }
    items.push({
      filename: frame.filename,
      status: frame.status,
      xmlWritten,
      thumbnailUrl: URL.createObjectURL(blob),
    })
  }

  zip.file('example/labels.txt', buildLabelsText(plan.classes))
  zip.file(`example/${tsvName}`, buildKeyframesTsv(keyframes))

  const blob = await zip.generateAsync({ type: 'blob' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'example.zip'
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 10000)

  return { target: 'example.zip', newCount, reuseCount, items }
}

/** 导出：mode = directory | zip；tsvName 为关键帧 TSV 文件名 */
export async function exportAnnotations(
  mode: 'directory' | 'zip',
  video: HTMLVideoElement,
  plan: ExportPlan,
  keyframes: Keyframe[],
  tsvName = 'keyframes.tsv',
): Promise<ExportResult> {
  if (mode === 'directory') return exportToDirectoryImpl(video, plan, keyframes, tsvName)
  return exportToZipImpl(video, plan, keyframes, tsvName)
}
