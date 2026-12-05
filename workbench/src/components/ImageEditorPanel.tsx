import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Box, ImportedImage, SopStep } from '../types'
import { buildClassOptions } from '../imageEdit'
import { buildVocXml, buildYoloTxt, buildYoloClasses, buildLabelsText, loadImageSize } from '../export'
import ImageEditorCanvas from './ImageEditorCanvas'
import type { EditorCanvasHandle } from './ImageEditorCanvas'
import ClassModal from './ClassModal'

interface Props {
  images: ImportedImage[]
  imageUrls: Record<string, string>
  classes: string[]
  history: string[]
  importLabels: string[]
  sops: SopStep[]
  onSaveImage: (imageId: string, boxes: Box[]) => void
  onCreateClass: (name: string) => void
  onLoadImages: (files: File[]) => void
}

function downloadFile(filename: string, text: string, type = 'text/plain'): void {
  const blob = new Blob([text], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

export default function ImageEditorPanel(props: Props) {
  const [index, setIndex] = useState(0)
  const [boxes, setBoxes] = useState<Box[]>([])
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null)
  const [mode, setMode] = useState<'draw' | 'pan'>('draw')
  const [zoom, setZoom] = useState(1)
  const [currentLabel, setCurrentLabel] = useState('')
  const [classModal, setClassModal] = useState(false)
  const [filterClass, setFilterClass] = useState('')
  const [saveStatus, setSaveStatus] = useState<'saved' | 'error'>('saved')
  const [exportMsg, setExportMsg] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [loadMsg, setLoadMsg] = useState<string | null>(null)

  const canvasRef = useRef<EditorCanvasHandle>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const pastRef = useRef<Box[][]>([])
  const futureRef = useRef<Box[][]>([])
  const boxesRef = useRef<Box[]>([])
  const indexRef = useRef(0)
  indexRef.current = index

  const images = props.images
  const current = images[index] ?? null
  const currentUrl = current ? props.imageUrls[current.id] : null

  const classOptions = useMemo(
    () => buildClassOptions(props.sops, props.classes, props.history, props.importLabels),
    [props.sops, props.classes, props.history, props.importLabels],
  )

  // 载入当前图片的框并重置历史（仅当切换图片 id 时）
  const lastLoadedIdRef = useRef<string | null>(null)
  useEffect(() => {
    const id = images[index]?.id ?? null
    if (id === lastLoadedIdRef.current) return
    lastLoadedIdRef.current = id
    const img = images[index]
    boxesRef.current = img?.boxes ?? []
    setBoxes(img?.boxes ?? [])
    setSelectedBoxId(null)
    pastRef.current = []
    futureRef.current = []
  }, [index, images])

  useEffect(() => {
    if (!currentLabel && classOptions.length > 0) setCurrentLabel(classOptions[0])
  }, [classOptions, currentLabel])

  useEffect(() => {
    rootRef.current?.focus()
  }, [])

  const commit = useCallback(
    (next: Box[]) => {
      pastRef.current = [...pastRef.current, boxesRef.current]
      futureRef.current = []
      boxesRef.current = next
      setBoxes(next)
      const img = images[indexRef.current]
      if (img) {
        props.onSaveImage(img.id, next)
        setSaveStatus('saved')
      }
    },
    [images, props],
  )

  const undo = useCallback(() => {
    if (pastRef.current.length === 0) return
    const prev = pastRef.current[pastRef.current.length - 1]
    futureRef.current = [...futureRef.current, boxesRef.current]
    pastRef.current = pastRef.current.slice(0, -1)
    boxesRef.current = prev
    setBoxes(prev)
    const img = images[indexRef.current]
    if (img) props.onSaveImage(img.id, prev)
  }, [images, props])

  const redo = useCallback(() => {
    if (futureRef.current.length === 0) return
    const next = futureRef.current[futureRef.current.length - 1]
    pastRef.current = [...pastRef.current, boxesRef.current]
    futureRef.current = futureRef.current.slice(0, -1)
    boxesRef.current = next
    setBoxes(next)
    const img = images[indexRef.current]
    if (img) props.onSaveImage(img.id, next)
  }, [images, props])

  const changeLabel = useCallback(
    (boxId: string, label: string) => {
      commit(boxesRef.current.map((b) => (b.id === boxId ? { ...b, label } : b)))
      if (label) props.onCreateClass(label)
    },
    [commit, props],
  )

  const deleteBox = useCallback(
    (boxId: string) => {
      commit(boxesRef.current.filter((b) => b.id !== boxId))
      setSelectedBoxId(null)
    },
    [commit],
  )

  const goTo = useCallback(
    (i: number) => {
      const n = Math.max(0, Math.min(images.length - 1, i))
      setIndex(n)
    },
    [images.length],
  )

  // 键盘：A/D/方向键切图、Delete、Ctrl+Z/Y、Ctrl+S、1–9 类别、Esc
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      ) {
        return
      }
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault(); e.stopPropagation()
        if (e.shiftKey) redo()
        else undo()
        return
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault(); e.stopPropagation(); redo(); return
      }
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault(); e.stopPropagation()
        const img = images[indexRef.current]
        if (img) props.onSaveImage(img.id, boxesRef.current)
        setSaveStatus('saved')
        return
      }
      if (e.key === 'a' || e.key === 'ArrowLeft') {
        e.preventDefault(); e.stopPropagation(); goTo(indexRef.current - 1); return
      }
      if (e.key === 'd' || e.key === 'ArrowRight') {
        e.preventDefault(); e.stopPropagation(); goTo(indexRef.current + 1); return
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedBoxId) { e.preventDefault(); e.stopPropagation(); deleteBox(selectedBoxId) }
        return
      }
      if (e.key === 'Escape') {
        e.stopPropagation()
        setClassModal(false)
        setSelectedBoxId(null)
        return
      }
      if (/^[1-9]$/.test(e.key)) {
        e.preventDefault(); e.stopPropagation()
        const c = classOptions[Number(e.key) - 1]
        if (c) setCurrentLabel(c)
        return
      }
    },
    [redo, undo, goTo, deleteBox, selectedBoxId, classOptions, images, props],
  )

  const filteredImages = useMemo(() => {
    if (!filterClass) return images
    return images.filter((img) => (img.boxes ?? []).some((b) => b.label === filterClass))
  }, [images, filterClass])

  // 导出
  const allBoxes = useMemo(() => images.flatMap((img) => img.boxes ?? []), [images])

  const exportCurrentVoc = async () => {
    if (!current) return
    if (!currentUrl) {
      setExportMsg('原图尚未恢复，请先重新加载图片（可连同同名 VOC XML 一起选择）。')
      return
    }
    try {
      const size = await loadImageSize(currentUrl)
      downloadFile(current.name.replace(/\.(jpg|jpeg|png)$/i, '.xml'), buildVocXml(current.name, boxes, size.w, size.h), 'application/xml')
      setExportMsg(`已导出单张 VOC：${current.name.replace(/\.(jpg|jpeg|png)$/i, '.xml')}（${boxes.length} 框）。`)
    } catch (e) {
      setExportMsg(`导出失败：${(e as Error).message}`)
    }
  }

  const exportCurrentYolo = () => {
    if (!current) return
    const yoloClasses = buildYoloClasses(props.importLabels, boxes)
    downloadFile(current.name.replace(/\.(jpg|jpeg|png)$/i, '.txt'), buildYoloTxt(boxes, yoloClasses))
  }

  const exportLabels = () => {
    downloadFile('labels.txt', buildLabelsText(buildYoloClasses(props.importLabels, allBoxes)))
  }

  const exportBatchZip = async () => {
    setExporting(true)
    setExportMsg(null)
    try {
      const { default: JSZip } = await import('jszip')
      const zip = new JSZip()
      const yoloClasses = buildYoloClasses(props.importLabels, allBoxes)
      let voc = 0
      let yolo = 0
      for (const img of images) {
        const url = props.imageUrls[img.id]
        const bs = img.boxes ?? []
        if (!url || bs.length === 0) continue
        const size = await loadImageSize(url)
        const base = img.name.replace(/\.(jpg|jpeg|png)$/i, '')
        zip.file(`example/xml/${base}.xml`, buildVocXml(img.name, bs, size.w, size.h))
        zip.file(`yolo/${base}.txt`, buildYoloTxt(bs, yoloClasses))
        voc++
        yolo++
      }
      zip.file('labels.txt', buildLabelsText(yoloClasses))
      zip.file('classes.txt', buildLabelsText(yoloClasses))
      const blob = await zip.generateAsync({ type: 'blob' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'annotations.zip'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(url), 10000)
      setExportMsg(`已导出 ${voc} 个 VOC XML、${yolo} 个 YOLO TXT 与类别清单（labels.txt / classes.txt）。`)
    } catch (e) {
      setExportMsg(`导出失败：${(e as Error).message}`)
    } finally {
      setExporting(false)
    }
  }

  const handleLoadFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? [])
    if (files.length > 0) {
      props.onLoadImages(files)
      setLoadMsg(`已加载 ${files.filter((f) => /\.(jpg|jpeg|png)$/i.test(f.name)).length} 张图片。`)
    }
    e.target.value = ''
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>图片标注编辑器</h2>
        <div className="panel-actions">
          {current && <span className="file-name">{current.name}</span>}
          <button className="btn" onClick={() => fileInputRef.current?.click()}>
            加载图片
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".jpg,.jpeg,.png,.xml"
            multiple
            hidden
            onChange={handleLoadFiles}
          />
        </div>
      </div>

      {images.length === 0 ? (
        <p className="muted">
          暂无图片。请通过「项目导入」导入 example 目录，或点击「加载图片」直接选择 JPG/PNG 与同名 VOC XML。
        </p>
      ) : (
        <div className="editor-layout" ref={rootRef} tabIndex={0} onKeyDown={handleKeyDown} onFocus={() => {}} onBlur={() => {}}>
          <div className="editor-sidebar">
            <div className="editor-sidebar-head">
              <select value={filterClass} onChange={(e) => setFilterClass(e.target.value)}>
                <option value="">全部类别</option>
                {classOptions.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
            <ul className="editor-img-list">
              {filteredImages.map((img) => {
                const url = props.imageUrls[img.id]
                const count = img.boxes?.length ?? 0
                return (
                  <li
                    key={img.id}
                    className={`editor-img-item${img.id === current?.id ? ' selected' : ''}`}
                    onClick={() => setIndex(images.indexOf(img))}
                    title={img.name}
                  >
                    {url ? <img src={url} alt={img.name} /> : <div className="thumb-placeholder">?</div>}
                    <span className="editor-img-name">{img.name}</span>
                    <span className="kf-box-count">{count} 框</span>
                  </li>
                )
              })}
            </ul>
            <p className="hint">侧栏可按类别筛选（查看该类带框图片）</p>
          </div>

          <div className="editor-main">
            <div className="editor-toolbar">
              <button className="btn small" onClick={() => goTo(index - 1)} disabled={index === 0} title="上一张（A / ←）">←</button>
              <span className="editor-pos">{index + 1} / {images.length}</span>
              <button className="btn small" onClick={() => goTo(index + 1)} disabled={index >= images.length - 1} title="下一张（D / →）">→</button>
              <button
                className={`btn small${mode === 'draw' ? ' primary' : ''}`}
                onClick={() => setMode('draw')}
                title="画框方式"
              >
                画框
              </button>
              <button
                className={`btn small${mode === 'pan' ? ' primary' : ''}`}
                onClick={() => setMode('pan')}
                title="平移方式（拖动画布）"
              >
                平移
              </button>
              <button className="btn small" onClick={() => canvasRef.current?.zoomOut()} title="缩小">−</button>
              <span className="hint">{Math.round(zoom * 100)}%</span>
              <button className="btn small" onClick={() => canvasRef.current?.zoomIn()} title="放大">＋</button>
              <button className="btn small" onClick={() => canvasRef.current?.resetView()} title="适应窗口">适应</button>
              <button className="btn small" onClick={undo} title="撤销（Ctrl+Z）">撤销</button>
              <button className="btn small" onClick={redo} title="重做（Ctrl+Shift+Z / Ctrl+Y）">重做</button>
              <button className="btn small" onClick={() => setClassModal(true)} title="类别（1–9 快捷键）">
                类别：{currentLabel || '—'}
              </button>
              <button className="btn small" onClick={() => { if (current) props.onSaveImage(current.id, boxes); setSaveStatus('saved') }} title="保存（Ctrl+S）">
                保存
              </button>
              <span className="hint">{saveStatus === 'saved' ? '已自动保存' : '保存失败'}</span>
            </div>

            <div className="editor-canvas-wrap">
              <ImageEditorCanvas
                ref={canvasRef}
                imageUrl={currentUrl}
                boxes={boxes}
                selectedBoxId={selectedBoxId}
                mode={mode}
                currentLabel={currentLabel}
                onBoxesChange={commit}
                onSelectBox={setSelectedBoxId}
                onZoomChange={setZoom}
              />
            </div>

            <div className="editor-boxbar">
              <span className="annot-block-title">当前图片标注框（{boxes.length}）</span>
              {boxes.length === 0 ? (
                <span className="muted">画框方式下拖动绘制；点击框选中后可拖动/四角缩放。</span>
              ) : (
                <ul className="box-list">
                  {boxes.map((b, i) => (
                    <li key={b.id} className={`box-item${b.id === selectedBoxId ? ' selected' : ''}`} onClick={() => setSelectedBoxId(b.id)}>
                      <span className="box-idx">#{i + 1}</span>
                      <select value={b.label} onChange={(e) => changeLabel(b.id, e.target.value)}>
                        {classOptions.map((c) => <option key={c} value={c}>{c}</option>)}
                        {!classOptions.includes(b.label) && <option value={b.label}>{b.label}</option>}
                      </select>
                      <button className="icon-btn danger" title="删除（Delete）" onClick={(e) => { e.stopPropagation(); deleteBox(b.id) }}>✕</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="editor-export">
              <div className="export-actions">
                <button className="btn" onClick={exportCurrentVoc} disabled={!current || boxes.length === 0}>导出当前 VOC</button>
                <button className="btn" onClick={exportCurrentYolo} disabled={!current || boxes.length === 0}>导出当前 YOLO</button>
                <button className="btn primary" onClick={exportBatchZip} disabled={exporting}>批量导出 ZIP（VOC+YOLO）</button>
                <button className="btn" onClick={exportLabels}>导出类别清单</button>
              </div>
              <p className="hint">YOLO 写入 `yolo/` 目录（明确目录），VOC 写入 `example/xml/`，类别清单 labels.txt / classes.txt。</p>
              {exportMsg && <p className="import-feedback">{exportMsg}</p>}
              {loadMsg && <p className="import-feedback">{loadMsg}</p>}
            </div>
          </div>
        </div>
      )}

      <ClassModal
        open={classModal}
        options={classOptions}
        value={currentLabel}
        onPick={(c) => setCurrentLabel(c)}
        onCreate={props.onCreateClass}
        onClose={() => setClassModal(false)}
      />
    </section>
  )
}
