import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import type { ImportedImage, Keyframe, SopStep, Box } from '../types'
import {
  classStats,
  validatePlan,
  extractCandidates,
  filterNearDuplicates,
  runAnnotation,
  buildTaskSnapshot,
  testDeepSeekConnection,
  imageUrlToJpegDataUrl,
  videoFrameToJpegDataUrl,
  COST_CAP_CNY,
} from '../aiAnnotate'
import type { AiTaskSnapshot, Candidate, ClassPlan, ProgressEntry } from '../aiAnnotate'
import { loadImageSize, buildVocXml } from '../export'

interface Props {
  station: string
  sku: string
  sops: SopStep[]
  keyframes: Keyframe[]
  images: ImportedImage[]
  classes: string[]
  imageUrls: Record<string, string>
  videoRef: RefObject<HTMLVideoElement>
}

export default function AiPanel(props: Props) {
  const [baseUrl, setBaseUrl] = useState('https://api.deepseek.com')
  const [model, setModel] = useState('deepseek-flash')
  const [apiKey, setApiKey] = useState('')
  const [testStatus, setTestStatus] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [task, setTask] = useState<AiTaskSnapshot | null>(null)
  const [plan, setPlan] = useState<ClassPlan[]>([])
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [progress, setProgress] = useState<Map<string, ProgressEntry> | null>(null)
  const [calls, setCalls] = useState(0)
  const [spentCny, setSpentCny] = useState(0)
  const [running, setRunning] = useState(false)
  const [runInfo, setRunInfo] = useState<{ processed: number; total: number; spentCny: number } | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  const stats = useMemo(() => classStats(props.images), [props.images])

  useEffect(() => {
    setPlan(props.classes.map((c) => ({ className: c, target: 0 })))
  }, [props.classes])

  const total = plan.reduce((s, p) => s + Math.max(0, p.target), 0)
  const planValid = validatePlan(plan)

  const setTarget = useCallback((className: string, value: number) => {
    setPlan((ps) => ps.map((p) => (p.className === className ? { ...p, target: Math.max(0, Math.floor(value) || 0) } : p)))
  }, [])

  const getFrame = useCallback(
    async (cand: Candidate): Promise<string | null> => {
      if (cand.source === '图片' && cand.imageId) {
        const url = props.imageUrls[cand.imageId]
        if (!url) return null
        try {
          return await imageUrlToJpegDataUrl(url)
        } catch {
          return null
        }
      }
      if (cand.source === '关键帧' && cand.time != null && props.videoRef.current) {
        try {
          return await videoFrameToJpegDataUrl(props.videoRef.current, cand.time)
        } catch {
          return null
        }
      }
      return null
    },
    [props.imageUrls, props.videoRef],
  )

  const testConnection = async () => {
    if (!apiKey.trim()) {
      setTestStatus('请先填写 API Key。')
      return
    }
    setTesting(true)
    setTestStatus('测试中…')
    const res = await testDeepSeekConnection(baseUrl, model, apiKey.trim())
    setTesting(false)
    setTestStatus(res.ok ? `连接成功（约 ¥${res.spentCny.toFixed(4)}）` : `连接失败：${res.message}`)
  }

  const copyTask = () => {
    setTask(buildTaskSnapshot(props.station, props.sku, props.sops, props.keyframes, props.images, plan))
    setMsg('已复制人工审核任务快照（含 SOP、关键帧、备注、示范与交付列表）。')
  }

  const startAnnotation = async () => {
    if (planValid.error) { setMsg(planValid.error); return }
    if (planValid.total === 0) { setMsg('请先为至少一个类别设置目标数量（0 为跳过）。'); return }
    if (!apiKey.trim()) { setMsg('请先填写 API Key（仅当前会话）。'); return }

    const cands = extractCandidates(props.keyframes, props.images, props.sops)
    const filtered = filterNearDuplicates(cands)
    const sops = props.sops.filter((s) => s.text.trim()).map((s) => s.text.trim())
    const controller = new AbortController()
    abortRef.current = controller

    setRunning(true)
    setMsg(null)
    setRunInfo({ processed: 0, total: filtered.length, spentCny: 0 })
    try {
      const res = await runAnnotation(filtered, {
        baseUrl,
        model,
        apiKey: apiKey.trim(),
        classes: props.classes,
        plan,
        sops,
        getFrame,
        onProgress: (info) => setRunInfo(info),
        signal: controller.signal,
      })
      setCandidates(res.candidates)
      setProgress(res.progress)
      setCalls(res.calls)
      setSpentCny(res.spentCny)
      const parts = [`第一轮标注完成：${res.candidates.length} 个候选，模型调用 ${res.calls} 次，成本 ¥${res.spentCny.toFixed(2)}。`]
      if (res.aborted) parts.push('已手动停止。')
      else {
        if (res.reachedCap) parts.push(`已达成本上限 ¥${COST_CAP_CNY}，提前停止。`)
        if (res.skippedNoFrame > 0) parts.push(`${res.skippedNoFrame} 个候选因无可用画面（未选择视频/图片）跳过。`)
      }
      setMsg(parts.join(' '))
    } catch (e) {
      setMsg(`标注失败：${(e as Error).message}`)
    } finally {
      setRunning(false)
      setRunInfo(null)
      abortRef.current = null
    }
  }

  const stopAnnotation = () => {
    abortRef.current?.abort()
    setMsg('正在停止当前标注…')
  }

  const toggleCandidate = (id: string) => {
    setCandidates((cs) => cs.map((c) => (c.id === id ? { ...c, selected: !c.selected } : c)))
  }

  const resampleClass = async (className: string) => {
    if (!apiKey.trim()) { setMsg('请先填写 API Key（仅当前会话）。'); return }
    const cands = extractCandidates(props.keyframes, props.images, props.sops)
    const filtered = filterNearDuplicates(cands)
    const singlePlan: ClassPlan[] = props.classes.map((c) => ({ className: c, target: c === className ? 5 : 0 }))
    const sops = props.sops.filter((s) => s.text.trim()).map((s) => s.text.trim())
    const controller = new AbortController()
    abortRef.current = controller

    setRunning(true)
    setMsg(null)
    setRunInfo({ processed: 0, total: filtered.length, spentCny: 0 })
    try {
      const res = await runAnnotation(filtered, {
        baseUrl,
        model,
        apiKey: apiKey.trim(),
        classes: props.classes,
        plan: singlePlan,
        sops,
        getFrame,
        onProgress: (info) => setRunInfo(info),
        signal: controller.signal,
      })
      setCandidates((cs) => {
        const ids = new Set(cs.map((c) => c.id))
        const added = res.candidates.filter((c) => !ids.has(c.id))
        return [...cs, ...added]
      })
      setCalls((n) => n + res.calls)
      setSpentCny((n) => n + res.spentCny)
      const parts = [`已对「${className}」执行单类补抽（目标 +5），本次成本 ¥${res.spentCny.toFixed(2)}。`]
      if (res.aborted) parts.push('已手动停止。')
      else if (res.reachedCap) parts.push(`已达成本上限 ¥${COST_CAP_CNY}，提前停止。`)
      setMsg(parts.join(' '))
    } catch (e) {
      setMsg(`补抽失败：${(e as Error).message}`)
    } finally {
      setRunning(false)
      setRunInfo(null)
      abortRef.current = null
    }
  }

  const generateXml = async () => {
    const sel = candidates.filter((c) => c.selected && c.resultClass && c.source === '图片' && c.imageId)
    if (sel.length === 0) { setMsg('无可生成 XML 的选中图片候选（需来源为图片且已标注类别）。'); return }
    setExporting(true)
    setMsg(null)
    try {
      const { default: JSZip } = await import('jszip')
      const zip = new JSZip()
      let n = 0
      let withBoxes = 0
      const seen = new Set<string>()
      for (const c of sel) {
        const url = props.imageUrls[c.imageId!]
        if (!url) continue
        const base = (c.imageName ?? '').replace(/\.(jpg|jpeg|png)$/i, '')
        if (seen.has(base)) continue
        seen.add(base)
        const size = await loadImageSize(url)
        // 优先使用模型返回的真实目标框；模型未输出框时回退为整图占位框
        const boxes: Box[] = (c.boxes && c.boxes.length > 0
          ? c.boxes
          : [{ x: 0, y: 0, w: 1, h: 1 }]
        ).map((b, i) => ({ id: `ai-${i}`, label: c.resultClass!, x: b.x, y: b.y, w: b.w, h: b.h }))
        if (c.boxes && c.boxes.length > 0) withBoxes++
        zip.file(`example/xml/${base}.xml`, buildVocXml(`${base}.jpg`, boxes, size.w, size.h))
        n++
      }
      zip.file('labels.txt', [...new Set(sel.map((c) => c.resultClass!))].join('\n') + '\n')
      const blob = await zip.generateAsync({ type: 'blob' })
      const u = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = u
      a.download = 'example-xml.zip'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(u), 10000)
      const boxNote = withBoxes > 0 ? `，其中 ${withBoxes} 张带真实目标框` : '，模型未输出目标框，回退整图占位框'
      setMsg(`已生成 ${n} 个 example/xml（保留已有 XML，${boxNote}），并附带 labels.txt。`)
    } catch (e) {
      setMsg(`生成失败：${(e as Error).message}`)
    } finally {
      setExporting(false)
    }
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>第一轮 AI 标注</h2>
        <span className="hint">真实 DeepSeek 调用，Key 仅当前会话，单次运行成本上限 ¥{COST_CAP_CNY}</span>
      </div>

      <div className="annot-grid">
        <div className="annot-block">
          <div className="annot-block-title">本机 DeepSeek 设置（Key 仅当前会话）</div>
          <div className="ai-settings">
            <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="Base URL" />
            <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="模型" />
            <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="API Key（仅当前会话，不持久化）" />
            <button className="btn small" onClick={testConnection} disabled={testing}>{testing ? '测试中…' : '测试连接'}</button>
            {testStatus && <span className="hint">{testStatus}</span>}
          </div>
        </div>

        <div className="annot-block">
          <div className="annot-block-title">人工审核任务</div>
          <div className="export-actions">
            <button className="btn" onClick={copyTask}>复制人工审核任务</button>
          </div>
          {task && (
            <div className="task-snapshot">
              <p className="muted">工位 {task.station} / SKU {task.sku}，SOP {task.sops.length} 步、关键帧 {task.keyframes.length} 个、示范 {task.examples.length} 条。</p>
              <ul className="doc-list">
                {task.deliveryList.map((d) => <li key={d} className="doc-item"><span className="doc-name">{d}</span></li>)}
              </ul>
            </div>
          )}
        </div>

        <div className="annot-block">
          <div className="annot-block-title">按类样本与目标数量（0 跳过，合计最多 100）</div>
          <table className="ai-plan-table">
            <thead>
              <tr><th>类别</th><th>人工样本</th><th>目标新增</th><th>进度</th><th>补抽</th></tr>
            </thead>
            <tbody>
              {plan.map((p) => (
                <tr key={p.className}>
                  <td>{p.className}</td>
                  <td>{stats.get(p.className) ?? 0}</td>
                  <td>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={p.target}
                      onChange={(e) => setTarget(p.className, Number(e.target.value))}
                    />
                  </td>
                  <td>
                    {progress ? `${progress.get(p.className)?.got ?? 0}/${progress.get(p.className)?.target ?? 0}` : '—'}
                  </td>
                  <td>
                    <button className="btn small" onClick={() => resampleClass(p.className)} disabled={!progress || running}>补抽</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={`hint${planValid.error ? ' import-error' : ''}`}>
            合计 {total} / 100{planValid.error ? `：${planValid.error}` : ''}
          </p>
          <div className="export-actions">
            <button className="btn primary" onClick={startAnnotation} disabled={running}>{running ? '标注中…' : '开始第一轮标注'}</button>
            {running && <button className="btn" onClick={stopAnnotation}>停止</button>}
            {runInfo && <span className="hint">已处理 {runInfo.processed}/{runInfo.total}，累计成本 ¥{runInfo.spentCny.toFixed(2)}</span>}
          </div>
        </div>

        {progress && (
          <div className="annot-block">
            <div className="annot-block-title">候选列表（按类进度，勾选后生成 XML）</div>
            <div className="export-actions">
              <button className="btn" onClick={generateXml} disabled={exporting}>生成 example/xml（ZIP）</button>
              <span className="hint">模型调用 {calls} 次，累计成本 ¥{spentCny.toFixed(2)}；同时间帧可计入多个类，局部近重复已过滤。</span>
            </div>
            {candidates.length === 0 ? (
              <p className="muted">无候选。</p>
            ) : (
              <table className="ai-cand-table">
                <thead>
                  <tr><th>选</th><th>#</th><th>来源</th><th>时间/名称</th><th>局部人工框</th><th>运动</th><th>预测类别</th><th>目标框</th></tr>
                </thead>
                <tbody>
                  {candidates.map((c) => (
                    <tr key={c.id} className={c.resultClass ? 'has-result' : ''}>
                      <td><input type="checkbox" checked={c.selected} onChange={() => toggleCandidate(c.id)} /></td>
                      <td>{c.frameIndex}</td>
                      <td>{c.source}</td>
                      <td>{c.source === '图片' ? c.imageName : (c.time ?? 0).toFixed(2) + 's'}</td>
                      <td>{c.nearManual ? '是' : '否'}</td>
                      <td>{c.motion.toFixed(2)}</td>
                      <td>{c.resultClass ?? '—'}</td>
                      <td>{c.boxes && c.boxes.length > 0 ? c.boxes.length : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {msg && <p className="import-feedback">{msg}</p>}
      </div>
    </section>
  )
}
