import { useState } from 'react'
import type { StageId } from '../types'
import type { StageView } from '../stages'

interface Props {
  views: StageView[]
  onConfirm: (id: StageId) => void
  onNoteChange: (id: StageId, note: string) => void
}

const STATUS_BADGE: Record<StageView['status'], { text: string; className: string }> = {
  'pending-entry': { text: '待进入', className: 'stage-badge pending-entry' },
  'pending-confirm': { text: '待确认', className: 'stage-badge pending-confirm' },
  confirmed: { text: '已确认', className: 'stage-badge confirmed' },
}

export default function StagePanel(props: Props) {
  const [collapsed, setCollapsed] = useState(false)

  return (
    <section className="panel">
      <div className={`panel-header${collapsed ? ' collapsed' : ''}`}>
        <h2>四阶段流程</h2>
        <div className="panel-actions">
          <span className="hint">按顺序确认，交付需人工确认</span>
          <button
            className="collapse-btn"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? '展开四阶段流程' : '收起四阶段流程'}
            aria-expanded={!collapsed}
          >
            {collapsed ? '▸' : '▾'}
          </button>
        </div>
      </div>
      {!collapsed && (
      <ol className="stage-list">
        {props.views.map((view, index) => {
          const badge = STATUS_BADGE[view.status]
          const confirmLabel = view.id === 'delivery' ? '人工确认交付' : '确认'
          return (
            <li key={view.id} className={`stage-item ${view.status}`}>
              <span className="stage-index">{index + 1}</span>
              <div className="stage-body">
                <div className="stage-title-row">
                  <span className="stage-name">{view.label}</span>
                  <span className={badge.className}>{badge.text}</span>
                </div>
                <p className="stage-desc muted">{view.description}</p>
                {view.blockedReason && (
                  <p className="stage-blocked">阻塞原因：{view.blockedReason}</p>
                )}
                <textarea
                  className="stage-note"
                  rows={2}
                  placeholder="备注（按项目保存）"
                  value={view.note}
                  onChange={(e) => props.onNoteChange(view.id, e.target.value)}
                />
                {view.status === 'pending-confirm' && (
                  <div className="stage-actions">
                    <button className="btn primary small" onClick={() => props.onConfirm(view.id)}>
                      {confirmLabel}
                    </button>
                  </div>
                )}
              </div>
            </li>
          )
        })}
      </ol>
      )}
    </section>
  )
}
