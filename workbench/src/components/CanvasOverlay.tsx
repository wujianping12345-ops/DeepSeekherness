import { useCallback, useEffect, useRef, useState } from 'react'
import type { Box } from '../types'
import { clampBox } from '../imageEdit'

interface Props {
  videoRef: React.RefObject<HTMLVideoElement>
  boxes: Box[]
  selectedBoxId: string | null
  /** 播放时收起画框层（禁用绘制与选中） */
  disabled: boolean
  /** 工具：选择/移动 或 画框（决定空白处拖动是否绘制新框） */
  tool: 'select' | 'draw'
  onSelectBox: (id: string | null) => void
  onAddBox: (rect: { x: number; y: number; w: number; h: number }) => void
  /** 拖动移动或四角缩放已有框后回传新矩形 */
  onChangeBox: (id: string, rect: { x: number; y: number; w: number; h: number }) => void
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

type Corner = 'tl' | 'tr' | 'bl' | 'br'

interface Op {
  type: 'draw' | 'move' | 'resize'
  startNx: number
  startNy: number
  boxId: string | null
  corner: Corner | null
  startBox: Box | null
}

/** 归一化最小尺寸，避免误触产生空框 */
const MIN_SIZE = 0.006
/** 角点命中半径（屏幕像素），用于缩放 */
const HANDLE_PX = 9

export default function CanvasOverlay(props: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [draft, setDraft] = useState<Box | null>(null)
  const opRef = useRef<Op | null>(null)

  // 同步画布尺寸到视频显示尺寸
  useEffect(() => {
    const v = props.videoRef.current
    if (!v) return
    const sync = () => setSize({ w: v.clientWidth, h: v.clientHeight })
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(v)
    return () => ro.disconnect()
  }, [props.videoRef])

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    if (canvas.width !== size.w) canvas.width = size.w
    if (canvas.height !== size.h) canvas.height = size.h
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.font = '12px sans-serif'

    // 拖动移动/缩放中的框不再重复绘制旧位置，避免残影
    const editingId = draft ? draft.id : null

    for (const b of props.boxes) {
      if (editingId && b.id === editingId) continue
      const selected = b.id === props.selectedBoxId
      ctx.strokeStyle = selected ? '#34d399' : '#10b981'
      ctx.fillStyle = selected ? '#34d399' : '#10b981'
      ctx.lineWidth = selected ? 3 : 2
      ctx.strokeRect(b.x * size.w, b.y * size.h, b.w * size.w, b.h * size.h)
      ctx.fillText(b.label, b.x * size.w + 3, Math.max(14, b.y * size.h - 3))
      if (selected) drawHandles(ctx, b, size.w, size.h)
    }

    if (draft) {
      const isDrawing = opRef.current?.type === 'draw'
      ctx.strokeStyle = isDrawing ? '#f59e0b' : '#34d399'
      ctx.fillStyle = isDrawing ? '#f59e0b' : '#34d399'
      ctx.lineWidth = 3
      if (isDrawing) ctx.setLineDash([6, 4])
      ctx.strokeRect(draft.x * size.w, draft.y * size.h, draft.w * size.w, draft.h * size.h)
      ctx.setLineDash([])
      ctx.fillText(draft.label, draft.x * size.w + 3, Math.max(14, draft.y * size.h - 3))
      if (!isDrawing) drawHandles(ctx, draft, size.w, size.h)
    }
  }, [props.boxes, props.selectedBoxId, draft, size])

  useEffect(() => {
    draw()
  }, [draw])

  const toNorm = (e: React.MouseEvent) => {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }
    const rect = canvas.getBoundingClientRect()
    return {
      x: (e.clientX - rect.left) / Math.max(1, rect.width),
      y: (e.clientY - rect.top) / Math.max(1, rect.height),
    }
  }

  const hitTest = (x: number, y: number): string | null => {
    for (let i = props.boxes.length - 1; i >= 0; i--) {
      const b = props.boxes[i]
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return b.id
    }
    return null
  }

  const hitCorner = (b: Box, x: number, y: number): Corner | null => {
    const tolX = HANDLE_PX / Math.max(1, size.w)
    const tolY = HANDLE_PX / Math.max(1, size.h)
    const corners: [Corner, number, number][] = [
      ['tl', b.x, b.y],
      ['tr', b.x + b.w, b.y],
      ['bl', b.x, b.y + b.h],
      ['br', b.x + b.w, b.y + b.h],
    ]
    for (const [c, cx, cy] of corners) {
      if (Math.abs(x - cx) <= tolX && Math.abs(y - cy) <= tolY) return c
    }
    return null
  }

  const onMouseDown = (e: React.MouseEvent) => {
    if (props.disabled || e.button !== 0) return
    const p = toNorm(e)

    // 已选中框的四角优先：开始缩放
    const sel = props.boxes.find((b) => b.id === props.selectedBoxId) ?? null
    if (sel) {
      const corner = hitCorner(sel, p.x, p.y)
      if (corner) {
        opRef.current = { type: 'resize', startNx: p.x, startNy: p.y, boxId: sel.id, corner, startBox: sel }
        setDraft({ ...sel })
        return
      }
    }

    // 命中已有框：选中并开始移动
    const hit = hitTest(p.x, p.y)
    if (hit) {
      const box = props.boxes.find((b) => b.id === hit) ?? null
      props.onSelectBox(hit)
      opRef.current = { type: 'move', startNx: p.x, startNy: p.y, boxId: hit, corner: null, startBox: box }
      setDraft(box ? { ...box } : null)
      return
    }

    // 空白处：取消选中；画框工具下开始绘制新框
    props.onSelectBox(null)
    if (props.tool === 'draw') {
      opRef.current = { type: 'draw', startNx: p.x, startNy: p.y, boxId: null, corner: null, startBox: null }
      setDraft({ id: '__draft__', label: '', x: p.x, y: p.y, w: 0, h: 0 })
    }
  }

  const onMouseMove = (e: React.MouseEvent) => {
    const op = opRef.current
    if (!op) return
    const p = toNorm(e)
    if (op.type === 'draw') {
      const x = Math.min(op.startNx, p.x)
      const y = Math.min(op.startNy, p.y)
      setDraft({ id: '__draft__', label: '', x, y, w: Math.abs(p.x - op.startNx), h: Math.abs(p.y - op.startNy) })
    } else if (op.type === 'move' && op.startBox) {
      const dx = p.x - op.startNx
      const dy = p.y - op.startNy
      const b = clampBox({ x: op.startBox.x + dx, y: op.startBox.y + dy, w: op.startBox.w, h: op.startBox.h })
      setDraft({ ...op.startBox, ...b })
    } else if (op.type === 'resize' && op.startBox && op.corner) {
      const b = resizeBox(op.startBox, op.corner, p.x, p.y)
      setDraft({ ...op.startBox, ...b })
    }
  }

  const onMouseUp = () => {
    const op = opRef.current
    opRef.current = null
    if (op && draft) {
      if (op.type === 'draw') {
        if (draft.w >= MIN_SIZE && draft.h >= MIN_SIZE) {
          props.onAddBox({ x: draft.x, y: draft.y, w: draft.w, h: draft.h })
        }
      } else if ((op.type === 'move' || op.type === 'resize') && op.boxId) {
        if (draft.w >= MIN_SIZE && draft.h >= MIN_SIZE) {
          props.onChangeBox(op.boxId, { x: draft.x, y: draft.y, w: draft.w, h: draft.h })
        }
      }
    }
    setDraft(null)
  }

  return (
    <canvas
      ref={canvasRef}
      className={`canvas-overlay${props.disabled ? ' hidden' : ''}`}
      style={{ width: '100%', height: '100%', cursor: props.tool === 'draw' ? 'crosshair' : 'default' }}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onMouseLeave={() => {
        opRef.current = null
        setDraft(null)
      }}
    />
  )
}

/** 绘制选中框的四角缩放手柄 */
function drawHandles(
  ctx: CanvasRenderingContext2D,
  b: Rect,
  w: number,
  h: number,
): void {
  const hs = 8
  const corners: [number, number][] = [
    [b.x, b.y],
    [b.x + b.w, b.y],
    [b.x, b.y + b.h],
    [b.x + b.w, b.y + b.h],
  ]
  ctx.fillStyle = '#34d399'
  for (const [cx, cy] of corners) {
    ctx.fillRect(cx * w - hs / 2, cy * h - hs / 2, hs, hs)
  }
}

/** 按角点拖动缩放，保持对边固定并钳制到 [0,1] */
function resizeBox(b: Box, corner: Corner, nx: number, ny: number): Rect {
  const left = b.x
  const right = b.x + b.w
  const top = b.y
  const bottom = b.y + b.h
  let nl = left
  let nr = right
  let nt = top
  let nb = bottom
  if (corner === 'tl') {
    nl = nx
    nt = ny
  } else if (corner === 'tr') {
    nr = nx
    nt = ny
  } else if (corner === 'bl') {
    nl = nx
    nb = ny
  } else {
    nr = nx
    nb = ny
  }
  return clampBox({ x: Math.min(nl, nr), y: Math.min(nt, nb), w: Math.abs(nr - nl), h: Math.abs(nb - nt) })
}
