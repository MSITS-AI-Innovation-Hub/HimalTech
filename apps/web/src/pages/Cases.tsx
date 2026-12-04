import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { DEMO_DOC } from '../data/case.ts'
import { incidentLabel } from '../api.ts'
import { createCase } from '../store.ts'
import { Shell } from './Layout.tsx'
import { Mark } from '../components.tsx'
import { ConnectAws } from './ConnectAws.tsx'

interface Summary { id: string; title: string; incident: { date: string; start: string; end: string }; updated: string; statements: number; pending: number; leads: number }

const today = () => new Date().toISOString().slice(0, 10)

export function Cases() {
  const navigate = useNavigate()
  const [cases, setCases] = useState<Summary[] | null>(null)
  const [offline, setOffline] = useState(false)
  const [form, setForm] = useState({ title: '', date: today(), start: '00:00', end: '23:59', people: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    document.title = 'Cases · TruStory'
    fetch('/api/v1/cases')
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setCases)
      .catch(() => setOffline(true))
  }, [])

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value })
  const creating = useRef(false)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.title.trim()) return setError('Give the case a name.')
    // A window may run past midnight (22:00–02:00); it just can't start and end at the same minute.
    if (form.end === form.start) return setError('The incident window has to start and end at different times.')
    if (creating.current) return // a double click must not create the case twice
    creating.current = true
    setBusy(true)
    try {
      const doc = await createCase({ ...form, people: form.people.split(',') })
      navigate(`/cases/${doc.id}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
      creating.current = false
    }
  }

  const toForm = () => document.getElementById('case-name')?.focus()
  const n = cases?.length ?? 0

  return (
    <Shell>
      <main id="main" className="cases page">
        <h1 className="sr-only">Cases</h1>
        <div className="start">
          <a className="start-panel" href="#new-case" onClick={toForm}>
            <span className="glyph" aria-hidden="true">+</span>
            <span><span className="panel-title">Start a new case</span>Add witness statements, then see where they agree or differ.</span>
          </a>
          <div className="start-panel start-brand">
            <span className="brand brand-large"><Mark /><strong>TruStory</strong></span>
            <span>Shows where statements agree or differ, with the exact words. A person always decides what it means.</span>
          </div>
          {n > 0 ? (
            <a className="start-panel" href="#your-cases">
              <span className="glyph" aria-hidden="true">→</span>
              <span><span className="panel-title">Your cases</span>{n} {n === 1 ? 'case' : 'cases'}, plus the demo case.</span>
            </a>
          ) : (
            <Link className="start-panel" to={`/cases/${DEMO_DOC.id}`}>
              <span className="glyph" aria-hidden="true">→</span>
              <span><span className="panel-title">Open the demo</span>A synthetic case that works offline. Decisions stay in this browser.</span>
            </Link>
          )}
        </div>

        <section className="page" id="your-cases" aria-labelledby="cases-title">
          <h2 id="cases-title">Your cases</h2>
          <ul className="case-list">
            {(cases ?? []).map((c) => (
              <li key={c.id}>
                <Link to={`/cases/${c.id}`} className="case-card">
                  <span className="statement-title">{c.title}</span>
                  <span className="meta">{c.id} · {incidentLabel(c.incident)}</span>
                  <span className="statement-stats">
                    {c.pending > 0
                      ? <span className="chip status">{c.pending} to check</span>
                      : c.leads > 0 && <span className="chip status status-progress">{c.leads} {c.leads === 1 ? 'lead' : 'leads'}</span>}
                    <span>{c.statements} {c.statements === 1 ? 'statement' : 'statements'}</span>
                    <span className="muted">updated {new Date(c.updated).toLocaleString()}</span>
                  </span>
                </Link>
              </li>
            ))}
            <li>
              <Link to={`/cases/${DEMO_DOC.id}`} className="case-card demo">
                <span className="statement-title">{DEMO_DOC.title}</span>
                <span className="meta">Demo · synthetic case</span>
                <span className="statement-stats">
                  <span>Works offline · decisions stay in this browser</span>
                </span>
              </Link>
            </li>
          </ul>
        </section>

        <section className="card new-case" id="new-case" aria-labelledby="new-title">
          <h2 id="new-title">Start a new case</h2>
          {offline ? (
            <p className="muted">
              The case service isn't running, so new cases can't be saved. Start the app with <code>npm run dev</code> in <code>apps/web</code> (it starts the service too), then reload.
              The demo case above works without it.
            </p>
          ) : (
            <form onSubmit={submit} noValidate>
              <label className="grow">
                Case name
                <input id="case-name" value={form.title} onChange={set('title')} placeholder="e.g. Hardy Street gathering" required aria-invalid={!!error && !form.title.trim()} />
              </label>
              <label>
                Incident date
                <input type="date" value={form.date} onChange={set('date')} required />
              </label>
              <span className="time-pair">
                <label>
                  From
                  <input type="time" value={form.start} onChange={set('start')} required />
                </label>
                <label>
                  To
                  <input type="time" value={form.end} onChange={set('end')} required />
                </label>
              </span>
              <label className="grow">
                People involved <span className="muted">(optional, separated by commas)</span>
                <input value={form.people} onChange={set('people')} placeholder="e.g. Dana Whitfield, Mike Torres" />
              </label>
              <p className="meta hint-line">
                Narrow the time window if you know it: it lets TruStory place vague times like “around eight” on the right side of noon. It can run past midnight.
              </p>
              {error && <p className="hint" role="alert">{error}</p>}
              <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Creating…' : 'Create case'}</button>
            </form>
          )}
        </section>

        {!offline && <ConnectAws />}
      </main>
    </Shell>
  )
}
