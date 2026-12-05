import { useCallback, useEffect, useState } from 'react'
import type { ImportedImage } from '../types'
import { buildVocXml, buildLabelsText, loadImageSize } from '../export'
import {
  checkHealth,
  authorize,
  listFiles,
  writeBatch,
  moveRemoved,
  openLabelImg,
  textToBase64,
  toBase64,
} from '../localService'
import type { FileEntry, SaveItem } from '../localService'

interface Props {
  images: ImportedImage[]
  classes: string[]
  imageUrls: Record<string, string>
}

export default function LocalServicePanel(props: Props) {
  const [status, setStatus] = useState<'checking' | 'online' | 'offline'>('checking')
  const [authorizedDir, setAuthorizedDir] = useState<string | null>(null)
  const [dirInput, setDirInput] = useState('')
  const [files, setFiles] = useState<FileEntry[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const refreshHealth = useCallback(async () => {
    setStatus('checking')
    try {
      const h = await checkHealth()
      setStatus('online')
      setAuthorizedDir(h.authorized)
      if (h.authorized) {
        const lf = await listFiles()
        setFiles(lf.files)
      }
    } catch {
      setStatus('offline')
      setAuthorizedDir(null)
    }
  }, [])

  useEffect(() => {
    void refreshHealth()
  }, [refreshHealth])

  const doAuthorize = async () => {
    const d = dirInput.trim()
    if (!d) {
      setMsg('请输入要授权的项目目录路径。')
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      const r = await authorize(d)
      setAuthorizedDir(r.dir)
      const lf = await listFiles()
      setFiles(lf.files)
      setMsg(`已授权目录：${r.dir}`)
    } catch (e) {
      setMsg(`授权失败：${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const collectSaveItems = useCallback(async (): Promise<SaveItem[]> => {
    const items: SaveItem[] = [
      { path: 'example/labels.txt', content: textToBase64(buildLabelsText(props.classes)) },
    ]
    for (const img of props.images) {
      const url = props.imageUrls[img.id]
      const boxes = img.boxes ?? []
      const base = img.name.replace(/\.(jpg|jpeg|png)$/i, '')
      if (boxes.length > 0 && url) {
        const size = await loadImageSize(url)
        items.push({ path: `example/xml/${base}.xml`, content: textToBase64(buildVocXml(img.name, boxes, size.w, size.h)) })
      }
      if (url) {
        try {
          const resp = await fetch(url)
          const buf = new Uint8Array(await resp.arrayBuffer())
          items.push({ path: `example/jpg/${img.name}`, content: toBase64(buf) })
        } catch {
          // 忽略单个图片获取失败
        }
      }
    }
    return items
  }, [props.images, props.classes, props.imageUrls])

  const saveFiles = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const items = await collectSaveItems()
      if (items.length === 0) {
        setMsg('无可保存的文件（请先导入图片并标注）。')
        return
      }
      const r = await writeBatch(items)
      setMsg(`已保存到授权目录：新增 ${r.written} 个、复用 ${r.reused} 个文件。`)
      const lf = await listFiles()
      setFiles(lf.files)
    } catch (e) {
      setMsg(`保存失败：${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const downloadZipFallback = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const items = await collectSaveItems()
      const { default: JSZip } = await import('jszip')
      const zip = new JSZip()
      for (const it of items) {
        zip.file(it.path, Uint8Array.from(atob(it.content), (c) => c.charCodeAt(0)))
      }
      const blob = await zip.generateAsync({ type: 'blob' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'annotations.zip'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(url), 10000)
      setMsg(`本机服务不可用，已回退为 ZIP 下载（${items.length} 个文件）。`)
    } catch (e) {
      setMsg(`ZIP 回退失败：${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const doMoveRemoved = async () => {
    const paths = [...selected]
    if (paths.length === 0) {
      setMsg('请先勾选要移入 .removed 的文件。')
      return
    }
    if (!window.confirm(`确定把选中的 ${paths.length} 个文件移入 .removed/？`)) return
    setBusy(true)
    setMsg(null)
    try {
      await moveRemoved(paths)
      setSelected(new Set())
      const lf = await listFiles()
      setFiles(lf.files)
      setMsg(`已把 ${paths.length} 个文件移入 .removed/。`)
    } catch (e) {
      setMsg(`移入失败：${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const doOpenLabelImg = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const r = await openLabelImg()
      setMsg(r.launched ? `已启动 LabelImg（${r.cmd} ${r.dir}）。` : `LabelImg 启动失败：${r.error ?? '未知错误'}`)
    } catch (e) {
      setMsg(`LabelImg 启动失败：${(e as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  const toggleSelect = (p: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(p)) next.delete(p)
      else next.add(p)
      return next
    })
  }

  const online = status === 'online'
  const canUse = online && !!authorizedDir

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>本机服务与标注文件工作流</h2>
        <div className="panel-actions">
          <span className={`stage-badge ${online ? 'confirmed' : status === 'checking' ? 'pending-confirm' : 'pending-entry'}`}>
            {status === 'checking' ? '检测中' : online ? '已连接' : '未连接'}
          </span>
          <button className="btn small" onClick={() => void refreshHealth()}>重新检测</button>
        </div>
      </div>

      <div className="annot-grid">
        <div className="annot-block">
          <div className="annot-block-title">项目目录授权与路径边界</div>
          <div className="ai-settings">
            <input
              value={dirInput}
              onChange={(e) => setDirInput(e.target.value)}
              placeholder="本机项目目录绝对路径（如 /Users/me/demo）"
              style={{ width: '360px' }}
            />
            <button className="btn primary" onClick={() => void doAuthorize()} disabled={busy || !online}>授权目录</button>
          </div>
          {authorizedDir && <p className="hint">已授权：{authorizedDir}（所有读写限制在该目录内，越界被拒绝）</p>}
        </div>

        <div className="annot-block">
          <div className="annot-block-title">核对与保存（JPG / VOC XML / 类别清单，支持复用）</div>
          <div className="export-actions">
            <button className="btn primary" onClick={() => void saveFiles()} disabled={busy || !canUse}>保存标注文件</button>
            <button className="btn" onClick={() => void downloadZipFallback()} disabled={busy}>ZIP 回退下载</button>
          </div>
          <p className="hint">保存 example/jpg、example/xml 与 example/labels.txt；内容相同的已有文件标记为复用。</p>
        </div>

        <div className="annot-block">
          <div className="annot-block-title">目录文件（勾选后可移入 .removed）</div>
          {files.length === 0 ? (
            <p className="muted">{canUse ? '授权目录内暂无文件。' : '授权目录后显示文件列表。'}</p>
          ) : (
            <>
              <ul className="doc-list" style={{ maxHeight: '180px', overflowY: 'auto' }}>
                {files.map((f) => (
                  <li key={f.path} className="doc-item">
                    <input type="checkbox" checked={selected.has(f.path)} onChange={() => toggleSelect(f.path)} />
                    <span className="doc-name" title={f.path}>{f.path}</span>
                  </li>
                ))}
              </ul>
              <div className="export-actions">
                <button className="btn" onClick={() => void doMoveRemoved()} disabled={busy || selected.size === 0}>移入 .removed（需确认）</button>
                <button className="btn" onClick={() => void doOpenLabelImg()} disabled={busy || !canUse}>打开 LabelImg</button>
              </div>
            </>
          )}
        </div>

        <div className="annot-block">
          <div className="annot-block-title">人工示范（按类别查看框内裁剪与可看原图）</div>
          <p className="hint">
            本批先落地本机服务与文件工作流；按类别框内裁剪缩略图 + 原图查看在图片编辑器中以对象 URL 提供（加载图片后可查看原图），裁剪画廊留待后续。
          </p>
        </div>

        {msg && <p className="import-feedback">{msg}</p>}
      </div>
    </section>
  )
}
