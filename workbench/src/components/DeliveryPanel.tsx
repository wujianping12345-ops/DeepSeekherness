import { useMemo, useState } from 'react'
import type { ImportedDoc, ImportedImage, Keyframe, SopStep } from '../types'
import { computeDeliveryStats, buildPendingReviewTsv, buildDeliveryReport } from '../deliveryStats'
import { buildLabelsText } from '../export'
import { buildXlsxBlob } from '../xlsx'
import type { Sheet } from '../xlsx'
import { estimateCycles, buildCycleCoverageTsv } from '../cycleState'

interface Props {
  station: string
  sku: string
  images: ImportedImage[]
  keyframes: Keyframe[]
  classes: string[]
  docs: ImportedDoc[]
  labelsSource: string | null
  sops: SopStep[]
}

const DOC_KIND_LABELS: Record<string, string> = {
  'tsv-cover': '周期动作覆盖 TSV',
  'tsv-review': '待复核 TSV',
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

export default function DeliveryPanel(props: Props) {
  const [msg, setMsg] = useState<string | null>(null)

  const stats = useMemo(
    () => computeDeliveryStats(props.images, props.keyframes, props.docs),
    [props.images, props.keyframes, props.docs],
  )

  const cycleEst = useMemo(
    () => estimateCycles(props.keyframes, props.sops),
    [props.keyframes, props.sops],
  )

  const exportClassList = () => {
    const text = buildLabelsText(props.classes)
    downloadFile('labels.txt', text)
    downloadFile('classes.txt', text)
    setMsg('已导出 labels.txt / classes.txt。')
  }

  const exportCycleCoverageTsv = () => {
    downloadFile('周期动作覆盖(估计).tsv', buildCycleCoverageTsv(cycleEst), 'text/tab-separated-values')
    setMsg('已导出周期动作覆盖（估计）TSV。')
  }

  const exportPendingReviewTsv = () => {
    downloadFile('待复核.tsv', buildPendingReviewTsv(stats.pendingReview), 'text/tab-separated-values')
    setMsg('已导出待复核 TSV（缺同名 XML 的图片）。')
  }

  const exportReport = () => {
    downloadFile('交付统计.md', buildDeliveryReport(stats, props.station, props.sku), 'text/markdown')
    setMsg('已导出交付统计报告。')
  }

  const exportExcel = async () => {
    const coverDocs = props.docs.filter((d) => d.kind === 'tsv-cover')
    const sheets: Sheet[] = [
      {
        name: '统计',
        rows: [
          ['工位', props.station],
          ['SKU', props.sku],
          ['图片', stats.imageCount],
          ['JPG/XML 配对', stats.pairedCount],
          ['缺 XML（待复核）', stats.missingXmlCount],
          ['关键帧', stats.keyframeCount],
          ['标注框总数', stats.totalBoxes],
        ],
      },
      {
        name: '各类框数',
        rows: [
          ['类别', '框数'],
          ...stats.boxCountPerClass.map((b) => [b.className, b.count] as [string, number]),
        ],
      },
      {
        name: '周期动作覆盖',
        rows: [
          ['文件'],
          ...(coverDocs.length > 0
            ? coverDocs.map((d) => [d.name] as [string])
            : [['（无项目自带周期动作覆盖 TSV）'] as [string]]),
        ],
      },
      {
        name: '待复核',
        rows: [
          ['图片', '状态'],
          ...(stats.pendingReview.length > 0
            ? stats.pendingReview.map((n) => [n, '缺同名 XML'] as [string, string])
            : [['（无）', '所有图片均有同名 XML'] as [string, string]]),
        ],
      },
    ]
    try {
      const blob = await buildXlsxBlob(sheets)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = '标注分析.xlsx'
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(url), 10000)
      setMsg('已导出 标注分析.xlsx（统计 / 各类框数 / 周期动作覆盖 / 待复核）。')
    } catch (e) {
      setMsg(`Excel 导出失败：${(e as Error).message}`)
    }
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>交付统计与本机服务</h2>
        <span className="hint">沿用 example/jpg、example/xml、example/labels.txt 约定（支持 classes.txt）</span>
      </div>

      <div className="annot-grid">
        <div className="annot-block">
          <div className="annot-block-title">统计</div>
          <ul className="stat-list">
            <li><span className="stat-num">{stats.imageCount}</span><span className="stat-label">图片</span></li>
            <li><span className="stat-num">{stats.pairedCount}</span><span className="stat-label">JPG/XML 配对</span></li>
            <li className={stats.missingXmlCount > 0 ? 'stat-warn' : ''}>
              <span className="stat-num">{stats.missingXmlCount}</span><span className="stat-label">缺 XML（待复核）</span>
            </li>
            <li><span className="stat-num">{stats.totalBoxes}</span><span className="stat-label">标注框总数</span></li>
            <li><span className="stat-num">{stats.keyframeCount}</span><span className="stat-label">关键帧</span></li>
          </ul>
          <div className="import-block">
            <div className="import-block-title">每类框数</div>
            {stats.boxCountPerClass.length === 0 ? (
              <p className="muted">暂无标注框。</p>
            ) : (
              <div className="tag-list">
                {stats.boxCountPerClass.map((b) => (
                  <span key={b.className} className="tag">{b.className} × {b.count}</span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="annot-block">
          <div className="annot-block-title">待复核（缺 XML）</div>
          {stats.pendingReview.length === 0 ? (
            <p className="muted">所有图片均有同名 XML。</p>
          ) : (
            <>
              <ul className="doc-list">
                {stats.pendingReview.map((n) => (
                  <li key={n} className="doc-item"><span className="doc-name">{n}</span><span className="doc-kind">待复核</span></li>
                ))}
              </ul>
              <div className="export-actions">
                <button className="btn small" onClick={exportPendingReviewTsv}>下载待复核 TSV</button>
              </div>
            </>
          )}
        </div>

        <div className="annot-block">
          <div className="annot-block-title">TSV 入口（项目自带）</div>
          {stats.tsDocs.length === 0 ? (
            <p className="muted">未发现周期动作覆盖 / 待复核 TSV（可在项目导入时加载）。</p>
          ) : (
            <ul className="doc-list">
              {stats.tsDocs.map((d) => (
                <li key={d.relativePath} className="doc-item">
                  <span className="doc-name" title={d.relativePath}>{d.name}</span>
                  <span className="doc-kind">{DOC_KIND_LABELS[d.kind] ?? 'TSV'}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="hint">TSV 内容需在重新导入项目目录后访问（浏览器不持久化原始文件内容）。</p>
        </div>

        <div className="annot-block">
          <div className="annot-block-title">周期动作覆盖（估计）</div>
          {cycleEst.cycles.length === 0 ? (
            <p className="muted">无关键帧，无法估计周期边界与动作起止。</p>
          ) : (
            <>
              <table className="ai-plan-table">
                <thead>
                  <tr><th>周期</th><th>动作</th><th>起始(s)</th><th>结束(s)</th><th>帧数</th></tr>
                </thead>
                <tbody>
                  {cycleEst.cycles.map((c) =>
                    c.steps.map((s, i) => (
                      <tr key={`${c.cycleIndex}-${i}`}>
                        <td>{i === 0 ? `周期 ${c.cycleIndex}` : ''}</td>
                        <td>{s.text}</td>
                        <td>{s.startTime.toFixed(2)}</td>
                        <td>{s.endTime.toFixed(2)}</td>
                        <td>{s.count}</td>
                      </tr>
                    )),
                  )}
                </tbody>
              </table>
              <div className="export-actions">
                <button className="btn small" onClick={exportCycleCoverageTsv}>下载周期动作覆盖 TSV</button>
              </div>
              <p className="hint">启发式估计（间隔阈值 {cycleEst.gapThreshold}s，SOP 顺序回退或长停顿判为新周期），需另行核对。</p>
            </>
          )}
        </div>

        <div className="annot-block">
          <div className="annot-block-title">交付链接与导出</div>
          <ul className="doc-list">
            <li className="doc-item"><span className="doc-name">example/jpg/</span><span className="doc-kind">JPG</span></li>
            <li className="doc-item"><span className="doc-name">example/xml/</span><span className="doc-kind">Pascal VOC XML</span></li>
            <li className="doc-item"><span className="doc-name">example/labels.txt（或 classes.txt）</span><span className="doc-kind">类别清单</span></li>
          </ul>
          <div className="export-actions">
            <button className="btn" onClick={exportClassList}>导出类别清单</button>
            <button className="btn" onClick={exportReport}>导出交付统计报告</button>
            <button className="btn" onClick={() => void exportExcel()}>导出标注分析.xlsx</button>
          </div>
          {props.labelsSource && <p className="hint">类别来源：{props.labelsSource}</p>}
        </div>

        <div className="annot-block">
          <div className="annot-block-title">本机 / 浏览器边界</div>
          <p className="hint">
            浏览器版：有文件访问权限时保存到目录，否则下载（ZIP/文件）。DeepSeek / YOLO 真实推理、LabelImg 启动与磁盘核对通过本机服务提供（后续独立 PR 注明依赖）；DINOv2/SigLIP、YOLO 微调与精确周期状态机按后续批次推进。
          </p>
        </div>

        {msg && <p className="import-feedback">{msg}</p>}
      </div>
    </section>
  )
}
