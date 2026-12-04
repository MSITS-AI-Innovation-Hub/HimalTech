import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useParams } from 'react-router'
import { Layout } from './pages/Layout.tsx'
import { Overview } from './pages/Overview.tsx'
import { Findings } from './pages/Findings.tsx'
import { Timeline } from './pages/Timeline.tsx'
import { CaseMap } from './pages/CaseMap.tsx'
import { Statements } from './pages/Statements.tsx'
import { StatementViewer } from './pages/StatementViewer.tsx'
import { Report } from './pages/Report.tsx'
import { TranscriptReview } from './pages/TranscriptReview.tsx'
import { Cases } from './pages/Cases.tsx'
import { AddStatement } from './pages/AddStatement.tsx'
import './styles.css'

// An unknown page inside a case goes to that case's overview, not to the list of all cases.
function CaseHome() {
  return <Navigate to={`/cases/${useParams().cid}`} replace />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/cases" element={<Cases />} />
        <Route path="/cases/:cid" element={<Layout />}>
          <Route index element={<Overview />} />
          <Route path="findings" element={<Findings />} />
          <Route path="findings/:fid" element={<Findings />} />
          <Route path="timeline" element={<Timeline />} />
          <Route path="map" element={<CaseMap />} />
          <Route path="statements" element={<Statements />} />
          <Route path="statements/new" element={<AddStatement />} />
          <Route path="statements/:sid" element={<StatementViewer />} />
          <Route path="statements/:sid/review" element={<TranscriptReview />} />
          <Route path="report" element={<Report />} />
          <Route path="*" element={<CaseHome />} />
        </Route>
        <Route path="*" element={<Navigate to="/cases" replace />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
)
