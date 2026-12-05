import { useState } from 'react'
import type { Box, Keyframe } from '../types'
import type { ExportResult } from '../export'
import { formatTime } from '../utils'
import ClassPicker from './ClassPicker'

interface Props {
  classes: string[]
  availableClasses: string[]
  selectedKeyframe: Keyframe | null
  selectedBoxId: string | null
  currentLabel: string
  videoReady: boolean
  hasKeyframes: boolean
  exporting: boolean
  exportResult: ExportResult | null
  exportError: string | null
  onCurrentLabelChange: (label: string) => void
  onCreateClass: (name: string) => void
  onRenameClass: (oldName: string, newName: string) => void
  onDeleteClass: (name: string) => void
  onSelectBox: (id: string | null) => void
  onChangeBoxLabel: (boxId: string, label: string) => void
  onDeleteBox: (boxId: string) => void
  onJump: (time: number) => void
  onExport: (mode: 'directory' | 'zip') => void
}

const STATUS_LABEL: Record<string, string> = {
  boxed: '有框',
  unboxed: '无框',
  unverified: '无法核对',
}

function ClassManager(props: {
  classes: string[]
  onRename: (oldName: string, newName: string) => void
  onDelete: (name: string) => void
}) {
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')

  const commit = () => {
    if (editing) {
      const n = draft.trim()
      if (n && n !== editing) props.onRename(editing, n)
    }
    setEditing(null)
  }

  if (props.classes.length === 0) {
    return <p className="muted">暂无类别，画框时可通过「新增类别」创建。</p>
  }

  return (
    <ul className="class-list">
      {props.classes.map((c) => (
        <li key={c} className="class-item">
          {editing === c ? (
            <>
              <input
                className="step-input"
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commit()
                  if (e.key === 'Escape') setEditing(null)
                }}
              />
              <button className="btn small primary" onClick={commit}>
                确定
              </button>
            </>
          ) : (
            <>
              <span className="class-name">{c}</span>
              <button
                className="btn small"
                onClick={() => {
                  setEditing(c)
                  setDraft(c)
                }}
              >
                重命名
              </button>
              <button className="icon-btn danger" title="删除类别" onClick={() => props.onDelete(c)}>
                ✕
              </button>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

export default function AnnotationPanel(props: Props) {
  const boxes: Box[] = props.selectedKeyframe?.boxes ?? []

  const exportDisabled =
    props.exporting || !props.videoReady || !props.hasKeyframes

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>标注与导出</h2>
        <span className="hint">暂停后可画框、选中、移动与缩放；播放时收起画框层</span>
      </div>

      <div className="annot-grid">
        <div className="annot-block">
          <div className="annot-block-title">当前关键帧</div>
          {props.selectedKeyframe ? (
            <div className="annot-kf">
              <span className="kf-time">{formatTime(props.selectedKeyframe.time)}</span>
              <button
                className="btn small"
                onClick={() => props.onJump(props.selectedKeyframe!.time)}
              >
                跳回
              </button>
              <span className="hint">关联 SOP 与手工选择保持稳定</span>
            </div>
          ) : (
            <p className="muted">未选择关键帧：在「关键帧」列表点击一行以标注该帧。</p>
          )}
        </div>

        <div className="annot-block">
          <div className="annot-block-title">当前类别（新框使用）</div>
          <ClassPicker
            value={props.currentLabel}
            options={props.availableClasses}
            placeholder="选择或新增类别"
            onChange={props.onCurrentLabelChange}
            onCreate={props.onCreateClass}
          />
        </div>

        <div className="annot-block">
          <div className="annot-block-title">标注框（{boxes.length}）</div>
          {boxes.length === 0 ? (
            <p className="muted">
              {props.selectedKeyframe
                ? '暂停视频后，在画面上拖动绘制矩形；点击框可选中、拖动移动或拖四角缩放。'
                : '选择关键帧后可在此查看与编辑该帧的标注框。'}
            </p>
          ) : (
            <ul className="box-list">
              {boxes.map((b) => (
                <li
                  key={b.id}
                  className={`box-item${b.id === props.selectedBoxId ? ' selected' : ''}`}
                  onClick={() => props.onSelectBox(b.id)}
                >
                  <span className="box-idx">#{boxes.indexOf(b) + 1}</span>
                  <ClassPicker
                    value={b.label}
                    options={props.availableClasses}
                    onChange={(label) => props.onChangeBoxLabel(b.id, label)}
                    onCreate={props.onCreateClass}
                  />
                  <button
                    className="icon-btn danger"
                    title="删除框（或按 Delete）"
                    onClick={(e) => {
                      e.stopPropagation()
                      props.onDeleteBox(b.id)
                    }}
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="annot-block">
          <div className="annot-block-title">类别清单（重命名/删除不改已有框或 XML）</div>
          <ClassManager
            classes={props.classes}
            onRename={props.onRenameClass}
            onDelete={props.onDeleteClass}
          />
        </div>

        <div className="annot-block">
          <div className="annot-block-title">导出</div>
          <div className="export-actions">
            <button
              className="btn primary"
              disabled={exportDisabled}
              onClick={() => props.onExport('directory')}
            >
              导出到目录
            </button>
            <button
              className="btn"
              disabled={exportDisabled}
              onClick={() => props.onExport('zip')}
            >
              导出 ZIP
            </button>
          </div>
          <p className="hint">
            导出 example/jpg（JPG，无框仅 JPG）、example/xml（同名 VOC XML）、
            labels.txt 与带时间备注的关键帧 TSV；同时间帧复用并合并不重复的框。
          </p>
          {props.exportError && <p className="import-error">{props.exportError}</p>}
          {props.exporting && <p className="hint">导出中…</p>}
          {props.exportResult && (
            <div className="export-result">
              <p className="muted">
                目标：{props.exportResult.target}　新增 {props.exportResult.newCount} 张　
                复用 {props.exportResult.reuseCount} 次
              </p>
              <ul className="export-thumbs">
                {props.exportResult.items.map((it) => (
                  <li key={it.filename} className="export-thumb">
                    {it.thumbnailUrl ? (
                      <a
                        className="thumb-link"
                        href={it.thumbnailUrl}
                        target="_blank"
                        rel="noreferrer"
                        title={`查看原图：${it.filename}`}
                      >
                        <img src={it.thumbnailUrl} alt={it.filename} />
                      </a>
                    ) : (
                      <div className="thumb-placeholder">?</div>
                    )}
                    <span className="thumb-name" title={it.filename}>
                      {it.filename}
                    </span>
                    <span className={`stage-badge ${it.status === 'boxed' ? 'confirmed' : it.status === 'unboxed' ? 'pending-confirm' : 'pending-entry'}`}>
                      {STATUS_LABEL[it.status]}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="hint">点击缩略图可查看原图。</p>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
