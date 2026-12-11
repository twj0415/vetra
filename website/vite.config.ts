import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

const siteDir = fileURLToPath(new URL('.', import.meta.url))
const webDir = resolve(siteDir, '../web')
const sharedFiles = new Set([
  'components/layout/workspace-frame.tsx',
  'components/layout/workspace-sidebar-surface.tsx',
  'components/ui/base/kbd/kbd.tsx',
  'components/creation/creation-chat-header.tsx',
  'components/creation/creation-mode-tabs.tsx',
  'components/assistant/assistant-composer-surface.tsx',
  'components/assistant/assistant-prompt-hints.tsx',
  'constants/navigation.ts', 'constants/routes.ts', 'constants/creative-copy.ts',
  'lib/utils.ts', 'lib/app-theme.ts', 'lib/skin-themes.ts', 'lib/aceternity-motion.ts',
  'pages/create/creation-welcome.tsx', 'components/creation/creation-inspiration-surface.tsx',
  'components/layout/collection-page.tsx', 'components/layout/collection-toolbar.tsx', 'components/layout/workspace-page.tsx',
  'components/canvas/workspace-entry-card.tsx', 'components/canvas/infinite-canvas-surface.tsx',
  'components/canvas/canvas-top-bar-surface.tsx', 'components/canvas/canvas-zoom-controls-surface.tsx',
  'components/canvas/canvas-node-header.tsx', 'components/canvas/canvas-text-presentation.ts',
  'components/canvas/canvas-shortcuts-popover.tsx', 'components/ui/aceternity/floating-dock.tsx',
  'lib/canvas-theme.ts', 'lib/canvas/canvas-appearance-values.ts', 'lib/canvas/canvas-selection.ts',
  'lib/canvas/canvas-spatial-index.ts', 'lib/canvas/canvas-live-viewport.ts', 'lib/canvas/canvas-wheel.ts',
  'lib/canvas/canvas-wheel-intent.ts', 'lib/canvas/canvas-aceternity-style.ts', 'lib/canvas/canvas-shortcuts.ts',
  'lib/canvas/canvas-overlay-layout.ts',
  'types/canvas.ts',
])

interface SiteMeta {
  title: string
  description: string
  language: string
  themeColor: string
  favicon: string
}

const { site } = JSON.parse(
  readFileSync(new URL('./src/content/portfolio.json', import.meta.url), 'utf8'),
) as { site: SiteMeta }

export default defineConfig({
  root: siteDir,
  publicDir: resolve(siteDir, 'public'),
  resolve: {
    dedupe: ['react', 'react-dom', 'antd', 'lucide-react', 'motion'],
    alias: [
      { find: '@', replacement: resolve(webDir, 'src') },
    ],
  },
  plugins: [
    react(),
    {
      name: 'website-presentation-boundary',
      enforce: 'pre',
      load(id) {
        const normalized = id.replaceAll('\\', '/').split('?')[0]
        const prefix = webDir.replaceAll('\\', '/') + '/src/'
        if (!normalized.startsWith(prefix)) return
        const file = normalized.slice(prefix.length)
        if (!file.endsWith('.css') && !sharedFiles.has(file)) {
          this.error(`官网仅允许复用明确的展示组件，禁止引入产品业务模块：${file}`)
        }
      },
    },
    {
      name: 'vetra-site-metadata',
      transformIndexHtml: {
        order: 'pre',
        handler(html) {
          return html
            .replaceAll('%SITE_LANGUAGE%', site.language)
            .replaceAll('%SITE_THEME_COLOR%', site.themeColor)
            .replaceAll('%SITE_DESCRIPTION%', site.description)
            .replaceAll('%SITE_FAVICON%', site.favicon)
            .replaceAll('%SITE_TITLE%', site.title)
        },
      },
      generateBundle() {
        for (const fileName of ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md']) {
          this.emitFile({ type: 'asset', fileName, source: readFileSync(resolve(siteDir, '..', fileName)) })
        }
      },
    },
  ],
  server: {
    host: '127.0.0.1', port: 3100, strictPort: true,
    fs: { allow: [siteDir, webDir] },
  },
  preview: { host: '127.0.0.1', port: 3100, strictPort: true },
  build: {
    license: { fileName: 'BUNDLED-JS-LICENSES.md' },
    outDir: resolve(siteDir, 'dist'),
    emptyOutDir: true,
    assetsDir: 'static',
    rolldownOptions: {
      input: {
        main: resolve(siteDir, 'index.html'),
        demo: resolve(siteDir, 'demo/index.html'),
      },
    },
  },
})
