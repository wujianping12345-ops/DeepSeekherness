import { useState } from 'react'
import type { Keyframe, SopStep } from '../types'
import { formatTimeTenths } from '../utils'

interface Props {
  keyframes: Keyframe[]
  sops: SopStep[]
  videoReady: boolean
  selectedKeyframeId: string | null
  onMarkCurrentFrame: () => void
  onJump: (time: number) => void
  onMove: (id: string, dir: -1 | 1) => void
  onReorder: (from: number, to: number) => void
  onRemove: (id: string) => void
  onAssociate: (id: string, sopStepId: string | null) => void
  onSelectKeyframe: (id: string) => void
}

export default function KeyframePanel(props: Props) {
  const { keyframes, sops } = props
  const nonEmptySops = sops.filter((s) => s.text.trim() !== '')
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [overIndex, setOverIndex] = useState<number | null>(null)

  const handleDragStart = (index: number) => (e: React.DragEvent) => {
    setDragIndex(index)
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', String(index))
  }

  const handleDragOver = (index: number) => (e: React.DragEvent) => {
    e.preventDefault()
    if (dragIndex === null || dragIndex === index) return
    if (index !== overIndex) setOverIndex(index)
  }

  const handleDrop = (index: number) => (e: React.DragEvent) => {
    e.preventDefault()
    if (dragIndex !== null && dragIndex !== index) {
      props.onReorder(dragIndex, index)
    }
    setDragIndex(null)
    setOverIndex(null)
  }

  const sopLabel = (id: string): string => {
    const step = sops.find((s) => s.id === id)
    if (!step) return '（步骤已删除）'
    const text = step.text.trim()
    if (!text) return '（步骤已清空）'
    return text.length > 24 ? `${text.slice(0, 24)}…` : text
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>关键帧</h2>
        <div className="panel-actions">
          <span className="hint">非输入区域按 S 也可记录</span>
          <button
            className="btn primary"
            onClick={props.onMarkCurrentFrame}
            disabled={!props.videoReady}
            title={props.videoReady ? '记录当前播放时间' : '请先选择可播放的视频'}
          >
            标记当前帧
          </button>
        </div>
      </div>

      {keyframes.length === 0 ? (
        <p className="muted">
          暂无关键帧。播放视频后点击「标记当前帧」或在非输入区域按 S 记录播放时间。
        </p>
      ) : (
        <ol className="kf-list">
          {keyframes.map((kf, index) => (
            <li
              key={kf.id}
              className={`kf-item${dragIndex === index ? ' dragging' : ''}${
                overIndex === index && dragIndex !== index ? ' drag-over' : ''
              }${kf.id === props.selectedKeyframeId ? ' selected' : ''}`}
              onDragOver={handleDragOver(index)}
              onDrop={handleDrop(index)}
              onDragEnd={() => {
                setDragIndex(null)
                setOverIndex(null)
              }}
            >
              <span
                className="drag-handle"
                draggable
                onDragStart={handleDragStart(index)}
                title="拖动排序"
              >
                ⠿
              </span>
              <span className="kf-index">#{index + 1}</span>
              <span className="kf-time">{formatTimeTenths(kf.time)}</span>
              {(kf.boxes?.length ?? 0) > 0 && (
                <span className="kf-box-count" title="该帧标注框数量">
                  {kf.boxes!.length} 框
                </span>
              )}
              {kf.note && (
                <span className="kf-note" title={kf.note}>
                  {kf.note}
                </span>
              )}
              <button
                className="btn small"
                onClick={() => {
                  props.onSelectKeyframe(kf.id)
                  props.onJump(kf.time)
                }}
                title="选择该帧进行标注并跳回"
              >
                标注
              </button>
              <button
                className="btn small"
                onClick={() => props.onJump(kf.time)}
                title="跳回该时间点"
              >
                跳回
              </button>
              <select
                className="kf-assoc"
                value={kf.sopStepId ?? ''}
                title="关联 SOP 步骤"
                onChange={(e) =>
                  props.onAssociate(kf.id, e.target.value === '' ? null : e.target.value)
                }
              >
                <option value="">（未关联）</option>
                {nonEmptySops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {sopLabel(s.id)}
                  </option>
                ))}
                {kf.sopStepId &&
                  !nonEmptySops.some((s) => s.id === kf.sopStepId) && (
                    <option value={kf.sopStepId} disabled>
                      {sopLabel(kf.sopStepId)}
                    </option>
                  )}
              </select>
              <button
                className="icon-btn"
                onClick={() => props.onMove(kf.id, -1)}
                disabled={index === 0}
                title="上移"
              >
                ↑
              </button>
              <button
                className="icon-btn"
                onClick={() => props.onMove(kf.id, 1)}
                disabled={index === keyframes.length - 1}
                title="下移"
              >
                ↓
              </button>
              <button
                className="icon-btn danger"
                onClick={() => props.onRemove(kf.id)}
                title="移除"
              >
                ✕
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
