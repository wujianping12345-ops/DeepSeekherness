import { useRef, useState } from 'react'
import type {
  ImportedImage,
  Keyframe,
  SopCardBomItem,
  SopCardDraft,
  SopCardImageRef,
  SopCardSignOff,
  SopCardStep,
} from '../types'
import { createId } from '../storage'
import { formatTimeTenths } from '../utils'
import {
  buildCardFilename,
  buildCardPrintHtml,
  collectPendingItems,
  openPrintWindow,
  resolveCardImages,
  type ResolvedStepImage,
} from '../sopCard'

interface Props {
  draft: SopCardDraft | null
  confirmed: SopCardDraft | null
  open: boolean
  keyframes: Keyframe[]
  images: ImportedImage[]
  imageUrls: Record<string, string>
  videoRef: React.RefObject<HTMLVideoElement | null>
  videoReady: boolean
  onToggleOpen: () => void
  onUpdate: (next: SopCardDraft) => void
  onConfirm: () => void
  onDiscard: () => void
  onJump: (time: number) => void
}

function imageRefValue(ref: SopCardImageRef | null): string {
  if (!ref) return ''
  return ref.kind === 'keyframe' ? `kf:${ref.keyframeId}` : `img:${ref.imageId}`
}

function parseImageRefValue(v: string): SopCardImageRef | null {
  if (v.startsWith('kf:')) return { kind: 'keyframe', keyframeId: v.slice(3) }
  if (v.startsWith('img:')) return { kind: 'image', imageId: v.slice(4) }
  return null
}

export default function SopCardPanel(props: Props) {
  const { draft, confirmed } = props
  const [preview, setPreview] = useState<Map<string, ResolvedStepImage> | null>(null)
  const [busy, setBusy] = useState<'preview' | 'export' | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)
  const exportRef = useRef<{ draft: SopCardDraft; resolved: Map<string, ResolvedStepImage> } | null>(null)

  const pending = draft ? collectPendingItems(draft) : []

  const setField = (patch: Partial<SopCardDraft>) => {
    if (!draft) return
    props.onUpdate({ ...draft, ...patch, updatedAt: Date.now() })
  }

  const setSign = (patch: Partial<SopCardSignOff>) => {
    if (!draft) return
    props.onUpdate({ ...draft, signOff: { ...draft.signOff, ...patch }, updatedAt: Date.now() })
  }

  const updateStep = (stepId: string, patch: Partial<SopCardStep>) => {
    if (!draft) return
    props.onUpdate({
      ...draft,
      steps: draft.steps.map((s) => (s.id === stepId ? { ...s, ...patch } : s)),
      updatedAt: Date.now(),
    })
  }

  const moveStep = (stepId: string, dir: -1 | 1) => {
    if (!draft) return
    const index = draft.steps.findIndex((s) => s.id === stepId)
    const to = index + dir
    if (index < 0 || to < 0 || to >= draft.steps.length) return
    const steps = [...draft.steps]
    const [item] = steps.splice(index, 1)
    steps.splice(to, 0, item)
    props.onUpdate({ ...draft, steps, updatedAt: Date.now() })
  }

  const removeStep = (stepId: string) => {
    if (!draft) return
    props.onUpdate({
      ...draft,
      steps: draft.steps.filter((s) => s.id !== stepId),
      updatedAt: Date.now(),
    })
  }

  const addStep = () => {
    if (!draft) return
    const step: SopCardStep = {
      id: createId(),
      sopStepId: null,
      imageRef: null,
      showBoxes: false,
      cn: '',
      en: '',
      isKey: false,
      role: '',
    }
    props.onUpdate({ ...draft, steps: [...draft.steps, step], updatedAt: Date.now() })
  }

  const updateBom = (id: string, patch: Partial<SopCardBomItem>) => {
    if (!draft) return
    props.onUpdate({
      ...draft,
      bom: draft.bom.map((b) => (b.id === id ? { ...b, ...patch } : b)),
      updatedAt: Date.now(),
    })
  }

  const removeBom = (id: string) => {
    if (!draft) return
    props.onUpdate({ ...draft, bom: draft.bom.filter((b) => b.id !== id), updatedAt: Date.now() })
  }

  const addBom = () => {
    if (!draft) return
    props.onUpdate({
      ...draft,
      bom: [...draft.bom, { id: createId(), name: '', spec: '', qty: '' }],
      updatedAt: Date.now(),
    })
  }

  const resolveAll = async () => {
    if (!draft) return
    const resolved = await resolveCardImages(draft, {
      keyframes: props.keyframes,
      images: props.images,
      imageUrls: props.imageUrls,
      video: props.videoRef.current,
      videoReady: props.videoReady,
    })
    return resolved
  }

  const handlePreview = async () => {
    if (!draft) return
    setBusy('preview')
    setFeedback(null)
    try {
      const resolved = await resolveAll()
      setPreview(resolved ?? new Map())
      const errors = [...(resolved?.values() ?? [])].filter((r) => !r.dataUrl)
      setFeedback(
        errors.length > 0
          ? `有 ${errors.length} 个步骤缺图或读图失败，请补图后重试。`
          : '预览已刷新，图示与导出保持一致。',
      )
    } finally {
      setBusy(null)
    }
  }

  const handleExport = async () => {
    if (!draft) return
    setBusy('export')
    setFeedback(null)
    try {
      const resolved = await resolveAll()
      const html = buildCardPrintHtml(draft, resolved ?? new Map())
      const filename = buildCardFilename(draft)
      exportRef.current = { draft, resolved: resolved ?? new Map() }
      // 记录文件名，供打印窗口 title 使用（HTML 内部已写入 title）
      void filename
      openPrintWindow(html)
      setFeedback('已在新窗口打开打印页，请选择「另存为 PDF」完成导出。')
    } finally {
      setBusy(null)
    }
  }

  const handleConfirm = () => {
    props.onConfirm()
    setFeedback('已标记为确认版本，后续修改会生成新草稿等待再次确认。')
  }

  if (!props.open) {
    return (
      <section className="panel sop-card-panel">
        <div className="panel-header">
          <h2>SOP 工艺卡</h2>
          <div className="panel-actions">
            <span className="hint">
              {confirmed ? `已确认版本 ${confirmed.version || '—'}` : '尚无确认版本'}
            </span>
            <button
              className="btn"
              onClick={props.onToggleOpen}
              disabled={!draft && !confirmed}
              title={draft || confirmed ? '打开工艺卡' : '先在 SOP 表格填写步骤'}
            >
              打开工艺卡
            </button>
          </div>
        </div>
        {!draft && !confirmed && (
          <p className="muted">
            在 SOP 步骤中填写内容后，点击上方 SOP 面板的「生成 SOP 工艺卡」创建草稿。
          </p>
        )}
      </section>
    )
  }

  if (!draft) {
    return (
      <section className="panel sop-card-panel">
        <div className="panel-header">
          <h2>SOP 工艺卡</h2>
          <div className="panel-actions">
            <button className="btn" onClick={props.onToggleOpen}>
              收起
            </button>
          </div>
        </div>
        {confirmed ? (
          <div>
            <p className="muted">当前没有可编辑草稿，展示最近一次已确认版本。</p>
            <ConfirmedView draft={confirmed} />
          </div>
        ) : (
          <p className="muted">尚未生成工艺卡。请先填写 SOP 步骤。</p>
        )}
      </section>
    )
  }

  const kfOptions = props.keyframes.map((kf, i) => (
    <option key={kf.id} value={`kf:${kf.id}`}>
      关键帧 #{i + 1} · {formatTimeTenths(kf.time)}
    </option>
  ))
  const imgOptions = props.images.map((img) => (
    <option key={img.id} value={`img:${img.id}`}>
      示范 · {img.name}
    </option>
  ))

  return (
    <section className="panel sop-card-panel">
      <div className="panel-header">
        <h2>SOP 工艺卡</h2>
        <div className="panel-actions">
          <span
            className={`card-status ${draft.confirmed ? 'confirmed' : 'draft'}`}
            title={draft.confirmed ? '该版本已确认' : '草稿，尚未确认'}
          >
            {draft.confirmed ? `已确认 · ${draft.version || '—'}` : '草稿'}
          </span>
          <button className="btn" onClick={props.onToggleOpen}>
            收起
          </button>
        </div>
      </div>

      {pending.length > 0 && (
        <div className="card-pending">
          <strong>待确认项：</strong>
          {pending.map((p) => (
            <span key={p} className="tag warn">
              {p}
            </span>
          ))}
        </div>
      )}

      <div className="card-grid">
        <label className="field">
          <span>中文标题</span>
          <input value={draft.titleCn} onChange={(e) => setField({ titleCn: e.target.value })} />
        </label>
        <label className="field">
          <span>英文标题</span>
          <input value={draft.titleEn} onChange={(e) => setField({ titleEn: e.target.value })} />
        </label>
        <label className="field">
          <span>编号</span>
          <input
            value={draft.sopNumber}
            placeholder="待确认"
            onChange={(e) => setField({ sopNumber: e.target.value })}
          />
        </label>
        <label className="field">
          <span>版本</span>
          <input value={draft.version} onChange={(e) => setField({ version: e.target.value })} />
        </label>
        <label className="field">
          <span>工位</span>
          <input value={draft.station} onChange={(e) => setField({ station: e.target.value })} />
        </label>
        <label className="field">
          <span>型号</span>
          <input value={draft.sku} onChange={(e) => setField({ sku: e.target.value })} />
        </label>
        <label className="field">
          <span>作业人数及角色</span>
          <input
            value={draft.workers}
            placeholder="待确认"
            onChange={(e) => setField({ workers: e.target.value })}
          />
        </label>
        <label className="field">
          <span>节拍</span>
          <input
            value={draft.takt}
            placeholder="待确认"
            onChange={(e) => setField({ takt: e.target.value })}
          />
        </label>
      </div>

      <h3 className="card-section-title">工序步骤</h3>
      {draft.steps.length === 0 ? (
        <p className="muted">暂无步骤，可点击「新增步骤」或回到 SOP 表格补充。</p>
      ) : (
        <div className="card-steps">
          {draft.steps.map((step, index) => {
            const ref = step.imageRef
            const refKf = ref?.kind === 'keyframe' ? props.keyframes.find((k) => k.id === ref.keyframeId) : null
            return (
              <div key={step.id} className="card-step">
                <div className="card-step-head">
                  <span className="step-index">{index + 1}</span>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={step.isKey}
                      onChange={(e) => updateStep(step.id, { isKey: e.target.checked })}
                    />
                    关键工序
                  </label>
                  <label className="field inline">
                    <span>角色</span>
                    <select
                      value={step.role}
                      onChange={(e) => updateStep(step.id, { role: e.target.value })}
                    >
                      <option value="">—</option>
                      <option value="A">A</option>
                      <option value="B">B</option>
                      <option value="A+B">A+B</option>
                    </select>
                  </label>
                  <div className="card-step-actions">
                    <button
                      className="icon-btn"
                      onClick={() => moveStep(step.id, -1)}
                      disabled={index === 0}
                      title="上移"
                    >
                      ↑
                    </button>
                    <button
                      className="icon-btn"
                      onClick={() => moveStep(step.id, 1)}
                      disabled={index === draft.steps.length - 1}
                      title="下移"
                    >
                      ↓
                    </button>
                    <button className="icon-btn danger" onClick={() => removeStep(step.id)} title="移除">
                      ✕
                    </button>
                  </div>
                </div>

                <div className="card-step-image-row">
                  <label className="field grow">
                    <span>代表图</span>
                    <select
                      value={imageRefValue(step.imageRef)}
                      onChange={(e) => updateStep(step.id, { imageRef: parseImageRefValue(e.target.value) })}
                    >
                      <option value="">（无图 · 待确认）</option>
                      {kfOptions.length > 0 && <optgroup label="关键帧">{kfOptions}</optgroup>}
                      {imgOptions.length > 0 && <optgroup label="示范图">{imgOptions}</optgroup>}
                    </select>
                  </label>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={step.showBoxes}
                      onChange={(e) => updateStep(step.id, { showBoxes: e.target.checked })}
                    />
                    显示标注框
                  </label>
                  {refKf && (
                    <button className="btn small" onClick={() => props.onJump(refKf.time)} title="跳回原视频核对">
                      跳回视频
                    </button>
                  )}
                  {ref?.kind === 'keyframe' && refKf && (
                    <span className="hint">来源 {formatTimeTenths(refKf.time)}</span>
                  )}
                  {ref?.kind === 'image' && (
                    <span className="hint">
                      来源 {props.images.find((i) => i.id === ref.imageId)?.name ?? '示范图'}
                    </span>
                  )}
                </div>

                <div className="card-step-text">
                  <label className="field grow">
                    <span>中文操作描述</span>
                    <textarea
                      rows={2}
                      value={step.cn}
                      onChange={(e) => updateStep(step.id, { cn: e.target.value })}
                    />
                  </label>
                  <label className="field grow">
                    <span>英文操作描述</span>
                    <textarea
                      rows={2}
                      value={step.en}
                      placeholder="待确认"
                      onChange={(e) => updateStep(step.id, { en: e.target.value })}
                    />
                  </label>
                </div>
              </div>
            )
          })}
        </div>
      )}
      <div className="card-row-actions">
        <button className="btn small" onClick={addStep}>
          ＋ 新增步骤
        </button>
      </div>

      <h3 className="card-section-title">BOM 物料</h3>
      <table className="card-bom">
        <thead>
          <tr>
            <th>序号</th>
            <th>物料名称</th>
            <th>规格</th>
            <th>数量</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {draft.bom.length === 0 ? (
            <tr>
              <td colSpan={5} className="muted">
                暂无物料，点击「新增物料」。
              </td>
            </tr>
          ) : (
            draft.bom.map((b, i) => (
              <tr key={b.id}>
                <td>{i + 1}</td>
                <td>
                  <input value={b.name} onChange={(e) => updateBom(b.id, { name: e.target.value })} />
                </td>
                <td>
                  <input value={b.spec} onChange={(e) => updateBom(b.id, { spec: e.target.value })} />
                </td>
                <td>
                  <input value={b.qty} onChange={(e) => updateBom(b.id, { qty: e.target.value })} />
                </td>
                <td>
                  <button className="icon-btn danger" onClick={() => removeBom(b.id)} title="删除">
                    ✕
                  </button>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      <div className="card-row-actions">
        <button className="btn small" onClick={addBom}>
          ＋ 新增物料
        </button>
      </div>

      <div className="card-grid two">
        <label className="field">
          <span>工具与防护用品（每行一项）</span>
          <textarea rows={3} value={draft.tools} onChange={(e) => setField({ tools: e.target.value })} />
        </label>
        <label className="field">
          <span>注意事项（每行一项）</span>
          <textarea rows={3} value={draft.notes} onChange={(e) => setField({ notes: e.target.value })} />
        </label>
        <label className="field">
          <span>检查要点（每行一项）</span>
          <textarea rows={3} value={draft.checks} onChange={(e) => setField({ checks: e.target.value })} />
        </label>
      </div>

      <h3 className="card-section-title">签核信息</h3>
      <div className="card-grid">
        <label className="field">
          <span>编制</span>
          <input value={draft.signOff.preparedBy} onChange={(e) => setSign({ preparedBy: e.target.value })} />
        </label>
        <label className="field">
          <span>审核</span>
          <input value={draft.signOff.reviewedBy} onChange={(e) => setSign({ reviewedBy: e.target.value })} />
        </label>
        <label className="field">
          <span>批准</span>
          <input value={draft.signOff.approvedBy} onChange={(e) => setSign({ approvedBy: e.target.value })} />
        </label>
        <label className="field">
          <span>编码 P/N</span>
          <input value={draft.signOff.pn} onChange={(e) => setSign({ pn: e.target.value })} />
        </label>
        <label className="field">
          <span>日期</span>
          <input value={draft.signOff.date} onChange={(e) => setSign({ date: e.target.value })} />
        </label>
      </div>

      <div className="card-preview-actions">
        <button className="btn" onClick={handlePreview} disabled={busy !== null}>
          {busy === 'preview' ? '解析中…' : '刷新预览'}
        </button>
        <button
          className="btn primary"
          onClick={handleExport}
          disabled={busy !== null || draft.steps.length === 0}
        >
          {busy === 'export' ? '导出中…' : '导出 PDF（打印）'}
        </button>
        <button className="btn" onClick={handleConfirm} disabled={draft.steps.length === 0}>
          确认此版本
        </button>
        <button className="btn" onClick={props.onDiscard} title="删除当前草稿">
          删除草稿
        </button>
      </div>
      {feedback && <p className="card-feedback">{feedback}</p>}

      {preview && (
        <div className="card-preview">
          <h3 className="card-section-title">页面预览</h3>
          <div className="card-preview-grid">
            {draft.steps.map((step, i) => {
              const r = preview.get(step.id)
              return (
                <div key={step.id} className="card-preview-step">
                  <div className="card-preview-head">
                    <span className="step-index">{i + 1}</span>
                    {r?.sourceLabel && <span className="hint">来源 {r.sourceLabel}</span>}
                  </div>
                  {r?.dataUrl ? (
                    <img src={r.dataUrl} alt={`步骤 ${i + 1}`} />
                  ) : (
                    <div className="card-preview-missing">{r?.error ?? '未选择代表图'}</div>
                  )}
                  <div className="card-preview-text">
                    <div className="cn">{step.cn || '（中文待确认）'}</div>
                    <div className="en">{step.en || '（English pending）'}</div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {confirmed && confirmed.id !== draft.id && (
        <div className="card-confirmed-note">
          最近确认版本为 {confirmed.version || '—'}
          （{confirmed.confirmedAt ? new Date(confirmed.confirmedAt).toLocaleString() : ''}），当前草稿尚未确认。
        </div>
      )}
    </section>
  )
}

function ConfirmedView({ draft }: { draft: SopCardDraft }) {
  return (
    <div className="card-confirmed-view">
      <p>
        <strong>{draft.titleCn}</strong> {draft.titleEn && `/ ${draft.titleEn}`} · 编号 {draft.sopNumber || '—'} · 版本{' '}
        {draft.version || '—'}
      </p>
      <p className="muted">
        工序 {draft.steps.length} 步 · BOM {draft.bom.length} 项 · 确认于{' '}
        {draft.confirmedAt ? new Date(draft.confirmedAt).toLocaleString() : '—'}
      </p>
    </div>
  )
}
