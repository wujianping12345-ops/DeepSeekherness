import { createServer } from 'node:http'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileP = promisify(execFile)

const HOST = '127.0.0.1'
const PORT = Number(process.env.PORT || 8787)
const LABELIMG_CMD = process.env.LABELIMG_CMD || 'labelImg'
const FPS = 30

let authorizedDir = null

/**
 * 路径边界：把相对路径解析到授权目录内；越界时抛错。
 * 仅允许目录内路径，防止 ../ 逃逸。
 */
export function resolveWithin(dir, relPath) {
  const base = path.resolve(dir)
  const abs = path.resolve(base, relPath)
  if (abs !== base && !abs.startsWith(base + path.sep)) {
    const err = new Error('路径越界：超出授权目录')
    err.code = 'EBOUNDARY'
    throw err
  }
  return abs
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
  })
  res.end(JSON.stringify(data))
}

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

async function listFiles(dir, prefix) {
  const out = []
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name
    if (e.isDirectory()) {
      out.push(...(await listFiles(path.join(dir, e.name), rel)))
    } else {
      out.push({ path: rel, name: e.name })
    }
  }
  return out
}

/** 校验 + 保存文件：返回 { written: true } 或 { reused: true }（内容相同） */
async function saveFile(base, relPath, contentBase64) {
  const abs = resolveWithin(base, relPath)
  const buf = Buffer.from(contentBase64, 'base64')
  try {
    const existing = await fs.readFile(abs)
    if (existing.equals(buf)) return { path: relPath, reused: true }
  } catch {
    // 不存在则写入
  }
  await fs.mkdir(path.dirname(abs), { recursive: true })
  await fs.writeFile(abs, buf)
  return { path: relPath, written: true }
}

// ---------- 全量 YOLO（本机推理，测试替身检测 + 真实 ffmpeg 抽帧） ----------
function mockDetect(frameIndex, classes) {
  if (classes.length === 0) return []
  const count = 1 + (frameIndex % 3)
  const dets = []
  for (let i = 0; i < count; i++) {
    const ci = (frameIndex + i) % classes.length
    const confidence = Math.round((0.4 + ((frameIndex * 7 + i * 13) % 50) / 100) * 100) / 100
    dets.push({
      classId: ci,
      className: classes[ci],
      confidence,
      x: ((frameIndex * 11 + i * 17) % 70) / 100,
      y: ((frameIndex * 5 + i * 19) % 70) / 100,
      w: 0.15 + ((i * 7) % 30) / 100,
      h: 0.15 + ((i * 11) % 30) / 100,
    })
  }
  return dets
}

function iou(a, b) {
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

function applyNms(dets, iouThresh) {
  const sorted = [...dets].sort((a, b) => b.confidence - a.confidence)
  const out = []
  for (const d of sorted) {
    if (!out.some((o) => iou(o, d) > iouThresh)) out.push(d)
  }
  return out
}

function scanTimes(maxTime, step) {
  const dt = step / FPS
  const out = []
  for (let t = 0; t <= maxTime + 1e-9; t += dt) out.push(Math.round(t * 1000) / 1000)
  return out
}

function filterNearExamples(times, exampleTimes, eps) {
  return times.filter((t) => exampleTimes.every((et) => Math.abs(t - et) >= eps))
}

export function yoloFrameFilename(time) {
  const tenth = Math.round(time * 10) / 10
  const m = Math.floor(tenth / 60)
  const s = tenth % 60
  const fmt = (n) => String(n).padStart(2, '0')
  const secStr = Number.isInteger(s) ? fmt(Math.round(s)) : `${fmt(Math.floor(s))}.${Math.round((s - Math.floor(s)) * 10)}`
  return `${fmt(m)}_${secStr}.jpg`
}

async function ffprobeDuration(videoPath) {
  const { stdout } = await execFileP('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', videoPath,
  ])
  return Number(stdout.trim())
}

async function captureFrame(videoPath, time, outPath) {
  await execFileP('ffmpeg', [
    '-y', '-ss', String(time), '-i', videoPath, '-frames:v', '1', '-q:v', '2', outPath,
  ])
}

/** 运行 YOLO 推理（测试替身检测 + 真实 ffmpeg 抽帧），写 example/jpg 与 example/xml，返回统计 */
async function runYoloInference(videoPath, modelPath, classes, params, authorized) {
  const maxTime = await ffprobeDuration(videoPath)
  const times = scanTimes(maxTime, params.scanStep)
  const kept = filterNearExamples(times, params.exampleTimes || [], (2 * params.scanStep) / FPS)

  const target = new Map((params.targets || []).map((t) => [t.className, Math.max(0, t.target)]))
  const got = new Map(classes.map((c) => [c, 0]))
  const frames = []
  let totalDetections = 0
  const writtenFiles = []
  const jpgDir = 'example/jpg'
  const xmlDir = 'example/xml'

  await fs.mkdir(path.join(authorized, jpgDir), { recursive: true })
  await fs.mkdir(path.join(authorized, xmlDir), { recursive: true })

  let frameIndex = 0
  for (const t of kept) {
    frameIndex++
    // 测试替身检测（真实模型推理待验收）
    const dets = mockDetect(frameIndex, classes)
    const filtered = dets.filter((d) => d.confidence >= params.confidence)
    const nmsed = applyNms(filtered, params.nmsIoU)
    const keptDets = nmsed.filter((d) => {
      const r = target.get(d.className)
      if (r === undefined) return false
      return (got.get(d.className) ?? 0) < r
    })
    if (keptDets.length === 0) continue

    for (const d of keptDets) {
      got.set(d.className, (got.get(d.className) ?? 0) + 1)
      totalDetections++
    }

    const filename = yoloFrameFilename(t)
    const jpgAbs = path.join(authorized, jpgDir, filename)
    await captureFrame(videoPath, t, jpgAbs)
    writtenFiles.push(`${jpgDir}/${filename}`)

    const boxes = keptDets.map((d) => ({ label: d.className, x: d.x, y: d.y, w: d.w, h: d.h }))
    const xmlAbs = path.join(authorized, xmlDir, filename.replace(/\.jpg$/i, '.xml'))
    await fs.writeFile(xmlAbs, buildVocXml(filename, boxes), 'utf8')
    writtenFiles.push(`${xmlDir}/${filename.replace(/\.jpg$/i, '.xml')}`)

    frames.push({ frameIndex, time: t, filename, detections: keptDets })
  }

  const progress = classes.map((c) => ({ className: c, target: target.get(c) ?? 0, got: got.get(c) ?? 0 }))
  return { ok: true, frames, progress, totalDetections, writtenFiles, model: modelPath }
}

function buildVocXml(filename, boxes) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const objects = boxes
    .map((b) => {
      const xmin = Math.max(1, Math.round(b.x * 640))
      const ymin = Math.max(1, Math.round(b.y * 360))
      const xmax = Math.min(640, Math.round((b.x + b.w) * 640))
      const ymax = Math.min(360, Math.round((b.y + b.h) * 360))
      return `  <object>\n    <name>${esc(b.label)}</name>\n    <bndbox>\n      <xmin>${xmin}</xmin>\n      <ymin>${ymin}</ymin>\n      <xmax>${xmax}</xmax>\n      <ymax>${ymax}</ymax>\n    </bndbox>\n  </object>`
    })
    .join('\n')
  return `<annotation>\n  <folder>example/jpg</folder>\n  <filename>${esc(filename)}</filename>\n  <size>\n    <width>640</width>\n    <height>360</height>\n    <depth>3</depth>\n  </size>\n${objects}\n</annotation>\n`
}

// ---------- DeepSeek 第一轮（候选抽取 + 桩调用，开发不发真实请求） ----------
function extractCandidateTimes(maxTime, exampleTimes, count) {
  const times = []
  for (const et of exampleTimes) {
    times.push(et)
    for (let d = 0.5; d <= 2; d += 0.5) {
      times.push(Math.max(0, et - d))
      times.push(Math.min(maxTime, et + d))
    }
  }
  const dt = maxTime / (count + 1)
  for (let i = 1; i <= count; i++) times.push(i * dt)
  // 去重、四舍五入到 0.1s，并过滤到 >= 视频时长的边界时间（避免 -ss 超界）
  return [...new Set(times.map((t) => Math.round(t * 10) / 10))]
    .filter((t) => t < maxTime)
    .sort((a, b) => a - b)
}

function stubDeepSeek(index, classes) {
  return classes[index % classes.length]
}

async function runDeepSeek(videoPath, model, baseUrl, classes, exampleTimes, count, authorized) {
  const maxTime = await ffprobeDuration(videoPath)
  const times = extractCandidateTimes(maxTime, exampleTimes, count)
  const candidates = []
  const jpgDir = 'example/jpg'
  const xmlDir = 'example/xml'
  await fs.mkdir(path.join(authorized, jpgDir), { recursive: true })
  await fs.mkdir(path.join(authorized, xmlDir), { recursive: true })

  const seen = new Set()
  for (let i = 0; i < times.length; i++) {
    const t = times[i]
    const filename = yoloFrameFilename(t)
    if (seen.has(filename)) continue
    seen.add(filename)
    await captureFrame(videoPath, t, path.join(authorized, jpgDir, filename))
    const cls = stubDeepSeek(i, classes)
    candidates.push({ index: i, time: t, filename, resultClass: cls })
    const boxes = [{ label: cls, x: 0, y: 0, w: 1, h: 1 }]
    await fs.writeFile(path.join(authorized, xmlDir, filename.replace(/\.jpg$/i, '.xml')), buildVocXml(filename, boxes), 'utf8')
  }

  const progress = classes.map((c) => ({ className: c, count: candidates.filter((x) => x.resultClass === c).length }))
  return { ok: true, candidates, progress, total: candidates.length, model, baseUrl, stub: true }
}

export async function handleRequest(req, res) {
  const url = new URL(req.url || '/', `http://${HOST}`)
  const p = url.pathname

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    })
    res.end()
    return
  }

  try {
    if (p === '/api/health') {
      return sendJson(res, 200, { ok: true, authorized: authorizedDir })
    }

    if (p === '/api/authorize' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}')
      const dir = body.dir
      if (!dir || typeof dir !== 'string') return sendJson(res, 400, { ok: false, error: '缺少目录' })
      const stat = await fs.stat(dir)
      if (!stat.isDirectory()) return sendJson(res, 400, { ok: false, error: '不是目录' })
      authorizedDir = path.resolve(dir)
      return sendJson(res, 200, { ok: true, dir: authorizedDir })
    }

    if (!authorizedDir) return sendJson(res, 403, { ok: false, error: '未授权目录' })

    if (p === '/api/files' && req.method === 'GET') {
      const files = await listFiles(authorizedDir, '')
      return sendJson(res, 200, { ok: true, files })
    }

    if (p === '/api/write' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}')
      const rel = body.path
      const content = body.content
      if (!rel || content == null) return sendJson(res, 400, { ok: false, error: '缺少 path 或 content' })
      const result = await saveFile(authorizedDir, rel, content)
      return sendJson(res, 200, { ok: true, ...result })
    }

    if (p === '/api/write-batch' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}')
      const items = body.items || []
      const results = []
      for (const it of items) {
        results.push(await saveFile(authorizedDir, it.path, it.content))
      }
      const written = results.filter((r) => r.written).length
      const reused = results.filter((r) => r.reused).length
      return sendJson(res, 200, { ok: true, results, written, reused })
    }

    if (p === '/api/read' && req.method === 'GET') {
      const rel = url.searchParams.get('path') || ''
      const abs = resolveWithin(authorizedDir, rel)
      const buf = await fs.readFile(abs)
      return sendJson(res, 200, { ok: true, content: buf.toString('base64') })
    }

    if (p === '/api/move-removed' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}')
      const paths = body.paths || []
      const results = []
      for (const rel of paths) {
        const abs = resolveWithin(authorizedDir, rel)
        const dest = path.join(authorizedDir, '.removed', rel)
        await fs.mkdir(path.dirname(dest), { recursive: true })
        await fs.rename(abs, dest)
        results.push({ path: rel, moved: true })
      }
      return sendJson(res, 200, { ok: true, results })
    }

    if (p === '/api/open-labelimg' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}')
      const target = body.dir || ''
      const abs = target ? resolveWithin(authorizedDir, target) : authorizedDir
      let launched = true
      let error = null
      const child = spawn(LABELIMG_CMD, [abs], { detached: true, stdio: 'ignore' })
      child.on('error', (e) => {
        error = e.message
        launched = false
      })
      child.unref()
      // 等待一小段以捕获 spawn 错误
      await new Promise((r) => setTimeout(r, 300))
      return sendJson(res, 200, { ok: true, launched, cmd: LABELIMG_CMD, dir: abs, error })
    }

    if (p === '/api/yolo/infer' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}')
      const videoPath = body.video
      const modelPath = body.model || 'best.pt'
      const classes = body.classes || []
      if (!videoPath) return sendJson(res, 400, { ok: false, error: '缺少视频路径' })
      // 视频路径需在授权目录内（或允许任意本机路径？按路径边界约束在授权目录内）
      const videoAbs = resolveWithin(authorizedDir, videoPath)
      const params = {
        scanStep: Number(body.scanStep ?? 5),
        confidence: Number(body.confidence ?? 0.5),
        nmsIoU: Number(body.nmsIoU ?? 0.5),
        targets: body.targets || [],
        exampleTimes: body.exampleTimes || [],
      }
      const result = await runYoloInference(videoAbs, modelPath, classes, params, authorizedDir)
      return sendJson(res, 200, result)
    }

    if (p === '/api/deepseek/run' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}')
      const videoPath = body.video
      const classes = body.classes || []
      if (!videoPath) return sendJson(res, 400, { ok: false, error: '缺少视频路径' })
      const videoAbs = resolveWithin(authorizedDir, videoPath)
      const result = await runDeepSeek(
        videoAbs,
        body.model || 'deepseek-chat',
        body.baseUrl || '',
        classes,
        body.exampleTimes || [],
        Number(body.count ?? 10),
        authorizedDir,
      )
      return sendJson(res, 200, result)
    }

    return sendJson(res, 404, { ok: false, error: '未找到端点' })
  } catch (e) {
    const status = e.code === 'EBOUNDARY' ? 403 : e.code === 'ENOENT' ? 404 : 500
    return sendJson(res, status, { ok: false, error: e.message })
  }
}

export function startServer() {
  const server = createServer(handleRequest)
  server.listen(PORT, HOST, () => {
    console.log(`标注工作台本机服务已启动：http://${HOST}:${PORT}`)
  })
  return server
}

// 直接运行时启动服务
if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file:').href) {
  startServer()
}
