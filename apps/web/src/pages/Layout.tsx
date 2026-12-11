import { Component, useEffect, useLayoutEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, Outlet, useLocation, useParams } from 'react-router'
import { CASE, DEMO_DOC, PENDING_LIST } from '../data/case.ts'
import { BASE, Mark } from '../components.tsx'
import { ADVISORY } from '../lib/language.ts'
import { openDemo, openRemote, resetDemo, retrySave, useCase } from '../store.ts'

const TABS = [
  ['', 'Overview'],
  ['/findings', 'Leads'],
  ['/timeline', 'Timeline'],
  ['/map', 'Map'],
  ['/statements', 'Statements'],
  ['/report', 'Report'],
] as const

const SECTIONS: [RegExp, string][] = [
  [/\/findings/, 'Leads'], [/\/timeline/, 'Timeline'], [/\/map/, 'Map'], [/\/statements\/new$/, 'Add a statement'],
  [/\/review$/, 'Check transcript'], [/\/statements\/[^/]+$/, 'Statement'], [/\/statements$/, 'Statements'], [/\/report/, 'Report'],
]

export function Shell({ children, title, nav, status, foot }: { children: ReactNode; title?: ReactNode; nav?: ReactNode; status?: ReactNode; foot?: ReactNode }) {
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="shell">
        <div className="bar">
          <Link to="/cases" className="brand" aria-label="TruStory: all cases"><Mark /><strong>TruStory</strong></Link>
          {title && <span className="case-name">{title}</span>}
          {status}
        </div>
        {nav}
      </header>
      <p className="advisory" role="note">{ADVISORY}</p>
      {children}
      {foot && <footer className="foot">{foot}</footer>}
    </>
  )
}

export function Layout() {
  const { cid = '' } = useParams()
  const { pathname } = useLocation()
  const st = useCase()
  const [error, setError] = useState('')
  // BrowserRouter doesn't restore scroll; start each screen at the top. Layout effect so pages can scroll after it.
  useLayoutEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  // A title per page, so tabs and history can be told apart (WCAG 2.4.2).
  useEffect(() => {
    const section = SECTIONS.find(([r]) => r.test(pathname))?.[1] ?? 'Overview'
    document.title = st.caseId === cid ? `${section} · ${CASE.title} · TruStory` : 'TruStory'
  })
  useEffect(() => {
    if (st.caseId === cid) return
    setError('')
    if (cid === DEMO_DOC.id) openDemo()
    else openRemote(cid).catch((e: Error) => setError(e.message))
  }, [cid, st.caseId])

  if (error || st.caseId !== cid) {
    return (
      <Shell>
        <main id="main">
          {error ? (
            <div className="page" role="alert">
              <h1>This case couldn't be opened</h1>
              <p className="muted">{error}</p>
              <Link className="btn primary" to="/cases">All cases</Link>
            </div>
          ) : (
            <p className="muted" role="status">Opening case…</p>
          )}
        </main>
      </Shell>
    )
  }

  return (
    <Shell
      title={<>{CASE.title}{st.demo && <span className="muted"> · demo</span>}</>}
      status={<span className="save-state" role="status">{st.save === 'saving' ? 'Saving…' : ''}</span>}
      nav={
        <nav className="tabs" aria-label="Case sections">
          {TABS.map(([path, label]) => (
            <NavLink key={label} to={BASE + path} end={path === ''}>
              {label}
              {label === 'Statements' && PENDING_LIST.length > 0 && (
                <span className="nav-badge"><span aria-hidden="true">{PENDING_LIST.length}</span><span className="sr-only">, {PENDING_LIST.length} to check</span></span>
              )}
            </NavLink>
          ))}
        </nav>
      }
      foot={st.demo ? (
        <>Synthetic demo case · no real evidence ·{' '}
          <button type="button" className="link" onClick={() => confirm('Clear all decisions and the transcript approval in this browser?') && resetDemo()}>
            Reset demo
          </button></>
      ) : <>Case {CASE.id} · saved by the case service</>}>
      {(st.save === 'error' || st.save === 'conflict') && (
        <div className="save-alert" role="alert">
          {st.save === 'conflict'
            ? <>This case was changed somewhere else, so your last change wasn't saved. <button type="button" className="btn" onClick={() => location.reload()}>Reload the case</button></>
            : <>Your last change wasn't saved: {st.saveError} <button type="button" className="btn" onClick={() => retrySave()}>Try again</button></>}
        </div>
      )}
      <main id="main">
        <ErrorBoundary pathname={pathname}>
          <Outlet />
        </ErrorBoundary>
      </main>
    </Shell>
  )
}

// A bad or stale link (unknown lead or statement) shows a way out instead of a blank page.
class ErrorBoundary extends Component<{ children: ReactNode; pathname: string }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidUpdate(prev: { pathname: string }) {
    if (this.state.error && prev.pathname !== this.props.pathname) this.setState({ error: null })
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="page" role="alert">
        <h1>This page isn't available</h1>
        <p className="muted">The link may be out of date, or the lead or statement it points to no longer exists.</p>
        <Link className="btn primary" to={BASE}>Go to the case overview</Link>
      </div>
    )
  }
}
