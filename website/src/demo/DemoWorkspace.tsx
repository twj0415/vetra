import { useEffect, useRef, useState } from 'react'
import { Button, Cascader, Input, Tooltip } from 'antd'
import { ArrowUp, Check, Copy, Image, LibraryBig, Paperclip, Settings, SlidersHorizontal, Video } from 'lucide-react'
import { WorkspaceFrame } from '@/components/layout/workspace-frame'
import { WorkspaceSidebarSurface } from '@/components/layout/workspace-sidebar-surface'
import { CreationChatHeader } from '@/components/creation/creation-chat-header'
import { CreationModeTabs } from '@/components/creation/creation-mode-tabs'
import { CreationInspirationEmpty, CreationInspirationSurface, CreationInspirationToolbar } from '@/components/creation/creation-inspiration-surface'
import { ASSISTANT_EDITOR_CLASS_NAME, AssistantComposerFooter, AssistantComposerInput, AssistantComposerSurface } from '@/components/assistant/assistant-composer-surface'
import { AssistantPromptHints } from '@/components/assistant/assistant-prompt-hints'
import { CreationWelcome } from '@/pages/create/creation-welcome'
import { creativeCopy } from '@/constants/creative-copy'
import { NAVIGATION_ITEMS } from '@/constants/navigation'
import { DemoLibrary } from './DemoLibrary'
import { DemoCanvas } from './DemoCanvas'
import { createDemoProjects, newDemoProject, type DemoProject } from './demo-projects'

type Message = { id: number; role: 'user' | 'assistant'; text: string; time?: string }
const navigationGroups = [{ items: NAVIGATION_ITEMS.filter(item => item.id !== 'settings').map(item => ({ id: item.id, title: item.label, icon: item.icon })) }]
const promptHints = [creativeCopy.textPlaceholder, ...creativeCopy.textSuggestions]
const noop = () => {}

export default function DemoWorkspace() {
  const [view, setView] = useState<'create' | 'library' | 'canvas'>('create')
  const [projects, setProjects] = useState(createDemoProjects)
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState(false)
  const [mobile, setMobile] = useState(() => window.matchMedia('(max-width: 1023px)').matches)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [messages, setMessages] = useState<Message[]>([])
  const [prompt, setPrompt] = useState('')
  const [title, setTitle] = useState('新对话')
  const [editing, setEditing] = useState(false)
  const [draftTitle, setDraftTitle] = useState('')
  const [notice, setNotice] = useState('')
  const [copied, setCopied] = useState<number | null>(null)
  const nextId = useRef(1)
  const sidebar = useRef<HTMLElement>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [inputHeight, setInputHeight] = useState(42)
  const compact = collapsed && !mobile
  const isHome = messages.length === 0

  useEffect(() => {
    const media = window.matchMedia('(max-width: 1023px)')
    const update = () => { setMobile(media.matches); setMobileOpen(false) }
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  useEffect(() => () => { clearTimeout(noticeTimer.current); clearTimeout(copyTimer.current) }, [])
  useEffect(() => { if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight }, [messages])
  useEffect(() => {
    const editor = input.current
    if (!editor) return
    editor.style.height = '0px'
    const height = Math.min(168, Math.max(42, editor.scrollHeight - 12))
    editor.style.height = ''
    setInputHeight(height)
  }, [prompt])
  useEffect(() => {
    if (!mobileOpen) return
    sidebar.current?.querySelector<HTMLButtonElement>('button')?.focus()
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      setMobileOpen(false)
      menuButton.current?.focus()
    }
    document.addEventListener('keydown', close, true)
    return () => document.removeEventListener('keydown', close, true)
  }, [mobileOpen])

  const closeSidebar = () => { setMobileOpen(false); menuButton.current?.focus() }
  const openProject = (id: string) => { setActiveProjectId(id); setView('canvas') }
  const createProject = () => { const project = newDemoProject(); setProjects(current => [project, ...current]); openProject(project.id) }
  const updateProject = (project: DemoProject) => setProjects(current => current.map(item => item.id === project.id ? project : item))
  const activeProject = projects.find(project => project.id === activeProjectId)
  const send = () => {
    const text = prompt.trim()
    if (!text) return
    if (isHome) setTitle(text.slice(0, 24))
    const id = nextId.current
    nextId.current += 2
    setMessages(current => [...current,
      { id, role: 'user', text },
      { id: id + 1, role: 'assistant', text: '收到你的想法了。这是一条预设的演示回复，你可以继续输入，体验对话界面的操作。', time: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) },
    ])
    setPrompt('')
    input.current?.focus()
  }
  const newChat = () => {
    setMessages([]); setPrompt(''); setTitle('新对话'); setEditing(false)
    requestAnimationFrame(() => input.current?.focus())
  }
  const finishRename = () => { if (draftTitle.trim()) setTitle(draftTitle.trim()); setEditing(false) }
  const copy = async (message: Message) => {
    try {
      await navigator.clipboard.writeText(message.text)
      clearTimeout(copyTimer.current)
      setCopied(message.id)
      copyTimer.current = setTimeout(() => setCopied(null), 1800)
    } catch {
      clearTimeout(noticeTimer.current)
      setNotice('浏览器未开放剪贴板权限')
      noticeTimer.current = setTimeout(() => setNotice(''), 3000)
    }
  }

  const navigation = <WorkspaceSidebarSurface collapsed={compact} groups={navigationGroups} activeId={view === 'create' ? 'create' : 'canvas'} brandName="Vetra"
    brandLogo={<span className="app-workspace-brand-mark grid size-8 shrink-0 place-items-center rounded-[var(--r-sm)] shadow-sm"><img className="size-6 object-contain" src="/assets/vetra.svg" alt="" /></span>}
    onHome={() => { setView('create'); newChat(); if (mobileOpen) closeSidebar() }} onNavigate={id => {
      if (id === 'create') { setView('create'); newChat() }
      else if (id === 'canvas') setView('library')
      if ((id === 'create' || id === 'canvas') && mobileOpen) closeSidebar()
    }} onOpenSearch={noop}
    footer={<div className={`app-workspace-sidebar-menu${compact ? ' is-collapsed' : ''}`}>
      <button type="button" className="app-workspace-sidebar-menu-trigger" aria-label="设置与帮助"><Settings className="size-4" /></button>
      {!compact && <div className="app-workspace-sidebar-menu-version">演示版</div>}
    </div>} />

  return <div className="app-user-workspace app-spatial-workspace app-product-workspace vetra-demo-root">
    <WorkspaceFrame sidebar={navigation} creation={view === 'create'} collapsed={compact} mobileViewport={mobile} mobileExpanded={mobileOpen} sidebarRef={sidebar} menuButtonRef={menuButton} onToggleSidebar={() => mobile ? setMobileOpen(value => !value) : setCollapsed(value => !value)} onCloseSidebar={closeSidebar}>
      {view === 'library' && <DemoLibrary projects={projects} onOpen={openProject} onCreate={createProject} />}
      {view === 'canvas' && activeProject && <DemoCanvas key={activeProject.id} project={activeProject} onChange={updateProject} onBack={() => setView('library')} onCreate={createProject} />}
      {view === 'create' && <section className={`creation-chat${isHome ? ' is-home' : ''}`} aria-label="创作">
        <CreationChatHeader title={title} onRename={isHome ? undefined : () => { setDraftTitle(title); setEditing(true) }}
          editor={editing ? <Input autoFocus aria-label="对话标题" value={draftTitle} maxLength={80} onChange={event => setDraftTitle(event.target.value)} onBlur={finishRename} onPressEnter={finishRename} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setEditing(false) } }} /> : undefined}
          onHistory={noop} onNew={newChat}
          settings={<Tooltip title="创作设置"><Button type="text" aria-label="创作设置" icon={<SlidersHorizontal size={17} />} /></Tooltip>} />
        <div className="creation-chat-scroll thin-scrollbar" ref={scroll}>
          <div className="creation-chat-thread">
            {isHome && <div className="creation-chat-welcome"><CreationWelcome items={creativeCopy.creationWelcomes} paused={!!prompt.trim()} /></div>}
            {messages.map(message => <article className="creation-chat-turn" key={message.id}>
              {message.role === 'user' ? <div className="creation-chat-user-group"><div className="creation-chat-user">{message.text}</div></div> : <div className="creation-chat-answer">
                <div className="creation-chat-answer-content demo-answer-text">{message.text}</div>
                <div className="creation-chat-reply-actions">
                  <Tooltip title="复制回复"><Button type="text" size="small" aria-label="复制回复" icon={copied === message.id ? <Check size={18} /> : <Copy size={18} />} onClick={() => void copy(message)} /></Tooltip>
                  <Tooltip title="生成图片"><Button type="text" size="small" aria-label="生成图片" icon={<Image size={18} />} /></Tooltip>
                  <Tooltip title="生成视频"><Button type="text" size="small" aria-label="生成视频" icon={<Video size={18} />} /></Tooltip>
                  <time className="creation-task-elapsed">{message.time}</time>
                </div>
              </div>}
            </article>)}
          </div>
        </div>
        <div className="creation-chat-input">
          <CreationModeTabs value="text" onChange={noop} readOnly />
          <AssistantComposerSurface layout="chat">
            <AssistantComposerInput height={inputHeight}>
              <div data-canvas-no-zoom className="relative w-full min-h-0 overflow-hidden canvas-assistant-input-editor h-full min-h-0">
                {!prompt.trim() && <div aria-hidden data-mention-placeholder className={`${ASSISTANT_EDITOR_CLASS_NAME} pointer-events-none absolute inset-0 z-0`} style={{ color: 'var(--muted-foreground)' }}><AssistantPromptHints hints={promptHints} /></div>}
                <textarea ref={input} className={ASSISTANT_EDITOR_CLASS_NAME} aria-label={`给${creativeCopy.assistantName}的消息`} placeholder="" value={prompt} onChange={event => setPrompt(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); send() } }} />
              </div>
            </AssistantComposerInput>
            <AssistantComposerFooter settings={<div className="creation-media-toolbar">
              <div className="canvas-assistant-composer-tools">
                <Button className="canvas-assistant-material-labeled" type="text" size="small" aria-label="添加素材" icon={<Paperclip size={16} />}>参考</Button>
                <Button className="canvas-assistant-material-labeled" type="text" size="small" aria-label="选择技能" icon={<LibraryBig size={16} />}>技能</Button>
              </div>
              <Cascader className="canvas-assistant-model" aria-label={`${creativeCopy.assistantName}模型`} size="small" variant="borderless" open={false} allowClear={false} value={['demo', 'text']} options={[{ value: 'demo', label: '本地演示', children: [{ value: 'text', label: '演示模型' }] }]} displayRender={labels => labels.at(-1)} />
            </div>} actions={<Button className="canvas-assistant-send" shape="circle" type="primary" aria-label="发送消息" disabled={!prompt.trim()} icon={<ArrowUp className="size-4" />} onClick={send} />} />
          </AssistantComposerSurface>
        </div>
        {isHome && <CreationInspirationSurface>
          <CreationInspirationToolbar mode="all" modes={[]} categories={['全部']} category="全部" search="" readOnly onMode={noop} onCategory={noop} onSearch={noop} onAdd={noop} />
          <CreationInspirationEmpty />
        </CreationInspirationSurface>}
      </section>}
    </WorkspaceFrame>
    <div className="demo-notice" role="status" aria-live="polite">{notice}</div>
  </div>
}
