import { useState } from 'react'
import type { ProjectImport } from '../types'
import { pickDirectory, scanProjectFiles } from '../projectImport'
import type { ScanResult } from '../projectImport'

interface Props {
  importData: ProjectImport | null
  station: string
  sku: string
  /** 本次导入的反馈（如恢复关键帧数量 / 保留草稿提示） */
  feedback: string | null
  onImported: (result: ScanResult, station: string) => void
}

interface PendingImport {
  dirName: string
  result: ScanResult
}

const DOC_KIND_LABELS: Record<string, string> = {
  pdf: 'PDF',
  'tsv-cover': '周期动作覆盖 TSV',
  'tsv-review': '待复核 TSV',
  'tsv-frames': '抽帧 TSV',
  'tsv-other': 'TSV',
}

export default function ImportPanel(props: Props) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<PendingImport | null>(null)
  const [stationInput, setStationInput] = useState('')

  const handlePick = async () => {
    setBusy(true)
    setError(null)
    setPending(null)
    try {
      const { dirName, files } = await pickDirectory()
      if (files.length === 0) {
        setError('目录为空，未发现任何文件。')
        return
      }
      const result = await scanProjectFiles(dirName, files)
      setPending({ dirName, result })
      setStationInput(dirName)
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return // 用户取消
      setError(`导入失败：${(e as Error)?.message ?? '未知错误'}`)
    } finally {
      setBusy(false)
    }
  }

  const handleConfirm = () => {
    if (!pending) return
    props.onImported(pending.result, stationInput.trim() || pending.dirName)
    setPending(null)
  }

  const { importData } = props
  const total = importData?.images.length ?? 0
  const paired = importData?.images.filter((i) => i.hasXml).length ?? 0
  const missing = total - paired
  const docs = importData?.docs ?? []
  const pdfCount = docs.filter((d) => d.kind === 'pdf').length

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>项目导入</h2>
        <div className="panel-actions">
          <span className="hint">
            预配置工位：{props.station || '—'}　SKU：{props.sku || '—'}
          </span>
          <button className="btn primary" onClick={handlePick} disabled={busy}>
            {busy ? '扫描中…' : '导入项目目录'}
          </button>
        </div>
      </div>

      {error && <p className="import-error">{error}</p>}
      {props.feedback && <p className="import-feedback">{props.feedback}</p>}

      {pending && (
        <div className="import-confirm">
          <label className="import-field">
            预配置工位
            <input
              value={stationInput}
              autoFocus
              onChange={(e) => setStationInput(e.target.value)}
              placeholder="工位名称（默认取目录名）"
            />
          </label>
          <p className="hint">
            目录「{pending.dirName}」：发现 {pending.result.import.images.length} 张图片、
            {pending.result.import.labels.length} 个类别、{pending.result.frameRows.length} 条抽帧记录。
          </p>
          <div className="form-actions">
            <button className="btn primary" onClick={handleConfirm}>
              导入
            </button>
            <button className="btn" onClick={() => setPending(null)}>
              取消
            </button>
          </div>
        </div>
      )}

      {importData ? (
        <div className="import-summary">
          <p className="muted">
            目录：{importData.dirName}（{new Date(importData.importedAt).toLocaleString()}）
          </p>
          <ul className="stat-list">
            <li>
              <span className="stat-num">{total}</span>
              <span className="stat-label">图片（JPG/JPEG/PNG）</span>
            </li>
            <li>
              <span className="stat-num">{paired}</span>
              <span className="stat-label">同名 XML 配对</span>
            </li>
            <li className={missing > 0 ? 'stat-warn' : ''}>
              <span className="stat-num">{missing}</span>
              <span className="stat-label">缺 XML</span>
            </li>
            <li>
              <span className="stat-num">{importData.labels.length}</span>
              <span className="stat-label">
                类别（{importData.labelsSource ?? '无类别文件'}）
              </span>
            </li>
            <li>
              <span className="stat-num">{pdfCount}</span>
              <span className="stat-label">PDF</span>
            </li>
          </ul>

          {importData.labels.length > 0 && (
            <div className="import-block">
              <div className="import-block-title">类别清单</div>
              <div className="tag-list">
                {importData.labels.map((l, i) => (
                  <span key={`${l}-${i}`} className="tag">
                    {l}
                  </span>
                ))}
              </div>
            </div>
          )}

          {docs.length > 0 && (
            <div className="import-block">
              <div className="import-block-title">项目文档</div>
              <ul className="doc-list">
                {docs.map((d) => (
                  <li key={d.relativePath} className="doc-item">
                    <span className="doc-name" title={d.relativePath}>
                      {d.name}
                    </span>
                    <span className="doc-kind">{DOC_KIND_LABELS[d.kind] ?? '文件'}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <p className="muted">
          导入项目目录以加载 example 图片（JPG/JPEG/PNG）、同名 Pascal VOC XML、
          labels.txt / classes.txt，以及项目自带的 PDF、周期动作覆盖 TSV、待复核 TSV。
          可用「抽帧 TSV」或带时间的文件名恢复关键帧（优先保留已有网页草稿）。
        </p>
      )}
    </section>
  )
}
