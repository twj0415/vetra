import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Button, Tooltip } from 'antd'
import { ArrowLeft, FileText, Pencil } from 'lucide-react'
import { InfiniteCanvasSurface } from '@/components/canvas/infinite-canvas-surface'
import { CanvasTopBarSurface } from '@/components/canvas/canvas-top-bar-surface'
import { CanvasZoomControlsSurface } from '@/components/canvas/canvas-zoom-controls-surface'
import { NodeExternalHeader } from '@/components/canvas/canvas-node-header'
import { canvasTextContainerClass, canvasTextEditorClass, canvasTextViewClass, canvasTextStyle } from '@/components/canvas/canvas-text-presentation'
import { canvasThemes } from '@/lib/canvas-theme'
import { DEFAULT_CANVAS_BACKGROUND_MODE } from '@/lib/canvas/canvas-appearance-values'
import { CanvasNodeType, type CanvasNodeData, type ViewportTransform } from '@/types/canvas'
import type { DemoProject } from './demo-projects'

const noop = () => {}
const theme = canvasThemes.light

export function DemoCanvas({ project, onChange, onBack, onCreate }: { project: DemoProject; onChange: (project: DemoProject) => void; onBack: () => void; onCreate: () => void }) {
  const container = useRef<HTMLDivElement>(null)
  const projectRef = useRef(project)
  projectRef.current = project
  const [viewport, setViewport] = useState<ViewportTransform>(project.viewport || { x: 80, y: 140, k: 1 })
  const viewportRef = useRef(viewport)
  viewportRef.current = viewport
  const [selected, setSelected] = useState<string | null>(null)
  const [editingText, setEditingText] = useState<string | null>(null)
  const [editingName, setEditingName] = useState<string | null>(null)
  const [nameDraft, setNameDraft] = useState('')
  const [titleEditing, setTitleEditing] = useState(false)
  const [titleDraft, setTitleDraft] = useState(project.title)
  const [snap, setSnap] = useState(false)
  const drag = useRef<{ id: string; pointerId: number; x: number; y: number; origin: { x: number; y: number } } | null>(null)

  const updateViewport = (next: ViewportTransform) => {
    viewportRef.current = next
    setViewport(next)
    onChange({ ...projectRef.current, viewport: next })
  }
  const updateNode = (id: string, patch: Partial<CanvasNodeData>) => {
    const current = projectRef.current
    const next = { ...current, updatedAt: new Date().toISOString(), nodes: current.nodes.map(node => node.id === id ? { ...node, ...patch } : node) }
    projectRef.current = next
    onChange(next)
  }
  const fit = () => {
    const element = container.current
    if (!element) return
    const nodes = projectRef.current.nodes
    if (!nodes.length) { updateViewport({ x: element.clientWidth / 2, y: element.clientHeight / 2, k: 1 }); return }
    const left = Math.min(...nodes.map(node => node.position.x))
    const top = Math.min(...nodes.map(node => node.position.y))
    const width = Math.max(...nodes.map(node => node.position.x + node.width)) - left
    const height = Math.max(...nodes.map(node => node.position.y + node.height)) - top
    const k = Math.min(1, Math.max(.05, Math.min((element.clientWidth - 100) / width, (element.clientHeight - 200) / height)))
    updateViewport({ x: (element.clientWidth - width * k) / 2 - left * k, y: 100 + (element.clientHeight - 200 - height * k) / 2 - top * k, k })
  }
  useLayoutEffect(() => { if (!project.viewport) fit() }, [])
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setEditingText(null); setEditingName(null); setSelected(null) }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [])
  const zoom = (k: number) => {
    const current = viewportRef.current
    const x = (container.current?.clientWidth || 0) / 2
    const y = (container.current?.clientHeight || 0) / 2
    updateViewport({ x: x - (x - current.x) * k / current.k, y: y - (y - current.y) * k / current.k, k })
  }
  const startDrag = (event: ReactPointerEvent<HTMLDivElement>, node: CanvasNodeData) => {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || (event.target as HTMLElement).closest('button,input,textarea')) return
    event.stopPropagation()
    event.preventDefault()
    setSelected(node.id)
    setEditingText(null)
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { id: node.id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, origin: { ...node.position } }
  }
  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    const step = snap ? 24 : 1
    updateNode(current.id, { position: {
      x: Math.round((current.origin.x + (event.clientX - current.x) / viewportRef.current.k) / step) * step,
      y: Math.round((current.origin.y + (event.clientY - current.y) / viewportRef.current.k) / step) * step,
    } })
  }
  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }
  const commitName = () => { if (editingName && nameDraft.trim()) updateNode(editingName, { title: nameDraft.trim() }); setEditingName(null) }
  const commitTitle = () => { if (titleDraft.trim()) onChange({ ...projectRef.current, title: titleDraft.trim(), updatedAt: new Date().toISOString() }); setTitleEditing(false) }
  const addText = () => {
    const current = projectRef.current
    const v = viewportRef.current
    const node: CanvasNodeData = { id: crypto.randomUUID(), type: CanvasNodeType.Text, title: '文本', position: { x: ((container.current?.clientWidth || 800) / 2 - v.x) / v.k - 160, y: ((container.current?.clientHeight || 600) / 2 - v.y) / v.k - 100 }, width: 320, height: 240, metadata: { content: '' } }
    onChange({ ...current, nodes: [...current.nodes, node], updatedAt: new Date().toISOString() })
    setSelected(node.id); setEditingText(node.id)
  }

  return <section className="canvas-workbench-theme demo-canvas" data-canvas-theme="light" aria-label={`画布：${project.title}`}>
    <InfiniteCanvasSurface colorTheme="light" containerRef={container} viewport={viewport} onViewportChange={updateViewport} backgroundMode={DEFAULT_CANVAS_BACKGROUND_MODE} onCanvasDeselect={() => { setSelected(null); setEditingText(null) }}>
      {project.links?.length ? <svg aria-hidden="true" className="pointer-events-none absolute overflow-visible" width={1} height={1}>
        {project.links.map(([sourceId, targetId]) => {
          const source = project.nodes.find(node => node.id === sourceId)
          const target = project.nodes.find(node => node.id === targetId)
          if (!source || !target) return null
          const startX = source.position.x + source.width
          const startY = source.position.y + source.height / 2
          const endX = target.position.x
          const endY = target.position.y + target.height / 2
          const midpoint = (startX + endX) / 2
          return <path key={`${sourceId}-${targetId}`} d={`M ${startX} ${startY} C ${midpoint} ${startY} ${midpoint} ${endY} ${endX} ${endY}`} fill="none" stroke="var(--text-tertiary)" strokeWidth={2} />
        })}
      </svg> : null}
      {project.nodes.map(node => {
        const active = selected === node.id
        const image = node.type === CanvasNodeType.Image
        return <div key={node.id} className="node-element absolute" data-node-id={node.id} data-node-type={node.type} data-selected={active} style={{ transform: `translate(${node.position.x}px, ${node.position.y}px)`, width: node.width, height: node.height }}
          onPointerDown={event => startDrag(event, node)} onPointerMove={moveDrag} onPointerUp={finishDrag} onPointerCancel={finishDrag} onLostPointerCapture={() => { drag.current = null }}
          onDoubleClick={event => { if (!image) { event.stopPropagation(); setSelected(node.id); setEditingText(node.id) } }}>
          <NodeExternalHeader node={node} scale={viewport.k} dimensionLabel={image ? `${node.width} × ${node.height}` : null} active={active} editable editing={editingName === node.id} draft={nameDraft} theme={theme}
            onDraftChange={setNameDraft} onEdit={() => { setSelected(node.id); setEditingName(node.id); setNameDraft(node.title) }} onCommit={commitName} onCancel={() => setEditingName(null)} />
          <div className="canvas-node-shell relative h-full w-full overflow-visible rounded-[var(--node-radius)]" data-node-selected={active ? 'true' : 'false'} style={{ background: image ? 'transparent' : `var(--canvas-node-surface, ${theme.node.fill})`, border: `1px solid ${active ? 'var(--canvas-node-selected-stroke, transparent)' : 'transparent'}`, boxShadow: active ? `var(--canvas-node-selected-shadow, ${theme.node.hoverShadow})` : `var(--canvas-node-shadow, ${theme.node.shadow})` }}>
            <div className="relative flex h-full w-full items-center justify-center overflow-hidden rounded-[inherit]">
              {image ? <img className="h-full w-full object-contain" src={node.metadata?.content} alt={node.title} draggable={false} /> : <div className={canvasTextContainerClass}>
                {editingText === node.id ? <textarea autoFocus data-canvas-no-zoom aria-label={`文字内容：${node.title}`} className={canvasTextEditorClass} style={canvasTextStyle(theme, node.metadata?.fontSize)} value={node.metadata?.content || ''}
                  onPointerDown={event => event.stopPropagation()} onWheel={event => event.stopPropagation()} onChange={event => updateNode(node.id, { metadata: { ...node.metadata, content: event.target.value } })} onBlur={() => setEditingText(null)} />
                  : <div className={canvasTextViewClass} style={canvasTextStyle(theme, node.metadata?.fontSize)} onWheel={event => event.stopPropagation()}>{node.metadata?.content}</div>}
              </div>}
            </div>
            {active && !image && editingText !== node.id && <Tooltip title="编辑文字"><button type="button" data-canvas-no-zoom className="demo-text-edit product-icon-button" aria-label={`编辑文字：${node.title}`} onClick={() => setEditingText(node.id)}><Pencil size={16} /></button></Tooltip>}
          </div>
        </div>
      })}
    </InfiniteCanvasSurface>
    <CanvasTopBarSurface colorTheme="light" leading={<Tooltip title="返回作品"><Button type="text" aria-label="返回作品列表" icon={<ArrowLeft size={17} />} onClick={onBack} /></Tooltip>}
      title={project.title} titleDraft={titleDraft} isTitleEditing={titleEditing} onTitleDraftChange={setTitleDraft} onStartTitleEditing={() => { setTitleDraft(project.title); setTitleEditing(true) }} onFinishTitleEditing={commitTitle} onCancelTitleEditing={() => setTitleEditing(false)}
      workspaceView="workflow" onWorkspaceViewChange={noop} syncStatus={<span className="demo-session-label">本次演示</span>} canUndo={false} canRedo={false} onCreateCanvas={onCreate} onSave={noop} onForceSave={noop} onImportImage={noop} onImportLibTV={noop} onImportTapNow={noop} onUndo={noop} onRedo={noop} mediaPerformanceMode="auto" onMediaPerformanceModeChange={noop} onOpenSearch={noop} onEnterFocusMode={noop} />
    <div className="demo-canvas-add" data-canvas-no-zoom><Tooltip title="添加文本"><Button aria-label="添加文本节点" icon={<FileText size={18} />} onClick={addText} /></Tooltip></div>
    <div className="canvas-view-controls absolute bottom-[calc(var(--canvas-inset-y)+var(--space-16))] left-[var(--canvas-inset-x)] flex items-end lg:bottom-[var(--canvas-inset-y)]" data-canvas-no-zoom>
      <CanvasZoomControlsSurface colorTheme="light" containerRef={container} scale={viewport.k} onScaleChange={zoom} onFitContent={fit} snapToGrid={snap} onSnapToGridChange={setSnap} showConnections={false} onToggleConnections={noop} isMiniMapOpen={false} onToggleMiniMap={noop} />
    </div>
  </section>
}
