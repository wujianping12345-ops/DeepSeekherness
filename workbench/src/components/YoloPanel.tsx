import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Keyframe } from '../types'
import {
  parseClassesTxt,
  runYolo,
  yoloFrameFilename,
  MAX_TOTAL_YOLO,
} from '../yoloAnnotate'
import type { ClassPlan, ProgressEntry, YoloFrame } from '../yoloAnnotate'
import { buildVocXml } from '../export'
import type { Box } from '../types'
import { yoloInfer } from '../localService'
import type { YoloInferResult } from '../localService'

interface Props {
  keyframes: Keyframe[]
  classes: string[]
}

const MOCK_IMG_W = 640
const MOCK_IMG_H = 360

export default function YoloPanel(props: Props) {
  const [modelFile, setModelFile] = useState('best.pt')
  const [classesTxt, setClassesTxt] = useState(props.classes.join('\n'))
  const [scanStep, setScanStep] = useState(5)
  const [confidence, setConfidence] = useState(0.5)
  const [nmsIoU, setNmsIoU] = useState(0.5)
  const [plan, setPlan] = useState<ClassPlan[]>([])
  const [frames, setFrames] = useState<YoloFrame[]>([])
  const [progress, setProgress] = useState<Map<string, ProgressEntry> | null>(null)
  const [totalDetections, setTotalDetections] = useState(0)
  const [msg, setMsg] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [videoPath, setVideoPath] = useState('')
  const [localResult, setLocalResult] = useState<YoloInferResult | null>(null)

  const trainClasses = useMemo(() => parseClassesTxt(classesTxt), [classesTxt])

  useEffect(() => {
    setPlan(trainClasses.map((c) => ({ className: c, target: 0 })))
  }, [trainClasses])

  const total = plan.reduce((s, p) => s + Math.max(0, p.target), 0)
  const planError = total > MAX_TOTAL_YOLO ? `合计 ${total} 超过上限 ${MAX_TOTAL_YOLO}` : null

  const setTarget = useCallback((className: string, value: number) => {
    setPlan((ps) => ps.map((p) => (p.className === className ? { ...p, target: Math.max(0, Math.floor(value) || 0) } : p)))
  }, [])

  const startDetection = () => {
    if (trainClasses.length === 0) { setMsg('请先在类别 TXT 中填写训练类别（每行一个）。'); return }
    if (planError) { setMsg(planError); return }
    if (total === 0) { setMsg('请先为至少一个类别设置目标数量（0 为跳过）。'); return }
    const params = { modelFile, classesFile: 'classes.txt', scanStep, confidence, nmsIoU }
    const res = runYolo(props.keyframes, trainClasses, plan, params)
    setFrames(res.frames)
    setProgress(res.progress)
    setTotalDetections(res.totalDetections)
    setMsg(`全量 YOLO 检测完成（模拟）：${res.frames.length} 帧、${res.totalDetections} 个检测框。`)
  }

  const runLocalInfer = async () => {
    const vp = videoPath.trim()
    if (!vp) { setMsg('请输入本机视频路径（绝对路径或授权目录内相对路径）。'); return }
    if (trainClasses.length === 0) { setMsg('请先在类别 TXT 中填写训练类别。'); return }
    setMsg('本机真实推理中（测试替身检测 + ffmpeg 抽帧）…')
    setLocalResult(null)
    try {
      const targets = plan.filter((p) => p.target > 0).map((p) => ({ className: p.className, target: p.target }))
      const res = await yoloInfer({
        video: vp,
        model: modelFile,
        classes: trainClasses,
        scanStep,
        confidence,
        nmsIoU,
        targets,
        exampleTimes: props.keyframes.map((k) => k.time),
      })
      setLocalResult(res)
      setMsg(`本机真实推理完成：${res.frames.length} 帧、${res.totalDetections} 个检测框，写入 ${res.writtenFiles.length} 个文件。`)
    } catch (e) {
      setMsg(`本机推理失败：${(e as Error).message}`)
    }
  }

  const toggleFrame = (id: string) => {
    setFrames((fs) => fs.map((f) => (f.id === id ? { ...f, selected: !f.selected } : f)))
  }

  const writeOutput = async () => {
    const sel = frames.filter((f) => f.selected && f.detections.length > 0)
    if (sel.length === 0) { setMsg('无可写入的选中帧。'); return }
    setExporting(true)
    setMsg(null)
    try {
      const { default: JSZip } = await import('jszip')
      const zip = new JSZip()
      let n = 0
      for (const f of sel) {
        const filename = yoloFrameFilename(f.time)
        const boxes: Box[] = f.detections.map((d) => ({ id: `d-${f.frameIndex}-${d.classId}`, label: d.className, x: d.x, y: d.y, w: d.w, h: d.h }))
        zip.file(`example/xml/${filename.replace(/\.jpg$/i, '.xml')}`, buildVocXml(filename, boxes, MOCK_IMG_W, MOCK_IMG_H))
        n++
      }
      zip.file('labels.txt', trainClasses.join('\n') + '\n')
      const blob = await zip.generateAsync({ type: 'blob' })
      const u = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = u
      a.download = 'yolo-export.zip'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(u), 10000)
      setMsg(`已写入 ${n} 份 example/xml（同帧多类框合并），并附带 labels.txt；保存到 yolo-export.zip。实际 JPG 捕获需视频（第 2 阶段 captureFrame，本阶段模拟未接入）。`)
    } catch (e) {
      setMsg(`写入失败：${(e as Error).message}`)
    } finally {
      setExporting(false)
    }
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>全量 YOLO</h2>
        <span className="hint">开发测试使用模拟检测结果，不上传真实模型或素材</span>
      </div>

      <div className="annot-grid">
        <div className="annot-block">
          <div className="annot-block-title">本机模型与类别</div>
          <div className="ai-settings">
            <input value={modelFile} onChange={(e) => setModelFile(e.target.value)} placeholder="best.pt 或 *.onnx（文件名）" />
            <span className="hint">类别 TXT（每行一个，按 ID）</span>
          </div>
          <textarea
            className="stage-note"
            rows={4}
            value={classesTxt}
            onChange={(e) => setClassesTxt(e.target.value)}
            placeholder={'开机\n装配\n质检'}
          />
          <div className="tag-list">
            {trainClasses.map((c, i) => (
              <span key={`${c}-${i}`} className="tag">#{i} {c}</span>
            ))}
          </div>
        </div>

        <div className="annot-block">
          <div className="annot-block-title">检测参数</div>
          <div className="ai-settings">
            <label className="rate-label">扫描步长（帧）
              <input type="number" min={1} value={scanStep} onChange={(e) => setScanStep(Math.max(1, Math.floor(Number(e.target.value)) || 5))} />
            </label>
            <label className="rate-label">置信度
              <input type="number" step={0.05} min={0} max={1} value={confidence} onChange={(e) => setConfidence(Math.max(0, Math.min(1, Number(e.target.value))))} />
            </label>
            <label className="rate-label">NMS IoU
              <input type="number" step={0.05} min={0} max={1} value={nmsIoU} onChange={(e) => setNmsIoU(Math.max(0, Math.min(1, Number(e.target.value))))} />
            </label>
          </div>
        </div>

        <div className="annot-block">
          <div className="annot-block-title">按类目标数量（0 跳过，合计最多 500）</div>
          <table className="ai-plan-table">
            <thead><tr><th>类别</th><th>目标</th><th>进度</th></tr></thead>
            <tbody>
              {plan.map((p) => (
                <tr key={p.className}>
                  <td>{p.className}</td>
                  <td><input type="number" min={0} max={500} value={p.target} onChange={(e) => setTarget(p.className, Number(e.target.value))} /></td>
                  <td>{progress ? `${progress.get(p.className)?.got ?? 0}/${progress.get(p.className)?.target ?? 0}` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={`hint${planError ? ' import-error' : ''}`}>合计 {total} / {MAX_TOTAL_YOLO}{planError ? `：${planError}` : ''}</p>
          <div className="export-actions">
            <button className="btn primary" onClick={startDetection}>开始全量检测</button>
          </div>
        </div>

        <div className="annot-block">
          <div className="annot-block-title">本机真实推理（本机服务：ffmpeg 抽帧 + 测试替身检测）</div>
          <div className="ai-settings">
            <input value={videoPath} onChange={(e) => setVideoPath(e.target.value)} placeholder="本机视频路径（授权目录内）" style={{ width: '320px' }} />
            <button className="btn" onClick={() => void runLocalInfer()}>本机真实推理</button>
          </div>
          {localResult && (
            <div className="import-block">
              <p className="hint">模型 {localResult.model}：共 {localResult.frames.length} 帧、{localResult.totalDetections} 个检测框，写入 {localResult.writtenFiles.length} 个文件（example/jpg 与 example/xml）。</p>
              <ul className="doc-list" style={{ maxHeight: '140px', overflowY: 'auto' }}>
                {localResult.writtenFiles.map((f) => <li key={f} className="doc-item"><span className="doc-name">{f}</span></li>)}
              </ul>
            </div>
          )}
        </div>

        {progress && (
          <div className="annot-block">
            <div className="annot-block-title">检测结果（同帧多类框，勾选后写入）</div>
            <div className="export-actions">
              <button className="btn" onClick={writeOutput} disabled={exporting}>写入 example/jpg + example/xml（ZIP）</button>
              <span className="hint">共 {frames.length} 帧、{totalDetections} 个检测框。</span>
            </div>
            {frames.length === 0 ? (
              <p className="muted">无满足条件的检测帧（可降低置信度或增大步长重试）。</p>
            ) : (
              <table className="ai-cand-table">
                <thead><tr><th>选</th><th>#</th><th>时间</th><th>JPG</th><th>检测框（类别@置信度）</th></tr></thead>
                <tbody>
                  {frames.map((f) => (
                    <tr key={f.id}>
                      <td><input type="checkbox" checked={f.selected} onChange={() => toggleFrame(f.id)} /></td>
                      <td>{f.frameIndex}</td>
                      <td>{f.time.toFixed(3)}s</td>
                      <td>{yoloFrameFilename(f.time)}</td>
                      <td>{f.detections.map((d) => `${d.className}@${d.confidence}`).join('、')}</td>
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
