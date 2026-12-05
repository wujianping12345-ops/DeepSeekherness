import type { ProjectData, StageId, StageState } from './types'

export const STAGE_IDS: StageId[] = ['extract', 'ai', 'full', 'delivery']

export const STAGE_LABELS: Record<StageId, string> = {
  extract: '首轮抽帧',
  ai: '第一轮 AI 标注',
  full: '全量标注',
  delivery: '交付检查',
}

export const STAGE_DESCRIPTIONS: Record<StageId, string> = {
  extract: '首轮要有已有示范或生成图（导入 example 图片后即可确认）。',
  ai: 'DeepSeek 第一轮至少选中一张且所有选中图片有同名 XML。',
  full: '全量任务须先确认「第一轮 AI 标注」。',
  delivery: '交付由人工确认。',
}

function defaultStageState(): StageState {
  return { status: 'pending', note: '' }
}

export function defaultStages(): Record<StageId, StageState> {
  return {
    extract: defaultStageState(),
    ai: defaultStageState(),
    full: defaultStageState(),
    delivery: defaultStageState(),
  }
}

/** 合并存储的四阶段状态与默认值（容忍旧数据缺失字段） */
export function mergedStages(data: ProjectData): Record<StageId, StageState> {
  const base = defaultStages()
  const stored = data.stages ?? {}
  for (const id of STAGE_IDS) {
    const s = stored[id]
    if (s) {
      base[id] = {
        status: s.status === 'confirmed' ? 'confirmed' : 'pending',
        note: typeof s.note === 'string' ? s.note : '',
      }
    }
  }
  return base
}

export type StageDisplayStatus = 'pending-entry' | 'pending-confirm' | 'confirmed'

export interface StageView {
  id: StageId
  label: string
  description: string
  status: StageDisplayStatus
  blockedReason: string | null
  note: string
}

/**
 * 派生每个阶段的展示状态：
 * - 已确认：status 为 confirmed；
 * - 待确认：前置条件满足但尚未确认；
 * - 待进入：前置条件不满足（返回阻塞原因）。
 */
export function deriveStageViews(data: ProjectData): StageView[] {
  const stages = mergedStages(data)
  const imageCount = data.import?.images.length ?? 0
  const confirmed = (id: StageId) => stages[id].status === 'confirmed'

  const gates: Record<StageId, { ok: boolean; reason: string }> = {
    extract: {
      ok: imageCount > 0,
      reason: '无示范或生成图：请先导入项目目录（含 example 图片）。',
    },
    ai: {
      ok: confirmed('extract'),
      reason: '须先确认「首轮抽帧」。',
    },
    full: {
      ok: confirmed('ai'),
      reason: '须先确认「第一轮 AI 标注」。',
    },
    delivery: {
      ok: confirmed('full'),
      reason: '须先确认「全量标注」。',
    },
  }

  return STAGE_IDS.map((id) => {
    const st = stages[id]
    if (st.status === 'confirmed') {
      return {
        id,
        label: STAGE_LABELS[id],
        description: STAGE_DESCRIPTIONS[id],
        status: 'confirmed',
        blockedReason: null,
        note: st.note,
      }
    }
    const gate = gates[id]
    if (gate.ok) {
      return {
        id,
        label: STAGE_LABELS[id],
        description: STAGE_DESCRIPTIONS[id],
        status: 'pending-confirm',
        blockedReason: null,
        note: st.note,
      }
    }
    return {
      id,
      label: STAGE_LABELS[id],
      description: STAGE_DESCRIPTIONS[id],
      status: 'pending-entry',
      blockedReason: gate.reason,
      note: st.note,
    }
  })
}
