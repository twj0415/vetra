import { useState } from 'react'
import { Button, Dropdown } from 'antd'
import { FolderPlus, MoreHorizontal, Plus, Trash2, Upload } from 'lucide-react'
import { CollectionPage, CollectionCount, CollectionSearch } from '@/components/layout/collection-page'
import { CollectionToolbar } from '@/components/layout/collection-toolbar'
import { CollectionGrid } from '@/components/layout/workspace-page'
import { WorkspaceEntryCard } from '@/components/canvas/workspace-entry-card'
import type { DemoProject } from './demo-projects'

export function DemoLibrary({ projects, onOpen, onCreate }: { projects: DemoProject[]; onOpen: (id: string) => void; onCreate: () => void }) {
  const [keyword, setKeyword] = useState('')
  const filtered = projects.filter(project => project.title.toLocaleLowerCase().includes(keyword.trim().toLocaleLowerCase()))
  return <CollectionPage className="studio-collection-page" title="全部项目" meta={<CollectionCount value={projects.length} unit="个项目" />}
    actions={<><Button icon={<Upload size={16} />}>导入画布</Button><Button icon={<Trash2 size={16} />}>回收站</Button><Button icon={<FolderPlus size={16} />}>新建文件夹</Button></>}
    toolbar={<CollectionToolbar label="项目筛选"><CollectionSearch value={keyword} onChange={setKeyword} placeholder="搜索项目" /></CollectionToolbar>}>
    <div className="collection-content">
      <CollectionGrid className="canvas-collection-grid">
        <button type="button" className="app-canvas-create-card" onClick={onCreate}>
          <span className="app-canvas-create-preview"><Plus className="app-canvas-create-icon" /></span>
          <span className="app-canvas-create-title">开始创作</span>
          <span className="app-canvas-create-meta">打开一张空白画布</span>
        </button>
        {filtered.map(project => <WorkspaceEntryCard key={project.id} className="canvas-collection-card" ariaLabel={`打开项目：${project.title}`} title={project.title} updatedAt={project.updatedAt} onOpen={() => onOpen(project.id)}
          cover={<div className="canvas-collection-cover demo-project-cover">
            {project.nodes.find(node => node.type === 'image')?.metadata?.content
              ? <img src={project.nodes.find(node => node.type === 'image')!.metadata!.content} alt="" />
              : <div className="demo-project-note">{project.nodes[0]?.metadata?.content || '自由画布'}</div>}
          </div>}
          actions={<div className="canvas-collection-actions"><Dropdown trigger={['click']} placement="bottomRight" menu={{ items: [{ key: 'open', label: '打开画布' }], onClick: () => onOpen(project.id) }}>
            <button type="button" className="product-icon-button canvas-collection-more" aria-label={`${project.title} 画布操作`}><MoreHorizontal size={18} /></button>
          </Dropdown></div>} />)}
      </CollectionGrid>
      {keyword && !filtered.length && <div className="demo-search-empty" role="status">没有找到相关项目</div>}
    </div>
  </CollectionPage>
}
