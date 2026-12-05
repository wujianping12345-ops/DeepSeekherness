import type { Keyframe, SopStep } from './types'

/**
 * 启发式周期状态机：从关键帧时间与 SOP 顺序估计「完整循环边界 + 动作起止表」。
 * 文档注明该估计需另行核对；本模块给出可复核的确定性估计，非真实产线状态机。
 */

export interface CycleStepSpan {
  sopStepId: string | null
  text: string
  startTime: number
  endTime: number
  /** 该周期内命中该步骤的关键帧数 */
  count: number
}

export interface CycleSegment {
  cycleIndex: number
  startTime: number
  endTime: number
  steps: CycleStepSpan[]
}

export interface CycleEstimate {
  cycles: CycleSegment[]
  /** 判定周期边界的间隔阈值（秒），用于复核 */
  gapThreshold: number
  notes: string[]
}

/** 中位数 */
function median(nums: number[]): number {
  if (nums.length === 0) return 0
  const s = [...nums].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/**
 * 估计循环边界与动作起止：
 * 1. 按时间排序关键帧；
 * 2. 间隔阈值 = max(2s, 相邻间隔中位数 × 3)；
 * 3. 当「时间间隔超过阈值」或「SOP 步骤顺序回退」（当前步骤在 SOP 列表中位于上一步之前）时，开启新周期；
 * 4. 每个周期内，各 SOP 步骤的起止 = 命中该步骤关键帧的最小/最大时间。
 */
export function estimateCycles(keyframes: Keyframe[], sops: SopStep[]): CycleEstimate {
  const notes: string[] = []
  const sorted = keyframes
    .filter((k) => typeof k.time === 'number' && Number.isFinite(k.time))
    .sort((a, b) => a.time - b.time)

  if (sorted.length === 0) {
    return { cycles: [], gapThreshold: 2, notes: ['无关键帧，无法估计周期。'] }
  }

  const sopIndex = new Map(sops.map((s, i) => [s.id, i]))
  const sopText = (id: string | null) => {
    if (id == null) return ''
    return sops.find((s) => s.id === id)?.text ?? ''
  }

  const gaps: number[] = []
  for (let i = 1; i < sorted.length; i++) gaps.push(sorted[i].time - sorted[i - 1].time)
  const gapThreshold = Math.max(2, Math.round(median(gaps) * 3 * 10) / 10)
  notes.push(`间隔阈值 = ${gapThreshold}s（相邻关键帧间隔中位数 × 3，下限 2s）。`)

  // 分割周期
  const groups: Keyframe[][] = []
  let current: Keyframe[] = []
  for (let i = 0; i < sorted.length; i++) {
    const k = sorted[i]
    if (current.length === 0) {
      current.push(k)
      continue
    }
    const prev = current[current.length - 1]
    const gap = k.time - prev.time
    const prevIdx = sopIndex.get(prev.sopStepId ?? '') ?? -1
    const curIdx = sopIndex.get(k.sopStepId ?? '') ?? -1
    // 顺序回退（curIdx 有效且小于 prevIdx）视为新周期开始
    const reset = curIdx >= 0 && prevIdx >= 0 && curIdx < prevIdx
    if (gap > gapThreshold || reset) {
      groups.push(current)
      current = []
    }
    current.push(k)
  }
  if (current.length > 0) groups.push(current)

  if (groups.length <= 1) notes.push('仅识别出一个周期（无明显顺序回退或长停顿），边界估计仅供参考。')

  // 生成每周期动作起止
  const segments: CycleSegment[] = groups.map((kfs, ci) => {
    const byStep = new Map<string | null, Keyframe[]>()
    for (const k of kfs) {
      const key = k.sopStepId ?? null
      if (!byStep.has(key)) byStep.set(key, [])
      byStep.get(key)!.push(k)
    }
    const steps: CycleStepSpan[] = []
    for (const [id, list] of byStep) {
      const times = list.map((k) => k.time)
      steps.push({
        sopStepId: id,
        text: id ? (sopText(id) || '(已删除步骤)') : '(未关联步骤)',
        startTime: Math.min(...times),
        endTime: Math.max(...times),
        count: list.length,
      })
    }
    steps.sort((a, b) => {
      const ai = a.sopStepId ? sopIndex.get(a.sopStepId) ?? 999 : 999
      const bi = b.sopStepId ? sopIndex.get(b.sopStepId) ?? 999 : 999
      return ai - bi || a.startTime - b.startTime
    })
    return {
      cycleIndex: ci + 1,
      startTime: Math.min(...kfs.map((k) => k.time)),
      endTime: Math.max(...kfs.map((k) => k.time)),
      steps,
    }
  })

  return { cycles: segments, gapThreshold, notes }
}

/** 生成「周期动作覆盖」TSV（周期号、SOP 步骤、起止时间） */
export function buildCycleCoverageTsv(est: CycleEstimate): string {
  const rows: string[] = []
  for (const c of est.cycles) {
    for (const s of c.steps) {
      rows.push(
        [
          `周期 ${c.cycleIndex}`,
          s.text,
          s.startTime.toFixed(2),
          s.endTime.toFixed(2),
        ].join('\t'),
      )
    }
  }
  const header = '周期\t动作\t起始(s)\t结束(s)'
  return rows.length > 0 ? `${header}\n${rows.join('\n')}\n` : `${header}\n`
}
