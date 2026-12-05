import type { AppState } from './types'

const STORAGE_KEY = 'annotation-workbench:v1'

export const DEFAULT_SIDEBAR_WIDTH = 280

const DEFAULT_STATE: AppState = {
  projects: [],
  activeProjectId: null,
  sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
  sidebarCollapsed: false,
  projectData: {},
  classHistory: [],
}

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return { ...DEFAULT_STATE }
    const parsed = JSON.parse(raw) as Partial<AppState>
    return {
      projects: Array.isArray(parsed.projects) ? parsed.projects : [],
      activeProjectId:
        typeof parsed.activeProjectId === 'string' ? parsed.activeProjectId : null,
      sidebarWidth:
        typeof parsed.sidebarWidth === 'number'
          ? parsed.sidebarWidth
          : DEFAULT_SIDEBAR_WIDTH,
      sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
      projectData:
        parsed.projectData && typeof parsed.projectData === 'object'
          ? parsed.projectData
          : {},
      classHistory: Array.isArray(parsed.classHistory)
        ? parsed.classHistory.filter((c) => typeof c === 'string')
        : [],
    }
  } catch {
    return { ...DEFAULT_STATE }
  }
}

export function saveState(state: AppState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // 忽略隐私模式 / 配额限制导致的写入失败
  }
}

export function createId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}
