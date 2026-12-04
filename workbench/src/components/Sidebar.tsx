import { useState } from 'react'
import type { Project } from '../types'

interface Props {
  projects: Project[]
  activeProjectId: string | null
  sidebarWidth: number
  sidebarCollapsed: boolean
  onAddProject: (station: string, sku: string) => void
  onRemoveProject: (id: string) => void
  onSelectProject: (id: string) => void
  onResizeWidth: (width: number) => void
  onToggleCollapse: () => void
}

export default function Sidebar(props: Props) {
  const [adding, setAdding] = useState(false)
  const [station, setStation] = useState('')
  const [sku, setSku] = useState('')

  const submit = () => {
    const s = station.trim()
    const k = sku.trim()
    if (!s || !k) return
    props.onAddProject(s, k)
    setAdding(false)
    setStation('')
    setSku('')
  }

  const handleRemove = (project: Project) => {
    const label = [project.station, project.sku].filter(Boolean).join(' / ')
    if (window.confirm(`确定移除项目「${label}」？此操作仅从列表移除。`)) {
      props.onRemoveProject(project.id)
    }
  }

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault()
    const startX = e.clientX
    const startWidth = props.sidebarWidth
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const onMove = (ev: MouseEvent) => {
      props.onResizeWidth(startWidth + (ev.clientX - startX))
    }
    const onUp = () => {
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  if (props.sidebarCollapsed) {
    return (
      <aside className="sidebar collapsed">
        <button
          className="collapse-btn"
          onClick={props.onToggleCollapse}
          title="展开侧栏"
        >
          »
        </button>
      </aside>
    )
  }

  return (
    <aside className="sidebar" style={{ width: props.sidebarWidth }}>
      <div className="sidebar-header">
        <h2>标注工作台</h2>
        <button
          className="collapse-btn"
          onClick={props.onToggleCollapse}
          title="收起侧栏"
        >
          «
        </button>
      </div>

      <div className="project-section">
        <h3>项目</h3>
        {props.projects.length === 0 ? (
          <p className="muted">暂无项目</p>
        ) : (
          <ul className="project-list">
            {props.projects.map((p) => (
              <li
                key={p.id}
                className={`project-item${p.id === props.activeProjectId ? ' active' : ''}`}
                onClick={() => props.onSelectProject(p.id)}
              >
                <div className="project-info">
                  <span className="project-name">{p.station}</span>
                  <span className="project-sku">SKU：{p.sku}</span>
                </div>
                <button
                  className="icon-btn danger"
                  title="移除项目"
                  onClick={(e) => {
                    e.stopPropagation()
                    handleRemove(p)
                  }}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}

        {adding ? (
          <div className="add-form">
            <input
              placeholder="工位"
              value={station}
              autoFocus
              onChange={(e) => setStation(e.target.value)}
            />
            <input
              placeholder="SKU"
              value={sku}
              onChange={(e) => setSku(e.target.value)}
            />
            <div className="form-actions">
              <button
                className="btn primary"
                onClick={submit}
                disabled={!station.trim() || !sku.trim()}
              >
                确定
              </button>
              <button
                className="btn"
                onClick={() => {
                  setAdding(false)
                  setStation('')
                  setSku('')
                }}
              >
                取消
              </button>
            </div>
          </div>
        ) : (
          <button className="btn block" onClick={() => setAdding(true)}>
            ＋ 新增项目
          </button>
        )}
      </div>

      <div
        className="sidebar-resize-handle"
        onMouseDown={startResize}
        title="拖动调整宽度"
      />
    </aside>
  )
}
