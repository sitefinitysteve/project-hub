import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { configure } from 'mobx'
import './style.css'
import App from './App'

configure({ enforceActions: 'never' })
createRoot(document.getElementById('app')!).render(createElement(App))
