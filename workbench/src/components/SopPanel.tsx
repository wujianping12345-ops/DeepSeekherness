import { useState } from 'react'
import type { SopStep } from '../types'
import { downloadText } from '../utils'

interface Props {
  sops: SopStep[]
  projectLabel: string
  onAddStep: () => void
  onChangeText: (stepId: string, text: string) => void
  onMove: (stepId: string, dir: -1 | 1) => void
  onReorder: (from: number, to: number) => void
  onRemove: (stepId: string) => void
  onGenerateCard: () => void
}

export default function SopPanel(props: Props) {
  const { sops } = props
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

  const handleDownload = () => {
    const lines = sops.map((s, i) => `${i + 1}. ${s.text}`).join('\n')
    const content = `# ${props.projectLabel} 的 SOP 步骤\n\n${lines}\n`
    downloadText('SOP步骤.md', content)
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>SOP 步骤</h2>
        <div className="panel-actions">
          <button className="btn" onClick={props.onAddStep}>
            ＋ 新增步骤
          </button>
          <button
            className="btn"
            onClick={handleDownload}
            disabled={sops.length === 0}
          >
            下载 SOP步骤.md
          </button>
          <button
            className="btn primary"
            onClick={props.onGenerateCard}
            disabled={sops.length === 0}
            title="用当前项目生成 SOP 工艺卡"
          >
            生成 SOP 工艺卡
          </button>
        </div>
      </div>

      {sops.length === 0 ? (
        <p className="muted">暂无步骤，点击「新增步骤」开始逐行录入。</p>
      ) : (
        <ol className="sop-list">
          {sops.map((step, index) => (
            <li
              key={step.id}
              className={`sop-item${dragIndex === index ? ' dragging' : ''}${
                overIndex === index && dragIndex !== index ? ' drag-over' : ''
              }`}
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
              <span className="step-index">{index + 1}</span>
              <input
                className="step-input"
                value={step.text}
                placeholder={`第 ${index + 1} 步`}
                onChange={(e) => props.onChangeText(step.id, e.target.value)}
              />
              <button
                className="icon-btn"
                onClick={() => props.onMove(step.id, -1)}
                disabled={index === 0}
                title="上移"
              >
                ↑
              </button>
              <button
                className="icon-btn"
                onClick={() => props.onMove(step.id, 1)}
                disabled={index === sops.length - 1}
                title="下移"
              >
                ↓
              </button>
              <button
                className="icon-btn danger"
                onClick={() => props.onRemove(step.id)}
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
