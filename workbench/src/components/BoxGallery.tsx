import { useEffect, useMemo, useState } from 'react'
import type { ImportedImage } from '../types'
import { cropBoxRegion } from '../imageEdit'

interface Props {
  images: ImportedImage[]
  imageUrls: Record<string, string>
}

interface GalleryItem {
  key: string
  className: string
  imageName: string
  fullUrl: string
  box: { x: number; y: number; w: number; h: number }
}

/** 按类别展示框内裁剪缩略图，点击可打开原图 */
export default function BoxGallery(props: Props) {
  const [thumbs, setThumbs] = useState<Record<string, string>>({})

  const items = useMemo<GalleryItem[]>(() => {
    const out: GalleryItem[] = []
    for (const img of props.images) {
      const url = props.imageUrls[img.id]
      if (!url) continue
      for (const b of img.boxes ?? []) {
        out.push({
          key: `${img.id}-${b.id}`,
          className: b.label.trim() || '未命名',
          imageName: img.name,
          fullUrl: url,
          box: { x: b.x, y: b.y, w: b.w, h: b.h },
        })
      }
    }
    return out
  }, [props.images, props.imageUrls])

  useEffect(() => {
    let cancelled = false
    const next: Record<string, string> = {}
    void (async () => {
      for (const it of items) {
        try {
          const dataUrl = await cropBoxRegion(it.fullUrl, it.box)
          if (!cancelled) next[it.key] = dataUrl
        } catch {
          // 跳过无法裁剪的项
        }
      }
      if (!cancelled) setThumbs(next)
    })()
    return () => {
      cancelled = true
    }
  }, [items])

  const groups = useMemo(() => {
    const m = new Map<string, GalleryItem[]>()
    for (const it of items) {
      m.set(it.className, [...(m.get(it.className) ?? []), it])
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [items])

  if (items.length === 0) {
    return <p className="muted">暂无带框示范（请先在图片编辑器中标注框）。</p>
  }

  return (
    <div className="box-gallery">
      {groups.map(([cls, list]) => (
        <div key={cls} className="box-gallery-group">
          <div className="box-gallery-title">
            {cls}（{list.length}）
          </div>
          <div className="box-gallery-grid">
            {list.map((it) => (
              <a
                key={it.key}
                className="box-gallery-item"
                href={it.fullUrl}
                target="_blank"
                rel="noreferrer"
                title={`${it.imageName} · ${it.className}`}
              >
                {thumbs[it.key] ? (
                  <img src={thumbs[it.key]} alt={it.className} loading="lazy" />
                ) : (
                  <span className="box-gallery-ph">…</span>
                )}
              </a>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
