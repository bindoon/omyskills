import { HashRouter, Routes, Route, NavLink } from 'react-router-dom'
import RecordingPage from './pages/RecordingPage'
import TimelinePage from './pages/TimelinePage'
import HistoryPage from './pages/HistoryPage'
import './App.css'

function NavIconRecord(): JSX.Element {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="2" />
      <circle cx="12" cy="12" r="3" fill="currentColor" />
    </svg>
  )
}

function NavIconHistory(): JSX.Element {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M4 6h16M4 12h16M4 18h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

export default function App(): JSX.Element {
  return (
    <HashRouter>
      <div className="app-layout">
        <nav className="sidebar">
          <div className="sidebar-brand">
            <div className="sidebar-mark">O</div>
            <div className="sidebar-brand-text">
              <span className="sidebar-name">OMySkills</span>
              <span className="sidebar-tagline">工作流 Skill 工坊</span>
            </div>
          </div>

          <div className="sidebar-nav">
            <NavLink to="/" end className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
              <NavIconRecord />
              <span>录制</span>
            </NavLink>
            <NavLink to="/history" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
              <NavIconHistory />
              <span>历史</span>
            </NavLink>
          </div>

          <div className="sidebar-footer">
            <span className="sidebar-version">v0.1 · 桌面端</span>
          </div>
        </nav>

        <main className="main-content">
          <div className="main-content-inner">
            <Routes>
              <Route path="/" element={<RecordingPage />} />
              <Route path="/history" element={<HistoryPage />} />
              <Route path="/timeline/:sessionId" element={<TimelinePage />} />
            </Routes>
          </div>
        </main>
      </div>
    </HashRouter>
  )
}
