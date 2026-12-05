import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ImportedImage, Keyframe, SopStep } from '../types'
import {
  classStats,
  validatePlan,
  extractCandidates,
  filterNearDuplicates,
  runAnnotation,
  buildTaskSnapshot,
} from '../aiAnnotate'
import type { AiTaskSnapshot, Candidate, ClassPlan, ProgressEntry } from '../aiAnnotate'
import { loadImageSize, buildVocXml } from '../export'
import { deepseekRun } from '../localService'
import type { DeepSeekRunResult } from '../localService'

interface Props {
  station: string
  sku: string
  sops: SopStep[]
  keyframes: Keyframe[]
  images: ImportedImage[]
  classes: string[]
  imageUrls: Record<string, string>
}

export default function AiPanel(props: Props) {
  const [baseUrl, setBaseUrl] = useState('https://api.deepseek.com/v1')
  const [model, setModel] = useState('deepseek-chat')
  const [apiKey, setApiKey] = useState('')
  const [testStatus, setTestStatus] = useState<string | null>(null)
  const [task, setTask] = useState<AiTaskSnapshot | null>(null)
  const [plan, setPlan] = useState<ClassPlan[]>([])
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [progress, setProgress] = useState<Map<string, ProgressEntry> | null>(null)
  const [calls, setCalls] = useState(0)
  const [msg, setMsg] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [videoPath, setVideoPath] = useState('')
  const [dsResult, setDsResult] = useState<DeepSeekRunResult | null>(null)

  const stats = useMemo(() => classStats(props.images), [props.images])

  useEffect(() => {
    setPlan(props.classes.map((c) => ({ className: c, target: 0 })))
  }, [props.classes])

  const total = plan.reduce((s, p) => s + Math.max(0, p.target), 0)
  const planValid = validatePlan(plan)

  const setTarget = useCallback((className: string, value: number) => {
    setPlan((ps) => ps.map((p) => (p.className === className ? { ...p, target: Math.max(0, Math.floor(value) || 0) } : p)))
  }, [])

  const testConnection = () => {
    setTestStatus('测试中…')
    setTimeout(() => setTestStatus('连接成功（模拟，未发起真实请求）'), 400)
  }

  const copyTask = () => {
    setTask(buildTaskSnapshot(props.station, props.sku, props.sops, props.keyframes, props.images, plan))
    setMsg('已复制人工审核任务快照（含 SOP、关键帧、备注、示范与交付列表）。')
  }

  const startAnnotation = useCallback(() => {
    if (planValid.error) { setMsg(planValid.error); return }
    if (planValid.total === 0) { setMsg('请先为至少一个类别设置目标数量（0 为跳过）。'); return }
    const cands = extractCandidates(props.keyframes, props.images, props.sops)
    const filtered = filterNearDuplicates(cands)
    const res = runAnnotation(filtered, props.classes, plan)
    setCandidates(res.candidates)
    setProgress(res.progress)
    setCalls(res.calls)
    setMsg(`第一轮标注完成：${res.candidates.length} 个候选，模型调用 ${res.calls} 次（含异常重试），模拟数据未发起真实付费调用。`)
  }, [planValid, plan, props.keyframes, props.images, props.sops, props.classes])

  const runLocalDs = async () => {
    const vp = videoPath.trim()
    if (!vp) { setMsg('请输入本机视频路径（授权目录内）。'); return }
    setMsg('本机候选抽取 + 桩调用中（ffmpeg 抽帧 + 桩服务，不发送真实图片、不进行真实付费调用）…')
    setDsResult(null)
    try {
      const res = await deepseekRun({
        video: vp,
        model,
        baseUrl,
        classes: props.classes,
        exampleTimes: props.keyframes.map((k) => k.time),
        count: 10,
      })
      setDsResult(res)
      setMsg(`本机候选完成：${res.total} 个候选（桩调用，未发起真实请求）。`)
    } catch (e) {
      setMsg(`本机候选失败：${(e as Error).message}`)
    }
  }

  const toggleCandidate = (id: string) => {
    setCandidates((cs) => cs.map((c) => (c.id === id ? { ...c, selected: !c.selected } : c)))
  }

  const resampleClass = (className: string) => {
    // 单类补抽：仅针对该类别重新执行一轮（追加候选）
    const cands = extractCandidates(props.keyframes, props.images, props.sops)
    const filtered = filterNearDuplicates(cands)
    const singlePlan: ClassPlan[] = props.classes.map((c) => ({ className: c, target: c === className ? 5 : 0 }))
    const res = runAnnotation(filtered, props.classes, singlePlan)
    setCandidates((cs) => {
      const ids = new Set(cs.map((c) => c.id))
      const added = res.candidates.filter((c) => !ids.has(c.id))
      return [...cs, ...added]
    })
    setMsg(`已对「${className}」执行单类补抽（目标 +5）。`)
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
      const seen = new Set<string>()
      for (const c of sel) {
        const url = props.imageUrls[c.imageId!]
        if (!url) continue
        const base = (c.imageName ?? '').replace(/\.(jpg|jpeg|png)$/i, '')
        if (seen.has(base)) continue
        seen.add(base)
        const size = await loadImageSize(url)
        const boxes = [{ id: 'ai', label: c.resultClass!, x: 0, y: 0, w: 1, h: 1 }]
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
      setMsg(`已生成 ${n} 个 example/xml（保留已有 XML），并附带 labels.txt。`)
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
        <span className="hint">开发测试使用模拟数据，不发起真实付费调用</span>
      </div>

      <div className="annot-grid">
        <div className="annot-block">
          <div className="annot-block-title">本机 DeepSeek 设置（Key 仅当前会话）</div>
          <div className="ai-settings">
            <input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="Base URL" />
            <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="模型" />
            <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="API Key（仅当前会话，不持久化）" />
            <button className="btn small" onClick={testConnection}>测试连接</button>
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
                    <button className="btn small" onClick={() => resampleClass(p.className)} disabled={!progress}>补抽</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={`hint${planValid.error ? ' import-error' : ''}`}>
            合计 {total} / 100{planValid.error ? `：${planValid.error}` : ''}
          </p>
          <div className="export-actions">
            <button className="btn primary" onClick={startAnnotation}>开始第一轮标注</button>
          </div>
        </div>

        <div className="annot-block">
          <div className="annot-block-title">本机真实候选与调用（ffmpeg 抽帧 + 桩服务，不发送真实图片、不进行真实付费调用）</div>
          <div className="ai-settings">
            <input value={videoPath} onChange={(e) => setVideoPath(e.target.value)} placeholder="本机视频路径（授权目录内）" style={{ width: '320px' }} />
            <button className="btn" onClick={() => void runLocalDs()}>本机候选抽取 + 桩调用</button>
          </div>
          {dsResult && (
            <div className="import-block">
              <p className="hint">模型 {dsResult.model}（桩）：共 {dsResult.total} 个候选；默认仅在用户发起时请求外部 API。</p>
              <ul className="doc-list" style={{ maxHeight: '140px', overflowY: 'auto' }}>
                {dsResult.candidates.slice(0, 20).map((c) => (
                  <li key={c.index} className="doc-item">
                    <span className="doc-name">{c.filename}</span>
                    <span className="doc-kind">{c.resultClass}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {progress && (
          <div className="annot-block">
            <div className="annot-block-title">候选列表（按类进度，勾选后生成 XML）</div>
            <div className="export-actions">
              <button className="btn" onClick={generateXml} disabled={exporting}>生成 example/xml（ZIP）</button>
              <span className="hint">模型调用 {calls} 次；同时间帧可计入多个类，局部近重复已过滤。</span>
            </div>
            {candidates.length === 0 ? (
              <p className="muted">无候选。</p>
            ) : (
              <table className="ai-cand-table">
                <thead>
                  <tr><th>选</th><th>#</th><th>来源</th><th>时间/名称</th><th>局部人工框</th><th>运动</th><th>预测类别</th></tr>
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
