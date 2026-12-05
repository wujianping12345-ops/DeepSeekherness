import { useCallback, useEffect, useRef, useState } from 'react'
import type { Box } from '../types'

interface Props {
  videoRef: React.RefObject<HTMLVideoElement>
  boxes: Box[]
  selectedBoxId: string | null
  /** 播放时收起画框层（禁用绘制与选中） */
  disabled: boolean
  onSelectBox: (id: string | null) => void
  onAddBox: (rect: { x: number; y: number; w: number; h: number }) => void
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

const MIN_SIZE = 0.006 // 归一化最小尺寸，避免误触产生空框

export default function CanvasOverlay(props: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const [draft, setDraft] = useState<Rect | null>(null)
  const startRef = useRef<{ x: number; y: number; drawing: boolean } | null>(null)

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

    // 开始画新框（拖动中）时先不显示已有框，避免遮挡新框
    if (!draft) {
      for (const b of props.boxes) {
        const selected = b.id === props.selectedBoxId
        ctx.strokeStyle = selected ? '#7ce0b5' : '#5fd0a0'
        ctx.fillStyle = selected ? '#7ce0b5' : '#5fd0a0'
        ctx.lineWidth = selected ? 3 : 2
        ctx.strokeRect(b.x * size.w, b.y * size.h, b.w * size.w, b.h * size.h)
        ctx.fillText(b.label, b.x * size.w + 3, Math.max(14, b.y * size.h - 3))
      }
    }

    if (draft) {
      ctx.strokeStyle = '#f59e0b'
      ctx.setLineDash([6, 4])
      ctx.lineWidth = 2
      ctx.strokeRect(draft.x * size.w, draft.y * size.h, draft.w * size.w, draft.h * size.h)
      ctx.setLineDash([])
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

  const onMouseDown = (e: React.MouseEvent) => {
    if (props.disabled || e.button !== 0) return
    const p = toNorm(e)
    const hit = hitTest(p.x, p.y)
    if (hit) {
      props.onSelectBox(hit)
      startRef.current = { x: p.x, y: p.y, drawing: false }
      return
    }
    props.onSelectBox(null)
    startRef.current = { x: p.x, y: p.y, drawing: true }
    setDraft({ x: p.x, y: p.y, w: 0, h: 0 })
  }

  const onMouseMove = (e: React.MouseEvent) => {
    if (!startRef.current) return
    const p = toNorm(e)
    if (startRef.current.drawing) {
      const x = Math.min(startRef.current.x, p.x)
      const y = Math.min(startRef.current.y, p.y)
      setDraft({ x, y, w: Math.abs(p.x - startRef.current.x), h: Math.abs(p.y - startRef.current.y) })
    }
  }

  const onMouseUp = () => {
    if (startRef.current?.drawing && draft) {
      if (draft.w >= MIN_SIZE && draft.h >= MIN_SIZE) {
        props.onAddBox({ x: draft.x, y: draft.y, w: draft.w, h: draft.h })
      }
    }
    startRef.current = null
    setDraft(null)
  }

  return (
    <canvas
      ref={canvasRef}
      className={`canvas-overlay${props.disabled ? ' hidden' : ''}`}
      style={{ width: '100%', height: '100%' }}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onMouseLeave={() => {
        startRef.current = null
        setDraft(null)
      }}
    />
  )
}
