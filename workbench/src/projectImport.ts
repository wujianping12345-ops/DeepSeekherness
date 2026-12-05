import { createId } from './storage'
import type { ImportedDoc, ImportedImage, ImportedVideo, ProjectImport } from './types'

// File System Access API 最小类型声明（不依赖 TS lib 版本）
interface FsHandle {
  kind: 'file' | 'directory'
  name: string
}
interface FsFileHandle extends FsHandle {
  kind: 'file'
  getFile(): Promise<File>
}
interface FsDirectoryHandle extends FsHandle {
  kind: 'directory'
  values(): AsyncIterableIterator<FsHandle>
}
interface WindowWithFs extends Window {
  showDirectoryPicker?: (options?: { mode?: string }) => Promise<FsDirectoryHandle>
}

/** 一条抽帧记录（时间 + 备注） */
export interface FrameRow {
  time: number
  note: string
}

export interface ImportedFile {
  name: string
  relativePath: string
  file: File
}

export interface ScanResult {
  import: ProjectImport
  frameRows: FrameRow[]
  /** imageId → object URL（会话内有效，不持久化） */
  imageUrls: Record<string, string>
  /** 视频相对路径 → object URL（会话内有效，不持久化） */
  videoUrls: Record<string, string>
}

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png'])
const VIDEO_EXTS = new Set(['mp4', 'mov', 'webm', 'm4v'])

function ext(name: string): string {
  const i = name.lastIndexOf('.')
  return i >= 0 ? name.slice(i + 1).toLowerCase() : ''
}

function base(name: string): string {
  const i = name.lastIndexOf('.')
  return i >= 0 ? name.slice(0, i) : name
}

async function walkDirectory(
  dir: FsDirectoryHandle,
  prefix: string,
  out: ImportedFile[],
): Promise<void> {
  for await (const handle of dir.values()) {
    const path = prefix ? `${prefix}/${handle.name}` : handle.name
    if (handle.kind === 'directory') {
      await walkDirectory(handle as FsDirectoryHandle, path, out)
    } else {
      const file = await (handle as FsFileHandle).getFile()
      out.push({ name: handle.name, relativePath: path, file })
    }
  }
}

async function pickViaShowDirectoryPicker(): Promise<{
  dirName: string
  files: ImportedFile[]
}> {
  const w = window as WindowWithFs
  if (!w.showDirectoryPicker) throw new Error('不支持目录选择 API')
  const dir = await w.showDirectoryPicker()
  const files: ImportedFile[] = []
  await walkDirectory(dir, '', files)
  return { dirName: dir.name, files }
}

function pickViaInput(): Promise<{ dirName: string; files: ImportedFile[] }> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    ;(input as HTMLInputElement & { webkitdirectory?: boolean }).webkitdirectory = true
    input.addEventListener('change', () => {
      const list = Array.from(input.files ?? [])
      if (list.length === 0) {
        reject(new Error('未选择目录'))
        return
      }
      const files: ImportedFile[] = list.map((f) => ({
        name: f.name,
        relativePath:
          (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
        file: f,
      }))
      const dirName = files[0]?.relativePath.split('/')[0] || '项目目录'
      resolve({ dirName, files })
    })
    input.click()
  })
}

/** 选择项目目录：优先 File System Access API，失败回退 webkitdirectory input */
export async function pickDirectory(): Promise<{
  dirName: string
  files: ImportedFile[]
}> {
  const w = window as WindowWithFs
  if (w.showDirectoryPicker) {
    try {
      return await pickViaShowDirectoryPicker()
    } catch (e) {
      // 用户取消则不回退
      if ((e as Error)?.name === 'AbortError') throw e
      // 其他原因（权限/不支持）回退到 input
    }
  }
  return pickViaInput()
}

/** 解析类别清单（每行一个类别） */
export function parseLabels(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
}

/** 解析时间：秒数（12.5）、HH:MM:SS、MM:SS */
export function parseTimeToken(tok: string): number | null {
  const t = tok.trim()
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t)
  const parts = t.split(':')
  if (parts.length === 3) {
    const [h, m, s] = parts.map((x) => Number(x))
    if ([h, m, s].every((n) => Number.isFinite(n))) return h * 3600 + m * 60 + s
  } else if (parts.length === 2) {
    const [m, s] = parts.map((x) => Number(x))
    if ([m, s].every((n) => Number.isFinite(n))) return m * 60 + s
  }
  return null
}

function splitCells(line: string): string[] {
  return line
    .split(/\t/)
    .map((c) => c.trim())
    .filter((c) => c.length > 0)
}

/** 解析抽帧 TSV：可选表头（含「时间/time/帧/frame」列），无表头时首列为时间 */
export function parseFrameTsv(text: string): FrameRow[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
  if (lines.length === 0) return []

  const header = splitCells(lines[0])
  const headerHasTime = header.some((c) => /^(时间|time|帧|frame)$/i.test(c))
  let timeCol = 0
  let start = 0
  if (headerHasTime) {
    header.forEach((c, idx) => {
      if (/^(时间|time|帧|frame)$/i.test(c)) timeCol = idx
    })
    start = 1
  }

  const rows: FrameRow[] = []
  for (let i = start; i < lines.length; i++) {
    const cells = splitCells(lines[i])
    const time = parseTimeToken(cells[timeCol] ?? '')
    if (time === null) continue
    const note = cells.filter((_, idx) => idx !== timeCol).join(' ')
    rows.push({ time, note })
  }
  return rows
}

/** 从带时间的文件名解析时间（秒），支持 HH_MM_SS / HH-MM-SS / HH.MM.SS / MM_SS */
export function parseTimeFromFilename(name: string): number | null {
  const b = base(name)
  const hms = b.match(
    /(?:^|[^0-9])(\d{1,2})[_.-](\d{1,2})[_.-](\d{1,2}(?:\.\d+)?)(?:[^0-9]|$)/,
  )
  if (hms) {
    const h = Number(hms[1])
    const m = Number(hms[2])
    const s = Number(hms[3])
    return h * 3600 + m * 60 + s
  }
  const ms = b.match(/(?:^|[^0-9])(\d{1,2})[_.-](\d{1,2}(?:\.\d+)?)(?:[^0-9]|$)/)
  if (ms) {
    const m = Number(ms[1])
    const s = Number(ms[2])
    return m * 60 + s
  }
  return null
}

function classifyTsv(name: string): ImportedDoc['kind'] {
  const n = name.toLowerCase()
  if (/(抽帧|frames|keyframe|关键帧)/.test(n)) return 'tsv-frames'
  if (/(覆盖|cover|coverage|周期)/.test(n)) return 'tsv-cover'
  if (/(待复核|review|pending|复核)/.test(n)) return 'tsv-review'
  return 'tsv-other'
}

/** 扫描目录文件：配对图片与同名 XML，读取 labels/classes 与抽帧 TSV */
export async function scanProjectFiles(
  dirName: string,
  files: ImportedFile[],
): Promise<ScanResult> {
  const images: ImportedImage[] = []
  const videos: ImportedVideo[] = []
  const docs: ImportedDoc[] = []
  const xmlBases = new Set<string>()
  const imageUrls: Record<string, string> = {}
  const videoUrls: Record<string, string> = {}
  let labels: string[] = []
  let labelsSource: ProjectImport['labelsSource'] = null
  let frameRows: FrameRow[] = []

  for (const f of files) {
    if (ext(f.name) === 'xml') xmlBases.add(base(f.name).toLowerCase())
  }

  for (const f of files) {
    const e = ext(f.name)
    const lower = f.name.toLowerCase()
    if (IMAGE_EXTS.has(e)) {
      const id = createId()
      images.push({
        id,
        name: f.name,
        relativePath: f.relativePath,
        hasXml: xmlBases.has(base(f.name).toLowerCase()),
        time: parseTimeFromFilename(f.name),
      })
      imageUrls[id] = createObjectUrl(f.file)
    } else if (VIDEO_EXTS.has(e)) {
      videos.push({ name: f.name, relativePath: f.relativePath })
      videoUrls[f.relativePath] = createObjectUrl(f.file)
    } else if (e === 'xml') {
      // 已在上面收集基名，这里跳过
    } else if (lower === 'labels.txt' || lower === 'classes.txt') {
      const parsed = parseLabels(await f.file.text())
      // 优先 labels.txt，其次 classes.txt
      if (labelsSource === null || (labelsSource === 'classes.txt' && lower === 'labels.txt')) {
        labels = parsed
        labelsSource = lower === 'labels.txt' ? 'labels.txt' : 'classes.txt'
      }
    } else if (e === 'pdf') {
      docs.push({ name: f.name, relativePath: f.relativePath, kind: 'pdf' })
    } else if (e === 'tsv') {
      const kind = classifyTsv(f.name)
      docs.push({ name: f.name, relativePath: f.relativePath, kind })
      if (kind === 'tsv-frames' && frameRows.length === 0) {
        frameRows = parseFrameTsv(await f.file.text())
      }
    }
  }

  images.sort(
    (a, b) =>
      (a.time ?? Number.POSITIVE_INFINITY) - (b.time ?? Number.POSITIVE_INFINITY) ||
      a.name.localeCompare(b.name),
  )
  videos.sort((a, b) => a.name.localeCompare(b.name))

  return {
    import: {
      dirName,
      images,
      labels,
      labelsSource,
      docs,
      videos,
      importedAt: Date.now(),
    },
    frameRows,
    imageUrls,
    videoUrls,
  }
}

function createObjectUrl(file: File): string {
  try {
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      return URL.createObjectURL(file)
    }
  } catch {
    // 忽略
  }
  return ''
}
