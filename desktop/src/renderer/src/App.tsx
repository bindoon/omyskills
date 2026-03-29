import { HashRouter, Routes, Route, NavLink } from 'react-router-dom'
import RecordingPage from './pages/RecordingPage'
import TimelinePage from './pages/TimelinePage'
import HistoryPage from './pages/HistoryPage'
import './App.css'

export default function App(): JSX.Element {
  return (
    <HashRouter>
      <div className="app-layout">
        <nav className="sidebar">
          <div className="sidebar-logo">OMySkills</div>
          <NavLink to="/" end className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
            ● 录制
          </NavLink>
          <NavLink to="/history" className={({ isActive }) => isActive ? 'nav-item active' : 'nav-item'}>
            ≡ 历史
          </NavLink>
        </nav>
        <main className="main-content">
          <Routes>
            <Route path="/" element={<RecordingPage />} />
            <Route path="/history" element={<HistoryPage />} />
            <Route path="/timeline/:sessionId" element={<TimelinePage />} />
          </Routes>
        </main>
      </div>
    </HashRouter>
  )
}
