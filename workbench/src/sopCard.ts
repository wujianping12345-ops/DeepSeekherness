import type {
  Box,
  ImportedImage,
  Keyframe,
  Project,
  ProjectData,
  SopCardDraft,
  SopCardStep,
} from './types'
import { createId } from './storage'
import { formatTimeTenths } from './utils'

/** 今天日期（YYYY-MM-DD），用于签核日期默认值 */
export function todayDate(): string {
  const d = new Date()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}

/** 从当前项目数据生成工艺卡草稿：步骤顺序与原文来自 SOP，代表帧按已绑定关键帧推荐 */
export function generateCardDraft(project: Project, data: ProjectData): SopCardDraft {
  const now = Date.now()
  const steps: SopCardStep[] = data.sops.map((sop) => {
    const keyframe = data.keyframes.find((k) => k.sopStepId === sop.id)
    const hasBoxes = (keyframe?.boxes?.length ?? 0) > 0
    return {
      id: createId(),
      sopStepId: sop.id,
      imageRef: keyframe ? { kind: 'keyframe', keyframeId: keyframe.id } : null,
      showBoxes: hasBoxes,
      cn: sop.text,
      en: '',
      isKey: false,
      role: '',
    }
  })

  return {
    id: createId(),
    sopNumber: '',
    version: 'V1.0',
    titleCn: 'SOP 工艺卡',
    titleEn: 'SOP Process Card',
    station: project.station,
    sku: project.sku,
    workers: '',
    takt: '',
    steps,
    bom: [],
    tools: '',
    notes: '',
    checks: '',
    signOff: { preparedBy: '', reviewedBy: '', approvedBy: '', pn: '', date: todayDate() },
    confirmed: false,
    confirmedAt: null,
    updatedAt: now,
  }
}

/** 拆分多行文本为列表项（过滤空行） */
export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
}

/** 收集草稿中的待确认项，用于提示用户 */
export function collectPendingItems(draft: SopCardDraft): string[] {
  const items: string[] = []
  if (!draft.sopNumber.trim()) items.push('编号待确认')
  if (!draft.station.trim()) items.push('工位待确认')
  if (!draft.sku.trim()) items.push('型号待确认')
  if (!draft.workers.trim()) items.push('作业人数及角色待确认')
  if (!draft.takt.trim()) items.push('节拍待确认')
  draft.steps.forEach((s, i) => {
    if (!s.imageRef) items.push(`步骤 ${i + 1} 缺代表图`)
    if (!s.cn.trim()) items.push(`步骤 ${i + 1} 中文描述待确认`)
    if (!s.en.trim()) items.push(`步骤 ${i + 1} 英文描述待确认`)
  })
  if (!draft.signOff.preparedBy.trim()) items.push('编制人待确认')
  if (!draft.signOff.reviewedBy.trim()) items.push('审核人待确认')
  if (!draft.signOff.approvedBy.trim()) items.push('批准人待确认')
  if (!draft.signOff.pn.trim()) items.push('编码 P/N 待确认')
  return items
}

/** 单张工序代表图解析结果 */
export interface ResolvedStepImage {
  stepId: string
  dataUrl: string | null
  error: string | null
  /** 来源时间或文件名 */
  sourceLabel: string | null
  boxCount: number
}

export interface CardImageContext {
  keyframes: Keyframe[]
  images: ImportedImage[]
  imageUrls: Record<string, string>
  video: HTMLVideoElement | null
  videoReady: boolean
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

/** 在画布上绘制标注框（归一化坐标 → 像素），框色沿用导出样式 */
function drawBoxes(
  ctx: CanvasRenderingContext2D,
  boxes: Box[],
  width: number,
  height: number,
): void {
  if (boxes.length === 0) return
  const lineWidth = Math.max(2, Math.round(Math.min(width, height) / 300))
  const fontSize = Math.max(14, Math.round(Math.min(width, height) / 45))
  ctx.strokeStyle = '#00e054'
  ctx.lineWidth = lineWidth
  ctx.font = `${fontSize}px sans-serif`
  for (const b of boxes) {
    const x = b.x * width
    const y = b.y * height
    const w = b.w * width
    const h = b.h * height
    ctx.strokeRect(x, y, w, h)
    if (b.label.trim()) {
      const text = b.label
      const metrics = ctx.measureText(text)
      const pad = 4
      const labelH = fontSize + pad * 2
      ctx.fillStyle = '#00e054'
      ctx.fillRect(x, Math.max(0, y - labelH), metrics.width + pad * 2, labelH)
      ctx.fillStyle = '#06281b'
      ctx.textBaseline = 'middle'
      ctx.fillText(text, x + pad, Math.max(labelH / 2, y - labelH / 2))
      ctx.textBaseline = 'alphabetic'
    }
  }
}

async function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片加载失败'))
    img.src = url
  })
}

/** 捕获视频关键帧为 JPEG data URL，可选叠加标注框 */
async function captureKeyframe(
  video: HTMLVideoElement,
  time: number,
  boxes: Box[],
  showBoxes: boolean,
): Promise<string | null> {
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
  if (showBoxes) drawBoxes(ctx, boxes, vw, vh)
  return canvas.toDataURL('image/jpeg', 0.85)
}

/** 读取示范图为 JPEG data URL，可选叠加标注框 */
async function renderImage(
  url: string,
  boxes: Box[],
  showBoxes: boolean,
): Promise<string | null> {
  const img = await loadImageElement(url)
  const w = img.naturalWidth
  const h = img.naturalHeight
  if (!w || !h) return null
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(img, 0, 0, w, h)
  if (showBoxes) drawBoxes(ctx, boxes, w, h)
  return canvas.toDataURL('image/jpeg', 0.85)
}

/** 解析草稿各步骤的代表图（关键帧从视频捕获，示范图从会话 URL 读取） */
export async function resolveCardImages(
  draft: SopCardDraft,
  ctx: CardImageContext,
): Promise<Map<string, ResolvedStepImage>> {
  const out = new Map<string, ResolvedStepImage>()
  const keyframeById = new Map(ctx.keyframes.map((k) => [k.id, k]))
  const imageById = new Map(ctx.images.map((i) => [i.id, i]))

  for (const step of draft.steps) {
    if (!step.imageRef) {
      out.set(step.id, {
        stepId: step.id,
        dataUrl: null,
        error: '未选择代表图',
        sourceLabel: null,
        boxCount: 0,
      })
      continue
    }

    if (step.imageRef.kind === 'keyframe') {
      const kf = keyframeById.get(step.imageRef.keyframeId)
      if (!kf) {
        out.set(step.id, {
          stepId: step.id,
          dataUrl: null,
          error: '关键帧已删除，请重新选择',
          sourceLabel: null,
          boxCount: 0,
        })
        continue
      }
      if (!ctx.videoReady || !ctx.video) {
        out.set(step.id, {
          stepId: step.id,
          dataUrl: null,
          error: '视频不可用，请先选择可播放的视频',
          sourceLabel: formatTimeTenths(kf.time),
          boxCount: kf.boxes?.length ?? 0,
        })
        continue
      }
      const dataUrl = await captureKeyframe(ctx.video, kf.time, kf.boxes ?? [], step.showBoxes)
      out.set(step.id, {
        stepId: step.id,
        dataUrl,
        error: dataUrl ? null : '视频帧捕获失败',
        sourceLabel: formatTimeTenths(kf.time),
        boxCount: kf.boxes?.length ?? 0,
      })
    } else {
      const img = imageById.get(step.imageRef.imageId)
      const url = img ? ctx.imageUrls[img.id] : ''
      if (!img || !url) {
        out.set(step.id, {
          stepId: step.id,
          dataUrl: null,
          error: '示范图不可用，请重新导入项目目录',
          sourceLabel: img?.name ?? null,
          boxCount: img?.boxes?.length ?? 0,
        })
        continue
      }
      let dataUrl: string | null = null
      let error: string | null = null
      try {
        dataUrl = await renderImage(url, img.boxes ?? [], step.showBoxes)
      } catch {
        dataUrl = null
      }
      out.set(step.id, {
        stepId: step.id,
        dataUrl,
        error: dataUrl ? null : (error ?? '示范图读取失败'),
        sourceLabel: img.time !== null ? formatTimeTenths(img.time) : img.name,
        boxCount: img.boxes?.length ?? 0,
      })
    }
  }
  return out
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function rowItems(text: string): string {
  const items = splitLines(text)
  if (items.length === 0) return '<li class="empty">—</li>'
  return items.map((i) => `<li>${esc(i)}</li>`).join('')
}

/** 生成 A4 横向打印用 HTML（含 @page 规则与分页控制），返回独立文档字符串 */
export function buildCardPrintHtml(
  draft: SopCardDraft,
  resolved: Map<string, ResolvedStepImage>,
): string {
  const titleCn = draft.titleCn.trim() || 'SOP 工艺卡'
  const titleEn = draft.titleEn.trim() || 'SOP Process Card'

  const infoCells: [string, string][] = [
    ['编号', draft.sopNumber],
    ['版本', draft.version],
    ['工位', draft.station],
    ['型号', draft.sku],
    ['作业人数及角色', draft.workers],
    ['节拍', draft.takt],
  ]

  const stepRows = draft.steps
    .map((step, i) => {
      const r = resolved.get(step.id)
      const imgHtml = r?.dataUrl
        ? `<img class="step-img" src="${r.dataUrl}" alt="步骤 ${i + 1}" />`
        : `<div class="missing">缺图：${esc(r?.error ?? '未选择代表图')}</div>`
      const source = r?.sourceLabel ? `<div class="src">来源：${esc(r.sourceLabel)}</div>` : ''
      const badges = [
        step.isKey ? '关键工序' : '',
        step.role.trim() ? `角色 ${step.role.trim()}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
      return `<tr>
        <td class="cell-idx">${i + 1}</td>
        <td class="cell-img">${imgHtml}${source}</td>
        <td class="cell-cn">${badges ? `<div class="badge">${esc(badges)}</div>` : ''}${esc(step.cn) || '<span class="missing">待确认</span>'}</td>
        <td class="cell-en">${esc(step.en) || '<span class="missing">待确认</span>'}</td>
      </tr>`
    })
    .join('')

  const bomRows =
    draft.bom.length === 0
      ? `<tr><td colspan="4" class="empty">—</td></tr>`
      : draft.bom
          .map(
            (b, i) =>
              `<tr><td>${i + 1}</td><td>${esc(b.name) || '—'}</td><td>${esc(b.spec) || '—'}</td><td>${esc(b.qty) || '—'}</td></tr>`,
          )
          .join('')

  const sign = draft.signOff

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${esc(`${draft.station || '工位'}_${draft.sku || 'SKU'}_${draft.sopNumber || 'SOP'}_${draft.version}`)}</title>
<style>
  @page { size: A4 landscape; margin: 10mm 8mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
    color: #111;
    font-size: 12px;
    line-height: 1.45;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  h1 { margin: 0 0 2px; font-size: 18px; text-align: center; }
  .title-en { text-align: center; font-size: 13px; color: #333; margin-bottom: 8px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { border: 1px solid #333; padding: 5px 6px; vertical-align: top; word-wrap: break-word; }
  th { background: #eef1f3; font-weight: 600; text-align: center; }
  .section-title {
    font-size: 13px; font-weight: 700; margin: 10px 0 4px; padding: 3px 6px;
    background: #dbe3e7; border-left: 4px solid #444;
  }
  .info-table th { width: 13%; }
  .info-table td { width: 20%; }
  .steps-table th:nth-child(1) { width: 5%; }
  .steps-table th:nth-child(2) { width: 24%; }
  .steps-table th:nth-child(3) { width: 35%; }
  .steps-table th:nth-child(4) { width: 36%; }
  .steps-table tr { page-break-inside: avoid; }
  .steps-table thead { display: table-header-group; }
  .step-img { width: 100%; height: auto; display: block; }
  .src { font-size: 10px; color: #555; margin-top: 2px; }
  .badge { font-weight: 700; margin-bottom: 2px; }
  .missing { color: #b00020; font-style: italic; }
  .empty { color: #888; text-align: center; }
  .cell-idx { text-align: center; font-weight: 700; }
  ul { margin: 0; padding-left: 18px; }
  li.empty { list-style: none; color: #888; }
  .sign-table td { width: 20%; height: 30px; }
  .sign-table th { width: 20%; }
  .footer-note { margin-top: 8px; font-size: 10px; color: #666; text-align: center; }
</style>
</head>
<body>
  <h1>${esc(titleCn)} / ${esc(titleEn)}</h1>
  <div class="title-en">${esc(draft.sopNumber) ? `编号 ${esc(draft.sopNumber)} · ` : ''}${esc(draft.version) ? `版本 ${esc(draft.version)}` : ''}</div>

  <table class="info-table">
    <tr>
      ${infoCells.map(([label]) => `<th>${esc(label)}</th>`).join('')}
    </tr>
    <tr>
      ${infoCells.map(([, value]) => `<td>${esc(value) || '<span class="missing">待确认</span>'}</td>`).join('')}
    </tr>
  </table>

  <div class="section-title">工序 / Process Steps</div>
  <table class="steps-table">
    <thead>
      <tr><th>步骤</th><th>代表图 / Image</th><th>中文操作描述 / Operation (CN)</th><th>英文操作描述 / Operation (EN)</th></tr>
    </thead>
    <tbody>${stepRows}</tbody>
  </table>

  <div class="section-title">BOM 物料 / Materials</div>
  <table>
    <thead><tr><th style="width:8%">序号</th><th style="width:30%">物料名称</th><th style="width:40%">规格</th><th style="width:22%">数量</th></tr></thead>
    <tbody>${bomRows}</tbody>
  </table>

  <div class="section-title">工具与防护用品 / Tools &amp; PPE</div>
  <ul>${rowItems(draft.tools)}</ul>

  <div class="section-title">注意事项 / Precautions</div>
  <ul>${rowItems(draft.notes)}</ul>

  <div class="section-title">检查要点 / Inspection Points</div>
  <ul>${rowItems(draft.checks)}</ul>

  <div class="section-title">签核信息 / Sign-off</div>
  <table class="sign-table">
    <tr><th>编制 Prepared</th><th>审核 Reviewed</th><th>批准 Approved</th><th>编码 P/N</th><th>日期 Date</th></tr>
    <tr>
      <td>${esc(sign.preparedBy)}</td>
      <td>${esc(sign.reviewedBy)}</td>
      <td>${esc(sign.approvedBy)}</td>
      <td>${esc(sign.pn)}</td>
      <td>${esc(sign.date)}</td>
    </tr>
  </table>

  <div class="footer-note">本工艺卡由标注工作台生成 · 请打印后签核确认</div>
  <script>window.addEventListener('load', () => { setTimeout(() => window.print(), 200); });</script>
</body>
</html>`
}

/** 下载文件名：工位_SKU_SOP编号_版本 */
export function buildCardFilename(draft: SopCardDraft): string {
  const parts = [draft.station, draft.sku, draft.sopNumber, draft.version]
    .map((s) => s.trim())
    .filter(Boolean)
  return `${parts.join('_') || 'SOP工艺卡'}.html`
}

/** 打开打印窗口并触发浏览器打印（另存为 PDF） */
export function openPrintWindow(html: string): void {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const win = window.open(url, '_blank')
  if (!win) {
    // 弹出被拦截时回退到下载 HTML，由用户打开后打印
    const a = document.createElement('a')
    a.href = url
    a.download = 'SOP工艺卡.html'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
  }
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
