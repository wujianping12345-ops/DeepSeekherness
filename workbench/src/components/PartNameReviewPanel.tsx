import { useEffect, useMemo, useRef, useState } from 'react'
import type { ImportedImage, Keyframe } from '../types'
import { formatTimeTenths } from '../utils'
import { videoFrameToJpegDataUrl } from '../aiAnnotate'

interface PartNameEntry {
  /** 零件名称（标注框类别名） */
  name: string
  /** 使用该名称的标注框数量 */
  count: number
  /** 代表性示范图 id（优先），无则取关键帧 */
  imageId: string | null
  /** 代表性关键帧 id（仅当无示范图时） */
  keyframeId: string | null
}

interface Props {
  keyframes: Keyframe[]
  images: ImportedImage[]
  imageUrls: Record<string, string>
  videoRef: React.RefObject<HTMLVideoElement | null>
  videoReady: boolean
  onRename: (oldName: string, newName: string) => void
  onJump: (time: number) => void
}

/** 汇总关键帧与示范图标注框的类别名，按名称去重并统计出现次数 */
export function collectPartNames(
  keyframes: Keyframe[],
  images: ImportedImage[],
): PartNameEntry[] {
  const map = new Map<string, PartNameEntry>()
  const addBox = (label: string, imageId: string | null, keyframeId: string | null) => {
    const name = label.trim()
    if (!name) return
    let entry = map.get(name)
    if (!entry) {
      entry = { name, count: 0, imageId: null, keyframeId: null }
      map.set(name, entry)
    }
    entry.count += 1
    if (!entry.imageId && imageId) entry.imageId = imageId
    if (!entry.keyframeId && keyframeId) entry.keyframeId = keyframeId
  }
  for (const img of images) {
    for (const box of img.boxes ?? []) addBox(box.label, img.id, null)
  }
  for (const kf of keyframes) {
    for (const box of kf.boxes ?? []) addBox(box.label, null, kf.id)
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'))
}

/** 单个名称的内联编辑框：回车或失焦提交，Esc 取消 */
function NameCell({ entry, onRename }: { entry: PartNameEntry; onRename: (old: string, next: string) => void }) {
  const [draft, setDraft] = useState(entry.name)
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    if (!editing) setDraft(entry.name)
  }, [entry.name, editing])

  const commit = () => {
    setEditing(false)
    const next = draft.trim()
    if (next && next !== entry.name) onRename(entry.name, next)
    else setDraft(entry.name)
  }

  return (
    <input
      className="part-name-input"
      value={draft}
      title="修改后按回车或失焦确认"
      onChange={(e) => {
        setDraft(e.target.value)
        setEditing(true)
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          commit()
        } else if (e.key === 'Escape') {
          setDraft(entry.name)
          setEditing(false)
        }
      }}
    />
  )
}

export default function PartNameReviewPanel(props: Props) {
  const entries = useMemo(
    () => collectPartNames(props.keyframes, props.images),
    [props.keyframes, props.images],
  )
  const keyframeById = useMemo(
    () => new Map(props.keyframes.map((k) => [k.id, k])),
    [props.keyframes],
  )
  const [frameUrls, setFrameUrls] = useState<Record<string, string>>({})
  const capturedRef = useRef<Set<string>>(new Set())

  // 仅有关键帧标注的名称：从视频抽一帧作为代表图（视频不可用时回退为时间提示）
  useEffect(() => {
    let cancelled = false
    const video = props.videoRef.current
    if (!props.videoReady || !video) return
    const toCapture = entries.filter(
      (e) => !e.imageId && e.keyframeId && !capturedRef.current.has(e.name),
    )
    if (toCapture.length === 0) return
    toCapture.forEach((e) => capturedRef.current.add(e.name))
    void (async () => {
      const next: Record<string, string> = {}
      for (const e of toCapture) {
        const kf = keyframeById.get(e.keyframeId!)
        if (!kf) continue
        try {
          next[e.name] = await videoFrameToJpegDataUrl(video, kf.time, 320)
        } catch {
          /* 视频帧抽取失败时保留时间提示 */
        }
        if (cancelled) return
      }
      if (!cancelled) setFrameUrls((prev) => ({ ...prev, ...next }))
    })()
    return () => {
      cancelled = true
    }
  }, [entries, keyframeById, props.videoRef, props.videoReady])

  return (
    <section className="panel part-name-panel">
      <div className="panel-header">
        <h2>零件名称纠错</h2>
        <span className="hint">生成工艺卡前，核对照片并直接修改零件名称</span>
      </div>

      {entries.length === 0 ? (
        <p className="muted">暂无零件名称（项目里还没有标注框，先画框或导入示范图）。</p>
      ) : (
        <ul className="part-name-list">
          {entries.map((entry) => {
            const keyframe = entry.keyframeId ? keyframeById.get(entry.keyframeId) : null
            const imageUrl = entry.imageId ? props.imageUrls[entry.imageId] : ''
            const frameUrl = !entry.imageId && entry.keyframeId ? frameUrls[entry.name] : ''
            return (
              <li key={entry.name} className="part-name-item">
                <div className="part-name-thumb">
                  {imageUrl ? (
                    <img src={imageUrl} alt={entry.name} />
                  ) : frameUrl ? (
                    <img src={frameUrl} alt={entry.name} />
                  ) : (
                    <div className="thumb-placeholder">
                      {keyframe ? `视频帧 ${formatTimeTenths(keyframe.time)}` : '—'}
                    </div>
                  )}
                </div>
                <div className="part-name-body">
                  <NameCell entry={entry} onRename={props.onRename} />
                  <span className="hint">× {entry.count} 个标注框</span>
                </div>
                {keyframe && (
                  <button
                    className="btn small"
                    onClick={() => props.onJump(keyframe.time)}
                    title="跳回视频核对"
                  >
                    跳回视频
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
