import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react'
import type { Box } from '../types'
import { clampBox } from '../imageEdit'
import { createId } from '../storage'

export interface EditorCanvasHandle {
  resetView: () => void
  zoomIn: () => void
  zoomOut: () => void
}

interface Props {
  imageUrl: string | null
  boxes: Box[]
  selectedBoxId: string | null
  mode: 'draw' | 'pan'
  currentLabel: string
  onBoxesChange: (boxes: Box[]) => void
  onSelectBox: (id: string | null) => void
  onZoomChange: (zoom: number) => void
}

type Corner = 'tl' | 'tr' | 'bl' | 'br'

interface Op {
  type: 'draw' | 'move' | 'resize' | 'pan'
  startNx: number
  startNy: number
  startClientX: number
  startClientY: number
  startBox?: Box
  boxId?: string
  corner?: Corner
}

const MIN_SIZE = 0.004
const MIN_ZOOM = 0.05
const MAX_ZOOM = 8

export default forwardRef<EditorCanvasHandle, Props>(function ImageEditorCanvas(props, ref) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null)
  const [viewport, setViewport] = useState({ w: 0, h: 0 })
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const [draft, setDraft] = useState<Box | null>(null)
  const opRef = useRef<Op | null>(null)

  // 缩放/平移/视口/图片尺寸的最新值：原生 wheel 监听与缩放按钮读取这些 ref，
  // 避免事件处理器闭包捕获到过期的 zoom/pan，导致快速滚动或连续点击时画面乱跳。
  const zoomRef = useRef(zoom)
  const panRef = useRef(pan)
  const viewportRef = useRef(viewport)
  const imgSizeRef = useRef(imgSize)
  const onZoomChangeRef = useRef(props.onZoomChange)
  zoomRef.current = zoom
  panRef.current = pan
  viewportRef.current = viewport
  imgSizeRef.current = imgSize
  onZoomChangeRef.current = props.onZoomChange

  useEffect(() => {
    const img = new Image()
    imgRef.current = img
    if (props.imageUrl) {
      img.onload = () => {
        setImgSize({ w: img.naturalWidth, h: img.naturalHeight })
      }
      img.src = props.imageUrl
    } else {
      setImgSize(null)
    }
    return () => {
      img.onload = null
    }
  }, [props.imageUrl])

  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    const sync = () => setViewport({ w: c.clientWidth, h: c.clientHeight })
    sync()
    const ro = new ResizeObserver(sync)
    ro.observe(c)
    return () => ro.disconnect()
  }, [])

  // 同时更新缩放与平移（以及父组件显示的缩放百分比），保证两者始终一致。
  const applyView = useCallback((z: number, p: { x: number; y: number }) => {
    zoomRef.current = z
    panRef.current = p
    setZoom(z)
    setPan(p)
    onZoomChangeRef.current(z)
  }, [])

  const fitView = useCallback(() => {
    const size = imgSizeRef.current
    const vp = viewportRef.current
    if (!size || vp.w === 0) return
    const z = Math.min(vp.w / size.w, vp.h / size.h)
    applyView(z, { x: (vp.w - size.w * z) / 2, y: (vp.h - size.h * z) / 2 })
  }, [applyView])

  useEffect(() => {
    fitView()
  }, [imgSize, viewport.w, viewport.h, fitView])

  // 以画布中心为锚点缩放，图片在放大/缩小时保持居中，不再从左上角乱跳。
  const zoomAt = useCallback(
    (factor: number) => {
      const size = imgSizeRef.current
      const vp = viewportRef.current
      if (!size || vp.w === 0) return
      const cx = vp.w / 2
      const cy = vp.h / 2
      const z = zoomRef.current
      const nz = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z * factor))
      const imgX = (cx - panRef.current.x) / z
      const imgY = (cy - panRef.current.y) / z
      applyView(nz, { x: cx - imgX * nz, y: cy - imgY * nz })
    },
    [applyView],
  )

  useImperativeHandle(
    ref,
    () => ({
      resetView: fitView,
      zoomIn: () => zoomAt(1.25),
      zoomOut: () => zoomAt(1 / 1.25),
    }),
    [fitView, zoomAt],
  )

  // 原生非 passive 的 wheel 监听：React 18 将 wheel 注册为 passive，
  // onWheel 里的 preventDefault 不生效会导致页面滚动；这里用 { passive: false }
  // 真正阻止页面滚动，并读取 ref 中的最新 zoom/pan 以光标为锚点缩放。
  useEffect(() => {
    const c = canvasRef.current
    if (!c) return
    const onWheel = (e: WheelEvent) => {
      const size = imgSizeRef.current
      if (!size) return
      e.preventDefault()
      const rect = c.getBoundingClientRect()
      const cx = e.clientX - rect.left
      const cy = e.clientY - rect.top
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
      const z = zoomRef.current
      const nz = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z * factor))
      const imgX = (cx - panRef.current.x) / z
      const imgY = (cy - panRef.current.y) / z
      applyView(nz, { x: cx - imgX * nz, y: cy - imgY * nz })
    }
    c.addEventListener('wheel', onWheel, { passive: false })
    return () => c.removeEventListener('wheel', onWheel)
  }, [applyView])

  const draw = useCallback(() => {
    const c = canvasRef.current
    if (!c) return
    const ctx = c.getContext('2d')
    if (!ctx) return
    if (c.width !== viewport.w) c.width = viewport.w
    if (c.height !== viewport.h) c.height = viewport.h
    ctx.clearRect(0, 0, c.width, c.height)
    ctx.fillStyle = '#0a0f12'
    ctx.fillRect(0, 0, c.width, c.height)
    const img = imgRef.current
    if (img && imgSize) {
      ctx.save()
      ctx.translate(pan.x, pan.y)
      ctx.scale(zoom, zoom)
      ctx.drawImage(img, 0, 0, imgSize.w, imgSize.h)
      ctx.lineWidth = Math.max(1.5, 1.5 / zoom)
      ctx.font = `${Math.max(12, 12 / zoom)}px sans-serif`
      for (const b of props.boxes) {
        const sel = b.id === props.selectedBoxId
        ctx.strokeStyle = sel ? '#7ce0b5' : '#5fd0a0'
        ctx.fillStyle = sel ? '#7ce0b5' : '#5fd0a0'
        ctx.strokeRect(b.x * imgSize.w, b.y * imgSize.h, b.w * imgSize.w, b.h * imgSize.h)
        ctx.fillText(b.label, b.x * imgSize.w + 2, Math.max(14, b.y * imgSize.h - 2))
        if (sel) {
          const hs = 8 / zoom
          const corners: [number, number][] = [
            [b.x, b.y],
            [b.x + b.w, b.y],
            [b.x, b.y + b.h],
            [b.x + b.w, b.y + b.h],
          ]
          for (const [cx, cy] of corners) {
            ctx.fillStyle = '#7ce0b5'
            ctx.fillRect(cx * imgSize.w - hs / 2, cy * imgSize.h - hs / 2, hs, hs)
          }
        }
      }
      if (draft) {
        ctx.strokeStyle = '#f59e0b'
        ctx.setLineDash([6 / zoom, 4 / zoom])
        ctx.strokeRect(draft.x * imgSize.w, draft.y * imgSize.h, draft.w * imgSize.w, draft.h * imgSize.h)
        ctx.setLineDash([])
      }
      ctx.restore()
    }
  }, [props.boxes, props.selectedBoxId, draft, zoom, pan, imgSize, viewport])

  useEffect(() => {
    draw()
  }, [draw])

  const toNorm = (e: React.MouseEvent) => {
    const c = canvasRef.current
    if (!c || !imgSize) return { x: 0, y: 0 }
    const rect = c.getBoundingClientRect()
    const sx = e.clientX - rect.left - pan.x
    const sy = e.clientY - rect.top - pan.y
    return { x: sx / (imgSize.w * zoom), y: sy / (imgSize.h * zoom) }
  }

  const hitBox = (x: number, y: number): string | null => {
    for (let i = props.boxes.length - 1; i >= 0; i--) {
      const b = props.boxes[i]
      if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return b.id
    }
    return null
  }

  const hitCorner = (b: Box, x: number, y: number, tol: number): Corner | null => {
    const corners: [Corner, number, number][] = [
      ['tl', b.x, b.y],
      ['tr', b.x + b.w, b.y],
      ['bl', b.x, b.y + b.h],
      ['br', b.x + b.w, b.y + b.h],
    ]
    for (const [c, cx, cy] of corners) {
      if (Math.abs(x - cx) <= tol && Math.abs(y - cy) <= tol) return c
    }
    return null
  }

  const onMouseDown = (e: React.MouseEvent) => {
    if (!imgSize || e.button !== 0) return
    const p = toNorm(e)
    const tol = 8 / (imgSize.w * zoom)

    const sel = props.boxes.find((b) => b.id === props.selectedBoxId)
    if (sel) {
      const corner = hitCorner(sel, p.x, p.y, tol)
      if (corner) {
        opRef.current = { type: 'resize', startNx: p.x, startNy: p.y, startClientX: e.clientX, startClientY: e.clientY, boxId: sel.id, corner, startBox: sel }
        return
      }
    }

    const hit = hitBox(p.x, p.y)
    if (hit) {
      props.onSelectBox(hit)
      opRef.current = { type: 'move', startNx: p.x, startNy: p.y, startClientX: e.clientX, startClientY: e.clientY, boxId: hit, startBox: props.boxes.find((b) => b.id === hit) }
      return
    }

    if (props.mode === 'pan') {
      opRef.current = { type: 'pan', startNx: 0, startNy: 0, startClientX: e.clientX, startClientY: e.clientY }
      return
    }

    // draw
    props.onSelectBox(null)
    opRef.current = { type: 'draw', startNx: p.x, startNy: p.y, startClientX: e.clientX, startClientY: e.clientY }
    setDraft({ id: 'draft', label: props.currentLabel, x: p.x, y: p.y, w: 0, h: 0 })
  }

  const onMouseMove = (e: React.MouseEvent) => {
    const op = opRef.current
    if (!op || !imgSize) return
    const p = toNorm(e)
    if (op.type === 'draw') {
      const b = clampBox({ x: Math.min(op.startNx, p.x), y: Math.min(op.startNy, p.y), w: Math.abs(p.x - op.startNx), h: Math.abs(p.y - op.startNy) })
      setDraft({ id: 'draft', label: props.currentLabel, ...b })
    } else if (op.type === 'move' && op.startBox) {
      const dx = p.x - op.startNx
      const dy = p.y - op.startNy
      const b = clampBox({ x: op.startBox.x + dx, y: op.startBox.y + dy, w: op.startBox.w, h: op.startBox.h })
      setDraft({ ...op.startBox, ...b })
    } else if (op.type === 'resize' && op.startBox && op.corner) {
      const b = resizeBox(op.startBox, op.corner, p.x, p.y)
      setDraft({ ...op.startBox, ...b })
    } else if (op.type === 'pan') {
      const np = { x: panRef.current.x + (e.clientX - op.startClientX), y: panRef.current.y + (e.clientY - op.startClientY) }
      panRef.current = np
      setPan(np)
      op.startClientX = e.clientX
      op.startClientY = e.clientY
    }
  }

  const onMouseUp = () => {
    const op = opRef.current
    opRef.current = null
    if (op && imgSize) {
      if (op.type === 'draw' && draft) {
        if (draft.w >= MIN_SIZE && draft.h >= MIN_SIZE) {
          const newBox: Box = { id: createId(), label: props.currentLabel, x: draft.x, y: draft.y, w: draft.w, h: draft.h }
          props.onBoxesChange([...props.boxes, newBox])
        }
      } else if ((op.type === 'move' || op.type === 'resize') && draft && op.boxId) {
        const next = props.boxes.map((b) => (b.id === op.boxId ? { ...b, x: draft.x, y: draft.y, w: draft.w, h: draft.h } : b))
        props.onBoxesChange(next)
      }
    }
    setDraft(null)
  }

  return (
    <canvas
      ref={canvasRef}
      className="editor-canvas"
      style={{ width: '100%', height: '100%', cursor: props.mode === 'pan' ? 'grab' : 'crosshair' }}
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onMouseLeave={() => { opRef.current = null; setDraft(null) }}
    />
  )
})

function resizeBox(b: Box, corner: Corner, nx: number, ny: number): { x: number; y: number; w: number; h: number } {
  const left = b.x
  const right = b.x + b.w
  const top = b.y
  const bottom = b.y + b.h
  let nl = left
  let nr = right
  let nt = top
  let nb = bottom
  if (corner === 'tl') { nl = nx; nt = ny }
  else if (corner === 'tr') { nr = nx; nt = ny }
  else if (corner === 'bl') { nl = nx; nb = ny }
  else { nr = nx; nb = ny }
  return clampBox({ x: Math.min(nl, nr), y: Math.min(nt, nb), w: Math.abs(nr - nl), h: Math.abs(nb - nt) })
}
