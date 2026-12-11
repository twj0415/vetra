import React from 'react'
import { createRoot } from 'react-dom/client'
import { ConfigProvider } from 'antd'
import { getWorkspaceAntThemeConfig } from '@/lib/app-theme'
import '@fontsource-variable/inter'
import './demo.css'
import DemoWorkspace from './DemoWorkspace'

document.documentElement.lang = 'zh-CN'
document.title = 'Vetra 创作工作台演示'
document.body.classList.add('vetra-website-demo', 'app-user-overlays', 'app-spatial-overlays', 'app-product-overlays')

createRoot(document.getElementById('demo-root')!).render(
  <React.StrictMode>
    <ConfigProvider theme={getWorkspaceAntThemeConfig()}><DemoWorkspace /></ConfigProvider>
  </React.StrictMode>,
)
