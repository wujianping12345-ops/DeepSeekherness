import { useCallback, useEffect, useRef, useState } from 'react'
import type { AppState, Box, ImportedImage, Project, ProjectData, SopCardDraft } from './types'
import { createId, loadState, saveState } from './storage'
import { moveItem } from './utils'
import { generateCardDraft } from './sopCard'
import type { ScanResult } from './projectImport'
import { captureFrame, exportAnnotations, frameFilename, keyframesTsvFilename, planExport, parseVocXml } from './export'
import type { ExportResult } from './export'
import Sidebar from './components/Sidebar'
import VideoPanel from './components/VideoPanel'
import SopPanel from './components/SopPanel'
import PartNameReviewPanel from './components/PartNameReviewPanel'
import SopCardPanel from './components/SopCardPanel'
import KeyframePanel from './components/KeyframePanel'
import ImportPanel from './components/ImportPanel'
import AnnotationPanel from './components/AnnotationPanel'
import ImageEditorPanel from './components/ImageEditorPanel'
import AiPanel from './components/AiPanel'
import YoloPanel from './components/YoloPanel'
import DeliveryPanel from './components/DeliveryPanel'
import LocalServicePanel from './components/LocalServicePanel'
import './App.css'

type View = 'workbench' | 'sopCard' | 'ai' | 'yolo'

function projectLabel(p: Project): string {
  const parts = [p.station, p.sku].filter(Boolean)
  return parts.join(' / ') || '未命名项目'
}

export default function App() {
  const [state, setState] = useState<AppState>(() => loadState())
  const [videoStatus, setVideoStatus] = useState({ selected: false, ready: false })
  const [importFeedback, setImportFeedback] = useState<string | null>(null)
  const [selectedKeyframeId, setSelectedKeyframeId] = useState<string | null>(null)
  const [selectedBoxId, setSelectedBoxId] = useState<string | null>(null)
  const [currentLabel, setCurrentLabel] = useState('')
  const [exporting, setExporting] = useState(false)
  const [exportResult, setExportResult] = useState<ExportResult | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({})
  /** 导入项目后自动加载的第一个视频（会话内有效） */
  const [autoVideo, setAutoVideo] = useState<{ url: string; name: string } | null>(null)
  const [view, setView] = useState<View>('workbench')
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    saveState(state)
  }, [state])

  const activeProject =
    state.projects.find((p) => p.id === state.activeProjectId) ?? null
  const activeData: ProjectData = activeProject
    ? state.projectData[activeProject.id] ?? { sops: [], keyframes: [] }
    : { sops: [], keyframes: [] }

  const projectClasses = activeData.classes ?? []
  const historyClasses = state.classHistory ?? []
  const importLabels = activeData.import?.labels ?? []
  const availableClasses = Array.from(
    new Set([...importLabels, ...projectClasses, ...historyClasses]),
  )
  const selectedKeyframe =
    activeData.keyframes.find((k) => k.id === selectedKeyframeId) ?? null

  const patchProjectData = useCallback(
    (projectId: string, patch: (d: ProjectData) => ProjectData) => {
      setState((prev) => ({
        ...prev,
        projectData: {
          ...prev.projectData,
          [projectId]: patch(
            prev.projectData[projectId] ?? { sops: [], keyframes: [] },
          ),
        },
      }))
    },
    [],
  )

  // ---------- 项目 ----------
  const addProject = useCallback((station: string, sku: string) => {
    const id = createId()
    setState((prev) => ({
      ...prev,
      projects: [
        ...prev.projects,
        { id, station, sku, createdAt: Date.now() },
      ],
      activeProjectId: id,
    }))
  }, [])

  const removeProject = useCallback((id: string) => {
    setState((prev) => {
      const projects = prev.projects.filter((p) => p.id !== id)
      const projectData = { ...prev.projectData }
      delete projectData[id]
      const activeProjectId =
        prev.activeProjectId === id ? projects[0]?.id ?? null : prev.activeProjectId
      return { ...prev, projects, projectData, activeProjectId }
    })
  }, [])

  const selectProject = useCallback((id: string) => {
    setState((prev) => ({ ...prev, activeProjectId: id }))
  }, [])

  const setSidebarWidth = useCallback((width: number) => {
    const clamped = Math.max(160, Math.min(560, width))
    setState((prev) => ({ ...prev, sidebarWidth: clamped, sidebarCollapsed: false }))
  }, [])

  const toggleSidebar = useCallback(() => {
    setState((prev) => ({ ...prev, sidebarCollapsed: !prev.sidebarCollapsed }))
  }, [])

  // ---------- SOP ----------
  const addSopStep = useCallback(
    (projectId: string) => {
      patchProjectData(projectId, (d) => ({
        ...d,
        sops: [...d.sops, { id: createId(), text: '' }],
      }))
    },
    [patchProjectData],
  )

  const updateSopStep = useCallback(
    (projectId: string, stepId: string, text: string) => {
      patchProjectData(projectId, (d) => ({
        ...d,
        sops: d.sops.map((s) => (s.id === stepId ? { ...s, text } : s)),
      }))
    },
    [patchProjectData],
  )

  const moveSopStep = useCallback(
    (projectId: string, stepId: string, dir: -1 | 1) => {
      patchProjectData(projectId, (d) => {
        const index = d.sops.findIndex((s) => s.id === stepId)
        const to = index + dir
        if (index < 0 || to < 0 || to >= d.sops.length) return d
        return { ...d, sops: moveItem(d.sops, index, to) }
      })
    },
    [patchProjectData],
  )

  const reorderSops = useCallback(
    (projectId: string, from: number, to: number) => {
      patchProjectData(projectId, (d) => ({ ...d, sops: moveItem(d.sops, from, to) }))
    },
    [patchProjectData],
  )

  const removeSopStep = useCallback(
    (projectId: string, stepId: string) => {
      patchProjectData(projectId, (d) => ({
        ...d,
        sops: d.sops.filter((s) => s.id !== stepId),
        // 步骤被删除后，清空指向它的关键帧关联
        keyframes: d.keyframes.map((k) =>
          k.sopStepId === stepId ? { ...k, sopStepId: null } : k,
        ),
      }))
    },
    [patchProjectData],
  )

  // ---------- 关键帧 ----------
  const markCurrentFrame = useCallback(() => {
    const video = videoRef.current
    if (!activeProject || !video || !videoStatus.ready) return
    const time = video.currentTime
    const id = createId()
    patchProjectData(activeProject.id, (d) => ({
      ...d,
      keyframes: [...d.keyframes, { id, time, sopStepId: null }],
    }))
    setSelectedKeyframeId(id)
    setSelectedBoxId(null)
  }, [activeProject, videoStatus.ready, patchProjectData])

  const jumpToTime = useCallback((time: number) => {
    const video = videoRef.current
    if (!video) return
    video.currentTime = time
  }, [])

  const jumpToVideo = useCallback(
    (time: number) => {
      setView('workbench')
      jumpToTime(time)
    },
    [jumpToTime],
  )

  const moveKeyframe = useCallback(
    (projectId: string, keyframeId: string, dir: -1 | 1) => {
      patchProjectData(projectId, (d) => {
        const index = d.keyframes.findIndex((k) => k.id === keyframeId)
        const to = index + dir
        if (index < 0 || to < 0 || to >= d.keyframes.length) return d
        return { ...d, keyframes: moveItem(d.keyframes, index, to) }
      })
    },
    [patchProjectData],
  )

  const reorderKeyframes = useCallback(
    (projectId: string, from: number, to: number) => {
      patchProjectData(projectId, (d) => ({
        ...d,
        keyframes: moveItem(d.keyframes, from, to),
      }))
    },
    [patchProjectData],
  )

  const removeKeyframe = useCallback(
    (projectId: string, keyframeId: string) => {
      patchProjectData(projectId, (d) => ({
        ...d,
        keyframes: d.keyframes.filter((k) => k.id !== keyframeId),
      }))
      setSelectedKeyframeId((prev) => (prev === keyframeId ? null : prev))
      setSelectedBoxId(null)
    },
    [patchProjectData],
  )

  const associateKeyframe = useCallback(
    (projectId: string, keyframeId: string, sopStepId: string | null) => {
      patchProjectData(projectId, (d) => ({
        ...d,
        keyframes: d.keyframes.map((k) =>
          k.id === keyframeId ? { ...k, sopStepId } : k,
        ),
      }))
    },
    [patchProjectData],
  )

  // ---------- 画框与导出 ----------
  const selectKeyframe = useCallback((id: string) => {
    setSelectedKeyframeId(id)
    setSelectedBoxId(null)
  }, [])

  const selectBox = useCallback((id: string | null) => {
    setSelectedBoxId(id)
  }, [])

  const ensureClass = useCallback(
    (name: string) => {
      if (!activeProject || !name) return
      setState((prev) => {
        const pd = prev.projectData[activeProject.id] ?? { sops: [], keyframes: [] }
        const classes = pd.classes ?? []
        const history = prev.classHistory ?? []
        const nextClasses = classes.includes(name) ? classes : [...classes, name]
        const nextHistory = history.includes(name) ? history : [...history, name]
        if (nextClasses === classes && nextHistory === history) return prev
        return {
          ...prev,
          classHistory: nextHistory,
          projectData: {
            ...prev.projectData,
            [activeProject.id]: { ...pd, classes: nextClasses },
          },
        }
      })
    },
    [activeProject],
  )

  const addBox = useCallback(
    (rect: { x: number; y: number; w: number; h: number }) => {
      if (!activeProject || !selectedKeyframeId) return
      const box: Box = { id: createId(), label: currentLabel, ...rect }
      patchProjectData(activeProject.id, (d) => ({
        ...d,
        keyframes: d.keyframes.map((k) =>
          k.id === selectedKeyframeId
            ? { ...k, boxes: [...(k.boxes ?? []), box] }
            : k,
        ),
      }))
      if (currentLabel) ensureClass(currentLabel)
    },
    [activeProject, selectedKeyframeId, currentLabel, patchProjectData, ensureClass],
  )

  const changeBoxLabel = useCallback(
    (boxId: string, label: string) => {
      if (!activeProject || !selectedKeyframeId) return
      patchProjectData(activeProject.id, (d) => ({
        ...d,
        keyframes: d.keyframes.map((k) =>
          k.id === selectedKeyframeId
            ? {
                ...k,
                boxes: (k.boxes ?? []).map((b) =>
                  b.id === boxId ? { ...b, label } : b,
                ),
              }
            : k,
        ),
      }))
      if (label) ensureClass(label)
    },
    [activeProject, selectedKeyframeId, patchProjectData, ensureClass],
  )

  const deleteBox = useCallback(
    (boxId: string) => {
      if (!activeProject || !selectedKeyframeId) return
      patchProjectData(activeProject.id, (d) => ({
        ...d,
        keyframes: d.keyframes.map((k) =>
          k.id === selectedKeyframeId
            ? { ...k, boxes: (k.boxes ?? []).filter((b) => b.id !== boxId) }
            : k,
        ),
      }))
      setSelectedBoxId((prev) => (prev === boxId ? null : prev))
    },
    [activeProject, selectedKeyframeId, patchProjectData],
  )

  // 移动 / 缩放已有框：回写归一化矩形
  const changeBoxRect = useCallback(
    (boxId: string, rect: { x: number; y: number; w: number; h: number }) => {
      if (!activeProject || !selectedKeyframeId) return
      patchProjectData(activeProject.id, (d) => ({
        ...d,
        keyframes: d.keyframes.map((k) =>
          k.id === selectedKeyframeId
            ? {
                ...k,
                boxes: (k.boxes ?? []).map((b) =>
                  b.id === boxId ? { ...b, ...rect } : b,
                ),
              }
            : k,
        ),
      }))
    },
    [activeProject, selectedKeyframeId, patchProjectData],
  )

  const createClass = useCallback(
    (name: string) => {
      const n = name.trim()
      if (n) ensureClass(n)
    },
    [ensureClass],
  )

  const renameClass = useCallback(
    (oldName: string, newName: string) => {
      if (!activeProject) return
      const n = newName.trim()
      if (!n || n === oldName) return
      patchProjectData(activeProject.id, (d) => ({
        ...d,
        classes: (d.classes ?? []).map((c) => (c === oldName ? n : c)),
      }))
    },
    [activeProject, patchProjectData],
  )

  const deleteClass = useCallback(
    (name: string) => {
      if (!activeProject) return
      patchProjectData(activeProject.id, (d) => ({
        ...d,
        classes: (d.classes ?? []).filter((c) => c !== name),
      }))
    },
    [activeProject, patchProjectData],
  )

  // 零件名称纠错：把某名称在所有关键帧与示范图标注框上改为新名称，
  // 同步改名类别清单，并把新名称记入全局历史类别（积累物品名称）。
  const renamePartName = useCallback(
    (oldName: string, newName: string) => {
      if (!activeProject) return
      const n = newName.trim()
      if (!n || n === oldName) return
      setState((prev) => {
        const pd = prev.projectData[activeProject.id] ?? { sops: [], keyframes: [] }
        const renameBoxes = (boxes?: Box[]): Box[] | undefined =>
          boxes ? boxes.map((b) => (b.label === oldName ? { ...b, label: n } : b)) : undefined
        const classes = [...new Set((pd.classes ?? []).map((c) => (c === oldName ? n : c)))]
        const history = prev.classHistory ?? []
        const nextHistory = [...new Set(history.map((c) => (c === oldName ? n : c)))]
        if (!nextHistory.includes(n)) nextHistory.push(n)
        return {
          ...prev,
          classHistory: nextHistory,
          projectData: {
            ...prev.projectData,
            [activeProject.id]: {
              ...pd,
              keyframes: pd.keyframes.map((k) => {
                const boxes = renameBoxes(k.boxes)
                return boxes ? { ...k, boxes } : k
              }),
              import: pd.import
                ? {
                    ...pd.import,
                    images: pd.import.images.map((img) => {
                      const boxes = renameBoxes(img.boxes)
                      return boxes ? { ...img, boxes } : img
                    }),
                  }
                : pd.import,
              classes,
            },
          },
        }
      })
    },
    [activeProject],
  )

  const handleExport = useCallback(
    async (mode: 'directory' | 'zip') => {
      const video = videoRef.current
      if (!activeProject || !video || !videoStatus.ready) return
      setExporting(true)
      setExportError(null)
      setExportResult(null)
      try {
        const plan = planExport(activeData.keyframes)
        const tsvName = keyframesTsvFilename(activeProject.station, activeProject.sku)
        const result = await exportAnnotations(mode, video, plan, activeData.keyframes, tsvName)
        setExportResult(result)
      } catch (e) {
        setExportError(`导出失败：${(e as Error)?.message ?? '未知错误'}`)
      } finally {
        setExporting(false)
      }
    },
    [activeProject, activeData.keyframes, videoStatus.ready],
  )

  // ---------- SOP 工艺卡 ----------
  const generateCard = useCallback(() => {
    if (!activeProject) return
    const existing = activeData.sopCard?.draft
    if (existing) {
      setView('sopCard')
      return
    }
    const draft = generateCardDraft(activeProject, activeData)
    patchProjectData(activeProject.id, (d) => ({
      ...d,
      sopCard: { ...(d.sopCard ?? { draft: null, confirmed: null }), draft },
    }))
    setView('sopCard')
  }, [activeProject, activeData, patchProjectData])

  const updateCard = useCallback(
    (next: SopCardDraft) => {
      if (!activeProject) return
      patchProjectData(activeProject.id, (d) => {
        const prev = d.sopCard ?? { draft: null, confirmed: null }
        // 任何编辑都会让当前草稿与已确认版本分离，成为待确认的新草稿
        const draft: SopCardDraft = { ...next, confirmed: false, confirmedAt: null }
        return { ...d, sopCard: { ...prev, draft } }
      })
    },
    [activeProject, patchProjectData],
  )

  const confirmCard = useCallback(() => {
    if (!activeProject) return
    patchProjectData(activeProject.id, (d) => {
      const draft = d.sopCard?.draft
      if (!draft) return d
      const snap: SopCardDraft = { ...draft, confirmed: true, confirmedAt: Date.now() }
      return {
        ...d,
        sopCard: { ...(d.sopCard ?? { draft: null, confirmed: null }), draft: snap, confirmed: snap },
      }
    })
  }, [activeProject, patchProjectData])

  const discardCard = useCallback(() => {
    if (!activeProject) return
    patchProjectData(activeProject.id, (d) => ({
      ...d,
      sopCard: { ...(d.sopCard ?? { draft: null, confirmed: null }), draft: null },
    }))
  }, [activeProject, patchProjectData])

  // 切换项目时重置标注与导出状态
  useEffect(() => {
    setSelectedKeyframeId(null)
    setSelectedBoxId(null)
    setExportResult(null)
    setExportError(null)
    setView('workbench')
  }, [state.activeProjectId])

  // 当前类别为空时默认取第一个可用类别
  useEffect(() => {
    if (!currentLabel && availableClasses.length > 0) {
      setCurrentLabel(availableClasses[0])
    }
  }, [availableClasses, currentLabel])

  // ---------- 项目导入与四阶段 ----------
  const setProjectStation = useCallback((projectId: string, station: string) => {
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) =>
        p.id === projectId ? { ...p, station } : p,
      ),
    }))
  }, [])

  const handleImported = useCallback(
    (result: ScanResult, station: string) => {
      if (!activeProject) return
      const existing = activeData.keyframes.length
      let feedback: string
      let keyframes: ProjectData['keyframes'] | null = null

      if (existing === 0) {
        const rows =
          result.frameRows.length > 0
            ? result.frameRows
            : result.import.images
                .filter((i) => i.time !== null)
                .map((i) => ({ time: i.time as number, note: i.name }))
        if (rows.length > 0) {
          keyframes = rows.map((r) => ({
            id: createId(),
            time: r.time,
            sopStepId: null,
            ...(r.note ? { note: r.note } : {}),
          }))
          feedback = `已从${
            result.frameRows.length > 0 ? '抽帧 TSV' : '带时间的文件名'
          }恢复 ${rows.length} 个关键帧。`
        } else {
          feedback = '未发现可恢复的关键帧（无抽帧 TSV 且文件名不含时间）。'
        }
      } else {
        feedback = '检测到已有网页关键帧草稿，优先保留，未覆盖。'
      }

      patchProjectData(activeProject.id, (d) => ({
        ...d,
        import: result.import,
        ...(keyframes ? { keyframes } : {}),
      }))
      if (station.trim() && station.trim() !== activeProject.station) {
        setProjectStation(activeProject.id, station.trim())
      }
      setImageUrls((prev) => ({ ...prev, ...result.imageUrls }))
      const firstVideo = result.import.videos?.[0]
      if (firstVideo) {
        const url = result.videoUrls[firstVideo.relativePath]
        if (url) setAutoVideo({ url, name: firstVideo.name })
      }
      setImportFeedback(feedback)
    },
    [activeProject, activeData.keyframes.length, patchProjectData, setProjectStation],
  )

  // ---------- 图片标注编辑器 ----------
  const saveImageBoxes = useCallback(
    (imageId: string, boxes: Box[]) => {
      if (!activeProject) return
      patchProjectData(activeProject.id, (d) => ({
        ...d,
        import: d.import
          ? {
              ...d.import,
              images: d.import.images.map((img) =>
                img.id === imageId ? { ...img, boxes } : img,
              ),
            }
          : d.import,
      }))
    },
    [activeProject, patchProjectData],
  )

  const loadEditorImages = useCallback(
    (files: File[]) => {
      if (!activeProject) return
      const imgFiles = files.filter((f) => /\.(jpg|jpeg|png)$/i.test(f.name))
      const xmlFiles = files.filter((f) => /\.xml$/i.test(f.name))
      const existingImages = activeData.import?.images ?? []
      const byName = new Map(existingImages.map((i) => [i.name, i]))

      // 同名图片复用既有 id（保留草稿框并恢复原图 URL），新图片使用新 id
      const entries = imgFiles.map((f) => {
        const base = f.name.replace(/\.(jpg|jpeg|png)$/i, '')
        const xml = xmlFiles.find((x) => x.name.toLowerCase() === `${base.toLowerCase()}.xml`)
        const prev = byName.get(f.name)
        const id = prev ? prev.id : createId()
        let url = ''
        try {
          url = URL.createObjectURL(f)
        } catch {
          url = ''
        }
        return { file: f, base, xml, prev, id, url }
      })

      // 解析同名 XML 恢复框（需图片尺寸，留待异步处理）
      void (async () => {
        const resolved: { id: string; name: string; hasXml: boolean; boxes?: Box[] }[] = []
        for (const e of entries) {
          let boxes: Box[] | undefined
          if (e.url && e.xml) {
            try {
              const size = await new Promise<{ w: number; h: number }>((resolve, reject) => {
                const im = new Image()
                im.onload = () => resolve({ w: im.naturalWidth, h: im.naturalHeight })
                im.onerror = () => reject(new Error('load fail'))
                im.src = e.url
              })
              boxes = parseVocXml(await e.xml.text(), size.w, size.h)
            } catch {
              boxes = undefined
            }
          }
          resolved.push({ id: e.id, name: e.file.name, hasXml: !!e.xml, boxes })
        }

        patchProjectData(activeProject.id, (d) => {
          const existing = d.import?.images ?? []
          const existingByName = new Map(existing.map((i) => [i.name, i]))
          const nextImages = [...existing]
          for (const r of resolved) {
            const prev = existingByName.get(r.name)
            if (prev) {
              // 同名图片：保留草稿框，仅恢复原图 URL 与 XML 元数据
              const idx = nextImages.findIndex((i) => i.id === prev.id)
              const hasDraftBoxes = (prev.boxes?.length ?? 0) > 0
              nextImages[idx] = {
                ...prev,
                hasXml: prev.hasXml || r.hasXml,
                ...(hasDraftBoxes ? {} : { boxes: r.boxes }),
              }
            } else {
              nextImages.push({
                id: r.id,
                name: r.name,
                relativePath: r.name,
                hasXml: r.hasXml,
                time: null,
                ...(r.boxes && r.boxes.length > 0 ? { boxes: r.boxes } : {}),
              })
            }
          }
          return {
            ...d,
            import: {
              ...(d.import ?? { dirName: '', images: [], labels: [], labelsSource: null, docs: [], importedAt: Date.now() }),
              images: nextImages,
            },
          }
        })

        const finalUrls: Record<string, string> = {}
        for (const e of entries) finalUrls[e.id] = e.url
        setImageUrls((prev) => ({ ...prev, ...finalUrls }))
      })()
    },
    [activeProject, activeData.import?.images, patchProjectData],
  )

  // 标注预览：捕获当前关键帧与标注框，生成预览图并自动载入图片编辑器
  const captureFramePreview = useCallback(async () => {
    const video = videoRef.current
    if (!activeProject || !video || !videoStatus.ready || !selectedKeyframe) return null
    const boxes = selectedKeyframe.boxes ?? []
    const blob = await captureFrame(video, selectedKeyframe.time, boxes)
    if (!blob) return null
    const url = URL.createObjectURL(blob)
    const name = frameFilename(selectedKeyframe.time)
    const existing = (activeData.import?.images ?? []).find((i) => i.name === name)
    const imageId = existing?.id ?? createId()
    const image: ImportedImage = {
      id: imageId,
      name,
      relativePath: `example/jpg/${name}`,
      hasXml: boxes.length > 0,
      time: selectedKeyframe.time,
      ...(boxes.length > 0 ? { boxes } : {}),
    }
    patchProjectData(activeProject.id, (d) => {
      const prev = d.import?.images ?? []
      const idx = prev.findIndex((i) => i.name === name)
      const nextImages =
        idx >= 0 ? prev.map((i, i2) => (i2 === idx ? image : i)) : [...prev, image]
      return {
        ...d,
        import: {
          ...(d.import ?? { dirName: '', images: [], labels: [], labelsSource: null, docs: [], importedAt: Date.now() }),
          images: nextImages,
        },
      }
    })
    setImageUrls((prev) => ({ ...prev, [imageId]: url }))
    return { url, name, boxCount: boxes.length }
  }, [activeProject, activeData.import?.images, videoStatus.ready, selectedKeyframe, patchProjectData])

  // 非输入区域按 S 记录当前帧
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (view !== 'workbench') return
      if (e.key.toLowerCase() !== 's') return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      markCurrentFrame()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [view, markCurrentFrame])

  // 画框快捷键：方向键步进、空格播放/暂停、Delete 删除选中框
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (view !== 'workbench') return
      const target = e.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      if (!videoStatus.ready) return
      const video = videoRef.current
      if (!video) return
      const FRAME = 1 / 30
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        video.currentTime = Math.max(0, video.currentTime - FRAME)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        video.currentTime = Math.min(video.duration || 0, video.currentTime + FRAME)
      } else if (e.key === ' ') {
        e.preventDefault()
        if (video.paused) void video.play()
        else video.pause()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedBoxId) {
        e.preventDefault()
        deleteBox(selectedBoxId)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [view, videoStatus.ready, selectedBoxId, deleteBox])

  return (
    <div className="app">
      <Sidebar
        projects={state.projects}
        activeProjectId={state.activeProjectId}
        sidebarWidth={state.sidebarWidth}
        sidebarCollapsed={state.sidebarCollapsed}
        onAddProject={addProject}
        onRemoveProject={removeProject}
        onSelectProject={selectProject}
        onResizeWidth={setSidebarWidth}
        onToggleCollapse={toggleSidebar}
      />
      <main className="main">
        {activeProject ? (
          <>
            <header className="main-header">
              <div>
                <h1>{projectLabel(activeProject)}</h1>
                <p className="muted">
                  工位：{activeProject.station}　SKU：{activeProject.sku}
                </p>
              </div>
            </header>
            <nav className="view-nav" aria-label="功能视图">
              <button
                className={view === 'workbench' ? 'active' : ''}
                onClick={() => setView('workbench')}
              >
                工作台
              </button>
              <button
                className={view === 'sopCard' ? 'active' : ''}
                onClick={() => setView('sopCard')}
              >
                SOP 工艺卡
              </button>
              <button
                className={view === 'ai' ? 'active' : ''}
                onClick={() => setView('ai')}
              >
                第一轮 AI 标注
              </button>
              <button
                className={view === 'yolo' ? 'active' : ''}
                onClick={() => setView('yolo')}
              >
                全量 YOLO
              </button>
            </nav>
            {view === 'workbench' && (
              <ImportPanel
                importData={activeData.import ?? null}
                station={activeProject.station}
                sku={activeProject.sku}
                feedback={importFeedback}
                onImported={handleImported}
              />
            )}
            <div
              className="video-holder"
              style={view === 'workbench' ? undefined : { display: 'none' }}
            >
              <VideoPanel
                videoRef={videoRef}
                onStatusChange={setVideoStatus}
                boxes={selectedKeyframe?.boxes ?? []}
                selectedBoxId={selectedBoxId}
                onSelectBox={selectBox}
                onAddBox={addBox}
                onChangeBox={changeBoxRect}
                onDeleteBox={deleteBox}
                onCapturePreview={captureFramePreview}
                hasSelectedKeyframe={!!selectedKeyframe}
                images={activeData.import?.images ?? []}
                imageUrls={imageUrls}
                autoVideo={autoVideo}
              />
            </div>
            {view === 'workbench' && (
              <>
                <KeyframePanel
                  keyframes={activeData.keyframes}
                  sops={activeData.sops}
                  videoReady={videoStatus.ready}
                  selectedKeyframeId={selectedKeyframeId}
                  onMarkCurrentFrame={markCurrentFrame}
                  onJump={jumpToTime}
                  onMove={(id, dir) => moveKeyframe(activeProject.id, id, dir)}
                  onReorder={(from, to) => reorderKeyframes(activeProject.id, from, to)}
                  onRemove={(id) => removeKeyframe(activeProject.id, id)}
                  onAssociate={(id, sopStepId) =>
                    associateKeyframe(activeProject.id, id, sopStepId)
                  }
                  onSelectKeyframe={selectKeyframe}
                />
                <SopPanel
                  sops={activeData.sops}
                  projectLabel={projectLabel(activeProject)}
                  onAddStep={() => addSopStep(activeProject.id)}
                  onChangeText={(stepId, text) =>
                    updateSopStep(activeProject.id, stepId, text)
                  }
                  onMove={(stepId, dir) => moveSopStep(activeProject.id, stepId, dir)}
                  onReorder={(from, to) => reorderSops(activeProject.id, from, to)}
                  onRemove={(stepId) => removeSopStep(activeProject.id, stepId)}
                  onGenerateCard={generateCard}
                />
                <PartNameReviewPanel
                  keyframes={activeData.keyframes}
                  images={activeData.import?.images ?? []}
                  imageUrls={imageUrls}
                  videoRef={videoRef}
                  videoReady={videoStatus.ready}
                  onRename={(oldName, newName) => renamePartName(oldName, newName)}
                  onJump={jumpToTime}
                />
                <AnnotationPanel
                  classes={projectClasses}
                  availableClasses={availableClasses}
                  selectedKeyframe={selectedKeyframe}
                  selectedBoxId={selectedBoxId}
                  currentLabel={currentLabel}
                  videoReady={videoStatus.ready}
                  hasKeyframes={activeData.keyframes.length > 0}
                  exporting={exporting}
                  exportResult={exportResult}
                  exportError={exportError}
                  onCurrentLabelChange={setCurrentLabel}
                  onCreateClass={createClass}
                  onRenameClass={renameClass}
                  onDeleteClass={deleteClass}
                  onSelectBox={selectBox}
                  onChangeBoxLabel={changeBoxLabel}
                  onDeleteBox={deleteBox}
                  onJump={jumpToTime}
                  onExport={handleExport}
                />
                <ImageEditorPanel
                  images={activeData.import?.images ?? []}
                  imageUrls={imageUrls}
                  classes={projectClasses}
                  history={historyClasses}
                  importLabels={importLabels}
                  sops={activeData.sops}
                  onSaveImage={saveImageBoxes}
                  onCreateClass={createClass}
                  onLoadImages={loadEditorImages}
                />
                <DeliveryPanel
                  station={activeProject.station}
                  sku={activeProject.sku}
                  images={activeData.import?.images ?? []}
                  keyframes={activeData.keyframes}
                  classes={availableClasses}
                  docs={activeData.import?.docs ?? []}
                  labelsSource={activeData.import?.labelsSource ?? null}
                  sops={activeData.sops}
                />
                <LocalServicePanel
                  images={activeData.import?.images ?? []}
                  classes={availableClasses}
                  imageUrls={imageUrls}
                />
              </>
            )}
            {view === 'sopCard' && (
              <SopCardPanel
                draft={activeData.sopCard?.draft ?? null}
                confirmed={activeData.sopCard?.confirmed ?? null}
                keyframes={activeData.keyframes}
                images={activeData.import?.images ?? []}
                imageUrls={imageUrls}
                videoRef={videoRef}
                videoReady={videoStatus.ready}
                onUpdate={updateCard}
                onConfirm={confirmCard}
                onDiscard={discardCard}
                onJump={jumpToVideo}
              />
            )}
            {view === 'ai' && (
              <AiPanel
                station={activeProject.station}
                sku={activeProject.sku}
                sops={activeData.sops}
                keyframes={activeData.keyframes}
                images={activeData.import?.images ?? []}
                classes={availableClasses}
                imageUrls={imageUrls}
                videoRef={videoRef}
              />
            )}
            {view === 'yolo' && (
              <YoloPanel
                keyframes={activeData.keyframes}
                classes={availableClasses}
                videoRef={videoRef}
              />
            )}
          </>
        ) : (
          <div className="empty-state">
            <p className="empty-title">标注工作台</p>
            <p className="muted">请先在左侧创建或选择一个项目。</p>
          </div>
        )}
      </main>
    </div>
  )
}
