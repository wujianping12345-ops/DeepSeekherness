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

/** 视频画框（标注框，归一化坐标 0..1，相对视频原始尺寸） */
export interface Box {
  id: string
  /** 类别名（字符串快照；重命名/删除类别清单不改已有框或 XML） */
  label: string
  x: number
  y: number
  w: number
  h: number
}

export interface Keyframe {
  id: string
  /** 视频播放时间（秒） */
  time: number
  /** 关联的 SOP 步骤 id（稳定引用，改名/重排不受影响） */
  sopStepId: string | null
  /** 备注（由抽帧 TSV 恢复时写入） */
  note?: string
  /** 该关键帧上的标注框 */
  boxes?: Box[]
}

/** 导入的 example 图片（仅保存元数据，不含像素数据） */
export interface ImportedImage {
  id: string
  /** 文件名（不含目录） */
  name: string
  /** 相对路径（用于展示来源） */
  relativePath: string
  /** 是否存在同名 Pascal VOC XML */
  hasXml: boolean
  /** 从带时间的文件名解析出的时间（秒），无法解析为 null */
  time: number | null
  /** 该图片上的标注框（图片标注编辑器，按项目持久化） */
  boxes?: Box[]
}

/** 项目自带的文档（PDF / 各类 TSV） */
export interface ImportedDoc {
  name: string
  relativePath: string
  kind: 'pdf' | 'tsv-frames' | 'tsv-cover' | 'tsv-review' | 'tsv-other'
}

/** 项目目录导入结果 */
export interface ProjectImport {
  dirName: string
  images: ImportedImage[]
  labels: string[]
  labelsSource: 'labels.txt' | 'classes.txt' | null
  docs: ImportedDoc[]
  importedAt: number
}

/** 四阶段 */
export type StageId = 'extract' | 'ai' | 'full' | 'delivery'

export interface StageState {
  status: 'pending' | 'confirmed'
  note: string
}

export interface ProjectData {
  sops: SopStep[]
  keyframes: Keyframe[]
  /** 项目目录导入结果（可选，向后兼容既有草稿） */
  import?: ProjectImport
  /** 四阶段状态（可选，缺失时按默认 pending 处理） */
  stages?: Partial<Record<StageId, StageState>>
  /** 项目类别清单（可在标注中创建/重命名/删除，不影响已有框与 XML） */
  classes?: string[]
}

export interface AppState {
  projects: Project[]
  activeProjectId: string | null
  /** 侧栏展开时的宽度（像素） */
  sidebarWidth: number
  sidebarCollapsed: boolean
  projectData: Record<string, ProjectData>
  /** 全局历史类别（跨项目复用） */
  classHistory?: string[]
}
