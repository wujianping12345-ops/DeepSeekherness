import { useEffect, useRef, useState } from 'react'
import type { Box, ImportedImage } from '../types'
import { formatTime } from '../utils'
import CanvasOverlay from './CanvasOverlay'

interface VideoStatus {
  selected: boolean
  ready: boolean
}

interface Props {
  videoRef: React.RefObject<HTMLVideoElement>
  onStatusChange: (status: VideoStatus) => void
  boxes: Box[]
  selectedBoxId: string | null
  onSelectBox: (id: string | null) => void
  onAddBox: (rect: { x: number; y: number; w: number; h: number }) => void
  /** 拖动移动或四角缩放已有框后回传新矩形 */
  onChangeBox: (id: string, rect: { x: number; y: number; w: number; h: number }) => void
  /** 删除选中框（工具栏按钮） */
  onDeleteBox: (id: string) => void
  /** 预览当前关键帧：捕获该帧与标注框，返回预览图并自动载入图片编辑器 */
  onCapturePreview: () => Promise<{ url: string; name: string; boxCount: number } | null>
  /** 是否已选择关键帧（决定「预览标注」是否可用） */
  hasSelectedKeyframe: boolean
  /** 导入的示范图（用于与视频切换对照） */
  images: ImportedImage[]
  imageUrls: Record<string, string>
  /** 导入项目后自动加载的第一个视频（会话内有效） */
  autoVideo?: { url: string; name: string } | null
}

const RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2]
const FRAME_STEP = 1 / 30

export default function VideoPanel({
  videoRef,
  onStatusChange,
  boxes,
  selectedBoxId,
  onSelectBox,
  onAddBox,
  onChangeBox,
  onDeleteBox,
  onCapturePreview,
  hasSelectedKeyframe,
  images,
  imageUrls,
  autoVideo,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const objectUrlRef = useRef<string | null>(null)
  const [videoSrc, setVideoSrc] = useState<string | null>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [rate, setRate] = useState(1)
  /** 显示模式：视频 或 示范图 */
  const [mode, setMode] = useState<'video' | 'image'>('video')
  const [imageId, setImageId] = useState<string | null>(null)
  /** 标注工具：选择/移动 或 画框 */
  const [tool, setTool] = useState<'select' | 'draw'>('draw')
  /** 当前关键帧的标注预览结果 */
  const [preview, setPreview] = useState<{ url: string; name: string; boxCount: number } | null>(null)
  const [previewing, setPreviewing] = useState(false)

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    }
  }, [])

  // 导入项目后自动加载第一个视频
  useEffect(() => {
    if (!autoVideo) return
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    objectUrlRef.current = autoVideo.url
    setVideoSrc(autoVideo.url)
    setFileName(autoVideo.name)
    setError(null)
    setPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    setRate(1)
    setMode('video')
    onStatusChange({ selected: true, ready: false })
  }, [autoVideo, onStatusChange])

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = rate
  }, [rate, videoSrc, videoRef])

  // 保持示范图选中项有效：列表变化或当前项失效时回退到第一张
  useEffect(() => {
    if (images.length > 0 && !images.some((i) => i.id === imageId)) {
      setImageId(images[0].id)
    }
    if (images.length === 0) setImageId(null)
  }, [images, imageId])

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current)
    const url = URL.createObjectURL(file)
    objectUrlRef.current = url
    setVideoSrc(url)
    setFileName(file.name)
    setError(null)
    setPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    setRate(1)
    onStatusChange({ selected: true, ready: false })
  }

  const togglePlay = () => {
    const v = videoRef.current
    if (!v) return
    if (v.paused) {
      void v.play()
    } else {
      v.pause()
    }
  }

  const handleSeek = (value: number) => {
    const v = videoRef.current
    setCurrentTime(value)
    if (v) v.currentTime = value
  }

  const stepFrame = (delta: number) => {
    const v = videoRef.current
    if (!v || !videoSrc) return
    v.currentTime = Math.max(0, Math.min(safeDuration || 0, v.currentTime + delta))
  }

  const safeDuration = Number.isFinite(duration) ? duration : 0

  const selectedImage = images.find((i) => i.id === imageId) ?? null
  const imageUrl = selectedImage ? imageUrls[selectedImage.id] ?? '' : ''
  const imageName = selectedImage?.name ?? ''

  const switchToImage = () => {
    setMode('image')
    if (!imageId && images[0]) setImageId(images[0].id)
  }

  const handlePreview = async () => {
    const v = videoRef.current
    if (v && !v.paused) v.pause()
    setPreviewing(true)
    try {
      const result = await onCapturePreview()
      if (result) setPreview(result)
    } finally {
      setPreviewing(false)
    }
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>视频</h2>
        <div className="panel-actions">
          {fileName && <span className="file-name">{fileName}</span>}
          <div className="seg-toggle" role="group" aria-label="显示模式">
            <button
              className={`btn small${mode === 'video' ? ' primary' : ''}`}
              onClick={() => setMode('video')}
              title="显示视频并画框"
            >
              视频
            </button>
            <button
              className={`btn small${mode === 'image' ? ' primary' : ''}`}
              onClick={switchToImage}
              disabled={images.length === 0}
              title={
                images.length === 0
                  ? '请先导入包含示范图的项目目录'
                  : '切换为查看示范图'
              }
            >
              示范图
            </button>
          </div>
          <button className="btn" onClick={() => fileInputRef.current?.click()}>
            {fileName ? '重新选择视频' : '选择本地视频'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm"
            hidden
            onChange={handleFileChange}
          />
        </div>
      </div>

      {mode === 'image' ? (
        <div className="video-wrap">
          {imageUrl ? (
            <img src={imageUrl} className="video" alt={imageName} />
          ) : (
            <div className="video-placeholder">
              {images.length > 0
                ? '示范图资源尚未加载，请重新导入项目目录。'
                : '暂无示范图，请先导入项目目录。'}
            </div>
          )}
        </div>
      ) : videoSrc ? (
        <div className="video-wrap">
          <video
            ref={videoRef}
            src={videoSrc}
            className="video"
            playsInline
            onLoadedMetadata={(e) => {
              setDuration(e.currentTarget.duration)
              setError(null)
              onStatusChange({ selected: true, ready: true })
            }}
            onCanPlay={() => {
              setError(null)
              onStatusChange({ selected: true, ready: true })
            }}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onError={() => {
              setError('无法解码此视频，请尝试其他 MP4 / MOV / WebM 文件。')
              onStatusChange({ selected: true, ready: false })
            }}
          />
          <CanvasOverlay
            videoRef={videoRef}
            boxes={boxes}
            selectedBoxId={selectedBoxId}
            disabled={playing || !videoSrc}
            tool={tool}
            onSelectBox={onSelectBox}
            onAddBox={onAddBox}
            onChangeBox={onChangeBox}
          />
          {error && <div className="video-error">{error}</div>}
        </div>
      ) : (
        <div className="video-placeholder">
          请选择本地 MP4 / MOV / WebM 视频。视频仅在本机播放，不会上传。
        </div>
      )}

      {mode === 'image' && images.length > 0 && (
        <div className="controls">
          <label className="rate-label">
            示范图
            <select
              value={imageId ?? ''}
              onChange={(e) => setImageId(e.target.value)}
            >
              {images.map((img) => (
                <option key={img.id} value={img.id}>
                  {img.name}
                  {img.time !== null ? `（${formatTime(img.time)}）` : ''}
                </option>
              ))}
            </select>
          </label>
          <span className="hint">示范图仅供对照参考，画框请在「视频」模式进行。</span>
        </div>
      )}

      {mode === 'video' && videoSrc && (
        <div className="annot-toolbar">
          <div className="seg-toggle" role="group" aria-label="标注工具">
            <button
              className={`btn small${tool === 'select' ? ' primary' : ''}`}
              onClick={() => setTool('select')}
              title="点击框选中，拖动移动，拖四角缩放"
            >
              选择/移动
            </button>
            <button
              className={`btn small${tool === 'draw' ? ' primary' : ''}`}
              onClick={() => setTool('draw')}
              title="空白处拖动绘制新框"
            >
              画框
            </button>
          </div>
          <button
            className="btn small"
            disabled={!selectedBoxId}
            onClick={() => selectedBoxId && onDeleteBox(selectedBoxId)}
            title="删除选中框（或按 Delete）"
          >
            删除选中
          </button>
          <button
            className="btn small primary"
            disabled={previewing || !hasSelectedKeyframe}
            onClick={handlePreview}
            title={
              hasSelectedKeyframe
                ? '捕获当前关键帧与标注框，预览并自动载入图片编辑器'
                : '请先在「关键帧」列表选择一帧'
            }
          >
            {previewing ? '预览中…' : '预览标注'}
          </button>
          <span className="hint">
            {tool === 'draw'
              ? '画框：空白处拖动绘制新框；点击已有框可选中、拖动或缩放。'
              : '选择/移动：点击框选中，拖动框身移动，拖四角缩放。'}
          </span>
        </div>
      )}

      {mode === 'video' && preview && (
        <div className="annot-preview">
          <img src={preview.url} alt={preview.name} />
          <span className="hint">
            {preview.name}（{preview.boxCount} 框）已作为图片载入「图片标注编辑器」。
          </span>
        </div>
      )}

      {mode === 'video' && videoSrc && (
        <div className="controls">
          <button className="btn" onClick={togglePlay} disabled={!videoSrc}>
            {playing ? '暂停' : '播放'}
          </button>
          <button
            className="btn small"
            title="后退约 1/30 秒（←）"
            onClick={() => stepFrame(-FRAME_STEP)}
            disabled={!videoSrc}
          >
            ← 帧
          </button>
          <button
            className="btn small"
            title="前进约 1/30 秒（→）"
            onClick={() => stepFrame(FRAME_STEP)}
            disabled={!videoSrc}
          >
            帧 →
          </button>
          <span className="time">
            {formatTime(currentTime)} / {formatTime(safeDuration)}
          </span>
          <input
            type="range"
            className="seek"
            min={0}
            max={safeDuration || 0}
            step={0.01}
            value={Math.min(currentTime, safeDuration || 0)}
            disabled={!videoSrc || safeDuration === 0}
            onChange={(e) => handleSeek(Number(e.target.value))}
          />
          <label className="rate-label">
            倍速
            <select
              value={rate}
              onChange={(e) => setRate(Number(e.target.value))}
              disabled={!videoSrc}
            >
              {RATES.map((r) => (
                <option key={r} value={r}>
                  {r}x
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {mode === 'video' && videoSrc && (
        <p className="hint">
          步进按约 30 fps（1/30 秒）计算；若视频非 30 fps，帧位可能不完全对齐。暂停后可画框、选中、移动与缩放标注框，播放时自动收起画框层。
        </p>
      )}
    </section>
  )
}
