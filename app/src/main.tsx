import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './ui/App.tsx'
import './ui/styles.css'
import './ui/welcome.css'
import './ui/references.css'
import './ui/checks.css'
import './ui/queue.css'
import './ui/evidence.css'
import './ui/corrections.css'

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
