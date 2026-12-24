import React from 'react'
import { createRoot } from 'react-dom/client'
import { installWebBridge } from './lib/webBridge'
import './styles.css'
import { App } from './App'

installWebBridge()

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
