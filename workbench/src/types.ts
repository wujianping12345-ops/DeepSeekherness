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

/** 导入的项目视频（仅保存元数据，不含文件内容） */
export interface ImportedVideo {
  name: string
  relativePath: string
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
  /** 项目目录中的视频文件（按文件名排序，第一个用于导入后自动加载） */
  videos?: ImportedVideo[]
  importedAt: number
}

/** 四阶段 */
export type StageId = 'extract' | 'ai' | 'full' | 'delivery'

export interface StageState {
  status: 'pending' | 'confirmed'
  note: string
}

// ---------- SOP 工艺卡 ----------

/** 工艺卡工序代表图引用：视频关键帧或已导入示范图 */
export type SopCardImageRef =
  | { kind: 'keyframe'; keyframeId: string }
  | { kind: 'image'; imageId: string }

export interface SopCardBomItem {
  id: string
  /** 物料名称 */
  name: string
  /** 规格 */
  spec: string
  /** 数量 */
  qty: string
}

export interface SopCardStep {
  id: string
  /** 关联源 SOP 步骤 id（用于推荐代表帧与保留原文，可为空） */
  sopStepId: string | null
  /** 代表图引用，空表示待确认 / 缺图 */
  imageRef: SopCardImageRef | null
  /** 是否在代表图上显示标注框 */
  showBoxes: boolean
  /** 中文操作描述 */
  cn: string
  /** 英文操作描述 */
  en: string
  /** 关键工序 */
  isKey: boolean
  /** 角色分工（如 A / B / A+B） */
  role: string
}

export interface SopCardSignOff {
  preparedBy: string
  reviewedBy: string
  approvedBy: string
  /** 编码 P/N */
  pn: string
  date: string
}

export interface SopCardDraft {
  id: string
  /** 工艺卡编号 */
  sopNumber: string
  /** 版本 */
  version: string
  titleCn: string
  titleEn: string
  /** 工位 */
  station: string
  /** 型号 */
  sku: string
  /** 作业人数及角色 */
  workers: string
  /** 节拍 */
  takt: string
  steps: SopCardStep[]
  bom: SopCardBomItem[]
  /** 工具与防护用品（每行一项） */
  tools: string
  /** 注意事项（每行一项） */
  notes: string
  /** 检查要点（每行一项） */
  checks: string
  signOff: SopCardSignOff
  /** 是否为已确认版本 */
  confirmed: boolean
  confirmedAt: number | null
  updatedAt: number
}

/** 工艺卡草稿与最近一次已确认版本（草稿可编辑，确认版本只读保留） */
export interface SopCardState {
  draft: SopCardDraft | null
  confirmed: SopCardDraft | null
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
  /** SOP 工艺卡草稿与确认版本 */
  sopCard?: SopCardState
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
