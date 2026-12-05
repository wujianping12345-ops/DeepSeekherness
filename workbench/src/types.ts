export interface Project {
  id: string
  /** 工位 */
  station: string
  /** SKU */
  sku: string
  createdAt: number
}

export interface SopStep {
  id: string
  text: string
}

export interface Keyframe {
  id: string
  /** 视频播放时间（秒） */
  time: number
  /** 关联的 SOP 步骤 id（稳定引用，改名/重排不受影响） */
  sopStepId: string | null
}

export interface ProjectData {
  sops: SopStep[]
  keyframes: Keyframe[]
}

export interface AppState {
  projects: Project[]
  activeProjectId: string | null
  /** 侧栏展开时的宽度（像素） */
  sidebarWidth: number
  sidebarCollapsed: boolean
  projectData: Record<string, ProjectData>
}
