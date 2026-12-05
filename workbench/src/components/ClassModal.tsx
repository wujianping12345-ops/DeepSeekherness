import { useMemo, useState } from 'react'

interface Props {
  open: boolean
  options: string[]
  value: string
  onPick: (label: string) => void
  onCreate: (label: string) => void
  onClose: () => void
}

export default function ClassModal(props: Props) {
  const [search, setSearch] = useState('')
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return props.options
    return props.options.filter((c) => c.toLowerCase().includes(q))
  }, [search, props.options])

  if (!props.open) return null

  const exactExists = props.options.some((c) => c === search.trim()) || !search.trim()

  return (
    <div className="modal-backdrop" onClick={props.onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span>选择或新增类别</span>
          <button className="icon-btn" onClick={props.onClose}>✕</button>
        </div>
        <input
          className="modal-search"
          autoFocus
          placeholder="搜索类别…（回车新增）"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const t = search.trim()
              if (t) {
                props.onCreate(t)
                props.onPick(t)
              }
            } else if (e.key === 'Escape') {
              props.onClose()
            }
          }}
        />
        <div className="modal-list">
          {!exactExists && search.trim() && (
            <button className="modal-item create" onClick={() => { props.onCreate(search.trim()); props.onPick(search.trim()) }}>
              ＋ 新增「{search.trim()}」
            </button>
          )}
          {filtered.map((c) => (
            <button
              key={c}
              className={`modal-item${c === props.value ? ' selected' : ''}`}
              onClick={() => { props.onPick(c); props.onClose() }}
            >
              {c}
            </button>
          ))}
          {filtered.length === 0 && <p className="muted modal-empty">无匹配类别</p>}
        </div>
        <div className="modal-hint">1–9 可快速选择前 9 个类别</div>
      </div>
    </div>
  )
}
