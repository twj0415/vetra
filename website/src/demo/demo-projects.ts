import { CanvasNodeType, type CanvasNodeData, type ViewportTransform } from '@/types/canvas'

export type DemoProject = {
  id: string
  title: string
  updatedAt: string
  nodes: CanvasNodeData[]
  links?: [sourceId: string, targetId: string][]
  viewport?: ViewportTransform
}

export function createDemoProjects(): DemoProject[] {
  return [
    {
      id: 'wheat-field',
      title: '麦田风景海报',
      updatedAt: '2026-11-17T10:00:00Z',
      nodes: [
        {
          id: 'wheat-reference', type: CanvasNodeType.Image, title: '参考图 · 麦田与柏树',
          position: { x: 0, y: 0 }, width: 480, height: 385,
          metadata: { content: '/demo-assets/wheat-field-with-cypresses.jpg' },
        },
        {
          id: 'wheat-brief', type: CanvasNodeType.Text, title: '创作简报',
          position: { x: 580, y: 0 }, width: 300, height: 178,
          metadata: { content: '做一张风景展览海报。保留原画的麦黄色、柏树的深绿和层叠的云。上方留出标题空间。' },
        },
        {
          id: 'wheat-copy', type: CanvasNodeType.Text, title: '海报文案',
          position: { x: 580, y: 230 }, width: 300, height: 155,
          metadata: { content: '风过麦田\n黄与绿之间的一次远行' },
        },
      ],
      links: [['wheat-reference', 'wheat-brief'], ['wheat-reference', 'wheat-copy']],
    },
    {
      id: 'notes',
      title: '未完成的想法',
      updatedAt: '2026-11-16T10:00:00Z',
      nodes: [
        { id: 'notes-1', type: CanvasNodeType.Text, title: '随手记', position: { x: 0, y: 0 }, width: 360, height: 260, metadata: { content: '做一本小册子，收集每天看到的颜色。\n为一首喜欢的歌拍一段视频。\n写一个从雨天开始的故事。' } },
      ],
    },
  ]
}

export function newDemoProject(): DemoProject {
  return { id: crypto.randomUUID(), title: '未命名项目', updatedAt: new Date().toISOString(), nodes: [] }
}
