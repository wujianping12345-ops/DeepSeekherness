import type { ImportedDoc, ImportedImage, Keyframe } from './types'

export interface DeliveryStats {
  imageCount: number
  pairedCount: number
  missingXmlCount: number
  totalBoxes: number
  boxCountPerClass: { className: string; count: number }[]
  pendingReview: string[]
  keyframeCount: number
  tsDocs: ImportedDoc[]
}

/** 交付统计：图数、JPG/XML 配对、每类框数、缺标待复核、TSV 入口 */
export function computeDeliveryStats(
  images: ImportedImage[],
  keyframes: Keyframe[],
  docs: ImportedDoc[],
): DeliveryStats {
  const paired = images.filter((i) => i.hasXml)
  const missing = images.filter((i) => !i.hasXml)

  const boxMap = new Map<string, number>()
  for (const kf of keyframes) {
    for (const b of kf.boxes ?? []) boxMap.set(b.label, (boxMap.get(b.label) ?? 0) + 1)
  }
  for (const img of images) {
    for (const b of img.boxes ?? []) boxMap.set(b.label, (boxMap.get(b.label) ?? 0) + 1)
  }

  return {
    imageCount: images.length,
    pairedCount: paired.length,
    missingXmlCount: missing.length,
    totalBoxes: [...boxMap.values()].reduce((s, n) => s + n, 0),
    boxCountPerClass: [...boxMap.entries()]
      .map(([className, count]) => ({ className, count }))
      .sort((a, b) => b.count - a.count || a.className.localeCompare(b.className)),
    pendingReview: missing.map((i) => i.name),
    keyframeCount: keyframes.length,
    tsDocs: docs.filter((d) => d.kind === 'tsv-cover' || d.kind === 'tsv-review'),
  }
}

/** 生成待复核 TSV（缺同名 XML 的图片） */
export function buildPendingReviewTsv(pendingReview: string[]): string {
  const rows = pendingReview.map((name) => `${name}\t缺同名 XML`)
  return `图片\t状态\n${rows.join('\n')}${rows.length > 0 ? '\n' : ''}`
}

/** 生成交付统计报告（Markdown） */
export function buildDeliveryReport(stats: DeliveryStats, station: string, sku: string): string {
  const lines = [
    `# 交付统计：${station} / ${sku}`,
    '',
    `- 图片：${stats.imageCount} 张`,
    `- JPG/XML 同名配对：${stats.pairedCount} 张`,
    `- 缺 XML（待复核）：${stats.missingXmlCount} 张`,
    `- 关键帧：${stats.keyframeCount} 个`,
    `- 标注框总数：${stats.totalBoxes} 个`,
    '',
    '## 每类框数',
  ]
  if (stats.boxCountPerClass.length === 0) {
    lines.push('（暂无标注框）')
  } else {
    for (const b of stats.boxCountPerClass) lines.push(`- ${b.className}：${b.count}`)
  }
  if (stats.pendingReview.length > 0) {
    lines.push('', '## 待复核（缺 XML）', ...stats.pendingReview.map((n) => `- ${n}`))
  }
  return lines.join('\n') + '\n'
}
