import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './react-site'
import '@fontsource-variable/inter'
import './react-site.css'

document.documentElement.lang = 'zh-CN'
document.title = 'Vetra · 创作演示'

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
