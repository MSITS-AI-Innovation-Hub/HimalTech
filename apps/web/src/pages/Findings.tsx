import { Fragment, useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { CASE, type Claim, type Finding } from '../data/case.ts'
import { byPriority, claim, finding, person, span, statusOf, type Review, type Status } from '../api.ts'
import { BASE, Chips, Detent, FindingRow, Priority, SegmentText, SpeakerTag, StatusBadge, StrengthBadge, relationOf, sourceLink, stamp } from '../components.tsx'
import { CATEGORY, DECISIONS, ERROR_SOURCES, RELATION, ROLE, STATUS, type Relation } from '../lib/language.ts'
import { mmss } from '../lib/format.ts'
import { checked, restoreReview, saveReview, useReviews } from '../store.ts'
import { modelName } from '../ai.ts'

const FILTERS = [
  ['open', 'To review'],
  ['conflicts', 'Conflicts'],
  ['corroborations', 'Corroborations'],
  ['all', 'All'],
] as const
type Filter = (typeof FILTERS)[number][0]
type Toast = { text: string; undo?: () => void } | null

const isTyping = (e: KeyboardEvent) => e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)
const decisionLabel = (f: Finding, s: Status) => (f.type === 'CONFLICT' ? STATUS[s].conflict : STATUS[s].corroboration)

export function Findings() {
  const { fid } = useParams()
  const [sp] = useSearchParams()
  const show = (sp.get('show') ?? 'open') as Filter
  const search = show === 'open' ? '' : `?show=${show}`
  const reviews = useReviews()
  const navigate = useNavigate()
  const [help, setHelp] = useState(false)
  const [toast, setToast] = useState<Toast>(null)
  const [allDone, setAllDone] = useState(false)
  const helpOpener = useRef<HTMLElement | null>(null)

  const matches = (f: Finding) =>
    show === 'open' ? statusOf(f, reviews) === 'OPEN'
      : show === 'conflicts' ? f.type === 'CONFLICT'
      : show === 'corroborations' ? f.type === 'CORROBORATION'
      : true
  // keep the lead you're on in the list even after deciding, so it doesn't jump away under you
  const list = byPriority.filter((f) => matches(f) || f.id === fid)
  const index = list.findIndex((f) => f.id === fid)
  const openCount = byPriority.filter((f) => statusOf(f, reviews) === 'OPEN').length

  const openHelp = () => {
    helpOpener.current = document.activeElement as HTMLElement
    setHelp(true)
  }
  const closeHelp = () => {
    setHelp(false)
    helpOpener.current?.focus()
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === '?') return help ? closeHelp() : openHelp()
      if (e.key === 'Escape' && help) return closeHelp()
      if (help) return // the dialog is modal: nothing changes behind it
      const step = e.key === 'j' ? 1 : e.key === 'k' ? -1 : 0
      const next = list[index + step]
      if (step && next) navigate(`${BASE}/findings/${next.id}${search}`)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 7000)
    return () => clearTimeout(t)
  }, [toast])

  if (!fid && list[0]) return <Navigate to={`${BASE}/findings/${list[0].id}${search}`} replace />

  const onDecided = (f: Finding, s: Status, prev: Review | undefined) => {
    const undo = () => {
      restoreReview(f.id, prev)
      setToast({ text: 'Decision undone.' })
      setAllDone(false)
      navigate(`${BASE}/findings/${f.id}${search}`)
    }
    // next open lead after this one in priority order, wrapping around
    const open = byPriority.filter((x) => x.id !== f.id && statusOf(x, reviews) === 'OPEN')
    const next = open.find((x) => x.priority < f.priority) ?? open[0]
    if (next) {
      setToast({ text: `Saved “${decisionLabel(f, s)}”. Showing the next lead.`, undo })
      navigate(`${BASE}/findings/${next.id}${search}`)
    } else {
      setToast({ text: `Saved “${decisionLabel(f, s)}”.`, undo })
      setAllDone(true)
    }
  }

  return (
    <div className="split">
      <aside className="list-pane" aria-label="Leads">
        <nav className="filters" aria-label="Filter leads">
          {FILTERS.map(([key, label]) => (
            <Link key={key} aria-current={show === key ? 'true' : undefined} className={show === key ? 'on' : ''}
              to={`${BASE}/findings${fid ? `/${fid}` : ''}${key === 'open' ? '' : `?show=${key}`}`}>
              {label}
              {key === 'open' && <span className="count">{openCount}</span>}
            </Link>
          ))}
        </nav>
        <div className="finding-list">
          {byPriority.length === 0
            ? <p className="empty">No leads yet. They appear once at least two statements are checked and compared. <Link to={`${BASE}/statements`}>Go to statements →</Link></p>
            : list.length === 0 && <p className="empty">Nothing left to review. <Link to={`${BASE}/report`}>Open the report →</Link></p>}
          {list.map((f) => <FindingRow key={f.id} f={f} reviews={reviews} active={f.id === fid} search={search} />)}
        </div>
        <button type="button" className="link kb-hint" onClick={openHelp}>
          Keyboard shortcuts <kbd>?</kbd>
        </button>
      </aside>

      <section className="detail-pane">
        {allDone && openCount === 0 && (
          <div className="done card" role="status">
            <h2>All {byPriority.length} leads reviewed</h2>
            <p>Your decisions and notes are in the report, ready to print or save as PDF.</p>
            <div className="row">
              <Link className="btn primary" to={`${BASE}/report`}>Open the report →</Link>
              <Link className="btn" to={BASE}>Back to overview</Link>
            </div>
          </div>
        )}
        {fid ? <FindingDetail key={fid} f={finding(fid)} onDecided={onDecided} /> : byPriority.length > 0 && <p className="empty">No leads match this filter.</p>}
      </section>

      <div className="toast" aria-live="polite">
        {toast && (
          <div className="toast-body">
            <span>{toast.text}</span>
            {toast.undo && <button type="button" className="toast-undo" onClick={toast.undo}>Undo</button>}
            <button type="button" className="toast-close" aria-label="Close message" onClick={() => setToast(null)}>✕</button>
          </div>
        )}
      </div>
      {help && <Help onClose={closeHelp} />}
    </div>
  )
}

function FindingDetail({ f, onDecided }: { f: Finding; onDecided: (f: Finding, s: Status, prev: Review | undefined) => void }) {
  const reviews = useReviews()
  const review = reviews[f.id]
  const status = statusOf(f, reviews)
  // Soft gate against automation bias (§12.3): both quotes must be opened (or played) before deciding.
  // Remembered for the session, so going to the statement and back doesn't reset it. Skipped when re-deciding.
  const wasChecked = (role: 'A' | 'B') => !!review || checked.has(`${f.id}:${role}`)
  const [seen, setSeen] = useState({ A: wasChecked('A'), B: wasChecked('B') })
  const [ctx, setCtx] = useState({ A: false, B: false })
  const [note, setNote] = useState(review?.note ?? '')
  const [dismissing, setDismissing] = useState(false)
  const [hint, setHint] = useState('')
  const reasonsRef = useRef<HTMLDivElement>(null)
  const ready = seen.A && seen.B

  const markSeen = (role: 'A' | 'B') => {
    checked.add(`${f.id}:${role}`)
    setSeen((s) => ({ ...s, [role]: true }))
    setHint('')
  }
  const toggle = (role: 'A' | 'B') => {
    setCtx((c) => ({ ...c, [role]: !c[role] }))
    markSeen(role)
  }
  const save = (s: Status, errorSource?: string) => {
    const prev = saveReview(f.id, { status: s, note: note.trim(), errorSource, at: new Date().toISOString() })
    onDecided(f, s, prev)
  }
  const decide = (s: Status) => {
    if (!ready) return setHint('Open both quotes first: press o and p, or use “Show in context”.')
    if (s !== 'DISMISSED') return save(s)
    setDismissing(true)
    setTimeout(() => reasonsRef.current?.querySelector('button')?.focus())
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('[role="dialog"]')) return
      if (e.key === 'Escape' && dismissing) return setDismissing(false)
      if (e.key === 'o') toggle('A')
      if (e.key === 'p') toggle('B')
      const n = Number(e.key)
      if (n >= 1 && n <= 4) decide(DECISIONS[n - 1])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const titleRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => titleRef.current?.focus({ preventScroll: true }), [])

  const isConflict = f.type === 'CONFLICT'
  const rel: Relation = relationOf(f, status)
  return (
    <article className="detail" aria-labelledby="finding-title">
      <header className="detail-head">
        <div>
          <h1 id="finding-title" ref={titleRef} tabIndex={-1}>{CATEGORY[f.category]}</h1>
          <p className="summary">{f.summary}</p>
          <div className="head-badges">
            <StrengthBadge f={f} />
            <Priority value={f.priority} />
          </div>
        </div>
        <StatusBadge status={status} type={f.type} />
      </header>

      <div className={`accounts rel-${rel}`}>
        <Account role="A" f={f} claimId={f.a} open={ctx.A} seen={seen.A} onToggle={() => toggle('A')} onPlay={() => markSeen('A')} />
        <div className="rail">
          <Detent rel={rel} />
          <span className="rail-word">{rel === 'stale' ? decisionLabel(f, status) : RELATION[rel].word}</span>
        </div>
        <Account role="B" f={f} claimId={f.b} open={ctx.B} seen={seen.B} onToggle={() => toggle('B')} onPlay={() => markSeen('B')} />
      </div>

      <section className="decide" aria-labelledby="decide-title">
        <div className="decide-head">
          <h2 id="decide-title">{isConflict ? 'Is this a real difference?' : 'Do these accounts really agree?'}</h2>
          {review ? (
            <p className="recorded">
              Recorded <StatusBadge status={review.status} type={f.type} />
              <span className="muted small">{new Date(review.at).toLocaleString()}</span>
            </p>
          ) : !ready ? (
            <p className="gate">
              Open both quotes to decide:
              <span className={`chip status ${seen.A ? 'status-done' : ''}`}>Quote A<span className="sr-only">{seen.A ? ', opened' : ', not opened yet'}</span></span>
              <span className={`chip status ${seen.B ? 'status-done' : ''}`}>Quote B<span className="sr-only">{seen.B ? ', opened' : ', not opened yet'}</span></span>
            </p>
          ) : null}
        </div>
        <div className="decision-buttons">
          {DECISIONS.map((s, i) => (
            <button key={s} type="button" disabled={!ready} aria-keyshortcuts={String(i + 1)}
              aria-pressed={s === 'DISMISSED' ? dismissing || status === s : status === s}
              className={`btn decision d-${s}`} onClick={() => decide(s)}>
              <kbd>{i + 1}</kbd> {s === 'DISMISSED' ? 'Dismiss…' : decisionLabel(f, s)}
            </button>
          ))}
        </div>
        {dismissing && (
          <div className="reasons" ref={reasonsRef} role="group" aria-label="Why dismiss it? Choosing a reason saves the decision.">
            <p className="small"><strong>Why dismiss it?</strong> Choosing a reason saves. <kbd>Esc</kbd> cancels.</p>
            {ERROR_SOURCES.map(([v, l]) => (
              <button key={v} type="button" className="btn reason" aria-pressed={review?.errorSource === v} onClick={() => save('DISMISSED', v)}>{l}</button>
            ))}
          </div>
        )}
        <label className="note">
          <span>Note <span className="muted">(optional, saved with your decision)</span></span>
          <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder={isConflict ? 'e.g. Ask the witness to confirm the date' : 'e.g. Consistent with the till receipt'} />
        </label>
        {hint && <p className="hint" role="alert">{hint}</p>}
      </section>

      <details className="disclosure">
        <summary>Why was this flagged?</summary>
        <ul>{f.why.map((w) => <li key={w}>{w}</li>)}</ul>
        {f.sensitivity && <p className="warn-note">{f.sensitivity}</p>}
      </details>
      {f.ai && (
        <details className="disclosure">
          <summary>AI second opinion <span className="muted">(verify against the quotes)</span></summary>
          <dl className="kv">
            <dt>Reading</dt><dd>{f.ai.relation} · {f.ai.confidence} confidence</dd>
            <dt>Reasoning</dt><dd>{f.ai.rationale}</dd>
            <dt>How both could be true</dt><dd>{f.ai.reconciliation}</dd>
          </dl>
        </details>
      )}
      <details className="disclosure">
        <summary>Versions and method</summary>
        <dl className="kv">
          <dt>Method</dt><dd>{f.method === 'RULE' ? 'Fixed rule' : f.method === 'LLM' ? 'AI check only' : 'Fixed rule + AI second opinion'}{f.method !== 'LLM' && ` · ruleset ${CASE.ruleset}`}</dd>
          {f.method !== 'RULE' && <><dt>AI model</dt><dd>{f.ai?.model ? modelName(f.ai.model) : CASE.verifyModel}</dd></>}
          {[f.a, f.b].map((id) => {
            const { st } = span(claim(id))
            return <Fragment key={id}><dt>{st.label}</dt><dd>transcript v{st.transcriptVersion} · SHA-256 {st.sha256}…</dd></Fragment>
          })}
        </dl>
      </details>
    </article>
  )
}

function Account({ role, f, claimId, open, seen, onToggle, onPlay }: {
  role: 'A' | 'B'; f: Finding; claimId: string; open: boolean; seen: boolean; onToggle: () => void; onPlay: () => void
}) {
  const c = claim(claimId)
  const { st, seg, index, start, end } = span(c)
  const p = person(st.personId)
  const context = st.segments.slice(Math.max(0, index - 2), index + 2)
  const key = role === 'A' ? 'o' : 'p'
  return (
    <section className="account" aria-label={`Quote ${role}: ${st.label}, ${p.name}`}>
      <p className="who">
        <span className="role" aria-hidden="true">{role}</span> {p.name}
        {seen && <span className="chip status status-done seen">Checked</span>}
      </p>
      <p className="source">{ROLE[st.role]} · {st.label} · {stamp(st, seg)}</p>
      <blockquote>“{marked(f, c)}”</blockquote>
      <Chips c={c} />
      <div className="account-actions">
        <button type="button" className="btn quiet" aria-expanded={open} onClick={onToggle}>
          {open ? 'Hide context' : 'Show in context'} <kbd>{key}</kbd>
        </button>
        <Link className="btn quiet" to={sourceLink(c, !st.untimed, f.id)} onClick={onPlay}>
          {st.untimed ? 'Open in the statement' : `Play from ${mmss(Math.max(0, seg.t - 3))}`}
        </Link>
      </div>
      {open && (
        <ol className="context" aria-label="Transcript around the quote">
          {context.map((s) => (
            <li key={s.id} className={s.id === seg.id ? 'cited' : ''}>
              <span className="ts">{stamp(st, s)}</span> <SpeakerTag speaker={s.speaker} />
              <span>{s.id === seg.id ? <SegmentText seg={s} marks={[{ start, end }]} /> : s.text}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

// Mark the words the lead compares (the time or place phrase), when they appear in the quote as said.
function marked(f: Finding, c: Claim) {
  const phrase = f.category.startsWith('TEMPORAL') ? c.time?.phrase : f.category === 'LOCATION' ? c.place : undefined
  const i = phrase ? c.quote.indexOf(phrase) : -1
  if (!phrase || i < 0) return c.quote
  return <>{c.quote.slice(0, i)}<mark>{phrase}</mark>{c.quote.slice(i + phrase.length)}</>
}

function Help({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => ref.current?.focus(), [])
  const rows = [
    ['j / k', 'Next / previous lead'],
    ['o / p', 'Show quote A / B in context'],
    ['1', 'Confirmed discrepancy'],
    ['2', 'Needs follow-up'],
    ['3', 'Benign / reconcilable'],
    ['4', 'Dismiss (then pick a reason)'],
    ['Esc', 'Cancel dismiss / close this list'],
    ['?', 'Show or hide this list'],
  ]
  return (
    <div className="overlay" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="help-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="help-title">Keyboard shortcuts</h2>
        <table>
          <tbody>{rows.map(([k, v]) => <tr key={k}><th><kbd>{k}</kbd></th><td>{v}</td></tr>)}</tbody>
        </table>
        <button ref={ref} type="button" className="btn" onClick={onClose}>Close <kbd>Esc</kbd></button>
      </div>
    </div>
  )
}
