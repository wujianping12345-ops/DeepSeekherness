import { createServer } from 'node:http'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

const HOST = '127.0.0.1'
const PORT = Number(process.env.PORT || 8787)
const LABELIMG_CMD = process.env.LABELIMG_CMD || 'labelImg'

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
