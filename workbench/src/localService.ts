// 本机服务（Node server.mjs）的前端客户端。服务不可用时所有方法抛错，由 UI 回退到 ZIP 下载。
const BASE = 'http://127.0.0.1:8787'

export interface HealthStatus {
  ok: boolean
  authorized: string | null
}

export interface FileEntry {
  path: string
  name: string
}

export interface SaveItem {
  path: string
  content: string // base64
}

export interface SaveResultItem {
  path: string
  written?: boolean
  reused?: boolean
  moved?: boolean
}

export function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

export function textToBase64(text: string): string {
  return toBase64(new TextEncoder().encode(text))
}

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let resp: Response
  try {
    resp = await fetch(BASE + path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new Error('无法连接本机服务（请先运行 node server.mjs）')
  }
  const data = (await resp.json().catch(() => ({ ok: false, error: '响应解析失败' }))) as {
    ok?: boolean
    error?: string
  } & T
  if (!resp.ok && data.ok !== true) throw new Error(data.error || `HTTP ${resp.status}`)
  return data
}

export function checkHealth(): Promise<HealthStatus> {
  return request<HealthStatus>('/api/health')
}

export function authorize(dir: string): Promise<{ ok: boolean; dir: string }> {
  return request('/api/authorize', 'POST', { dir })
}

export function listFiles(): Promise<{ ok: boolean; files: FileEntry[] }> {
  return request('/api/files')
}

export function writeBatch(items: SaveItem[]): Promise<{ ok: boolean; written: number; reused: number; results: SaveResultItem[] }> {
  return request('/api/write-batch', 'POST', { items })
}

export function moveRemoved(paths: string[]): Promise<{ ok: boolean; results: SaveResultItem[] }> {
  return request('/api/move-removed', 'POST', { paths })
}

export function openLabelImg(dir = ''): Promise<{ ok: boolean; launched: boolean; cmd: string; dir: string; error: string | null }> {
  return request('/api/open-labelimg', 'POST', { dir })
}

export interface YoloInferParams {
  video: string
  model?: string
  classes: string[]
  scanStep: number
  confidence: number
  nmsIoU: number
  targets: { className: string; target: number }[]
  exampleTimes: number[]
}

export interface YoloInferResult {
  ok: boolean
  frames: { frameIndex: number; time: number; filename: string; detections: { className: string; confidence: number }[] }[]
  progress: { className: string; target: number; got: number }[]
  totalDetections: number
  writtenFiles: string[]
  model: string
}

export function yoloInfer(params: YoloInferParams): Promise<YoloInferResult> {
  return request<YoloInferResult>('/api/yolo/infer', 'POST', params)
}

export interface DeepSeekRunParams {
  video: string
  model?: string
  baseUrl?: string
  classes: string[]
  exampleTimes: number[]
  count: number
}

export interface DeepSeekRunResult {
  ok: boolean
  candidates: { index: number; time: number; filename: string; resultClass: string }[]
  progress: { className: string; count: number }[]
  total: number
  model: string
  baseUrl: string
  stub: boolean
}

export function deepseekRun(params: DeepSeekRunParams): Promise<DeepSeekRunResult> {
  return request<DeepSeekRunResult>('/api/deepseek/run', 'POST', params)
}
