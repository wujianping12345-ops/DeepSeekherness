import { useState } from 'react'

interface Props {
  value: string
  options: string[]
  onChange: (value: string) => void
  onCreate: (name: string) => void
  placeholder?: string
}

const CREATE_VALUE = '__create__'

export default function ClassPicker(props: Props) {
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')

  const allOptions = Array.from(new Set([...(props.value ? [props.value] : []), ...props.options]))

  const handleSelect = (v: string) => {
    if (v === CREATE_VALUE) {
      setCreating(true)
      setName('')
      return
    }
    props.onChange(v)
  }

  const confirmCreate = () => {
    const n = name.trim()
    if (!n) {
      setCreating(false)
      return
    }
    props.onCreate(n)
    props.onChange(n)
    setCreating(false)
    setName('')
  }

  return (
    <span className="class-picker">
      {creating ? (
        <span className="class-picker-create">
          <input
            autoFocus
            value={name}
            placeholder="输入新类别名"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') confirmCreate()
              if (e.key === 'Escape') setCreating(false)
            }}
          />
          <button className="btn small primary" onClick={confirmCreate} disabled={!name.trim()}>
            确定
          </button>
          <button className="btn small" onClick={() => setCreating(false)}>
            取消
          </button>
        </span>
      ) : (
        <select value={props.value} onChange={(e) => handleSelect(e.target.value)}>
          {props.value === '' && <option value="">{props.placeholder ?? '选择类别'}</option>}
          {allOptions.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
          <option value={CREATE_VALUE}>＋ 新增类别…</option>
        </select>
      )}
    </span>
  )
}
