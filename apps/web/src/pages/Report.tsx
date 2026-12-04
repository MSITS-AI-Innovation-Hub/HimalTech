import { useEffect, useMemo, useState } from 'react'
import { CASE, STATEMENTS } from '../data/case.ts'
import { byPriority, claim, span, statusOf, whoName } from '../api.ts'
import { Link } from 'react-router'
import { BASE, ClaimSource, Mark, StatusBadge, StrengthBadge } from '../components.tsx'
import { ADVISORY, CATEGORY, ERROR_SOURCES } from '../lib/language.ts'
import { useReviews } from '../store.ts'
import { sha256Hex } from '../lib/sha256.ts'

export function Report() {
  const reviews = useReviews()
  const [hash, setHash] = useState('')
  const generated = useMemo(() => new Date().toISOString(), [reviews])
  const reviewed = byPriority.filter((f) => statusOf(f, reviews) !== 'OPEN').length

  // Hash-stamp what the report shows (§10.6). shortcut: computed in the browser; the server-side report builder signs it for real.
  useEffect(() => {
    const body = JSON.stringify({ case: CASE.id, generated, findings: byPriority.map((f) => ({ id: f.id, review: reviews[f.id] ?? null })), statements: STATEMENTS.map((s) => s.sha256) })
    void sha256Hex(new TextEncoder().encode(body)).then(setHash) // works on plain http too (lib/sha256.ts)
  }, [reviews, generated])

  return (
    <div className="page report">
      <div className="print-bar no-print">
        <Link to={BASE}>← Back to the case</Link>
        <button type="button" className="btn primary" onClick={() => print()}>Print or save as PDF</button>
      </div>
      <article className="sheet" aria-labelledby="report-title">
        <span className="brand"><Mark /><strong>TruStory</strong></span>
        <div className="page-head">
          <h1 id="report-title">Statement comparison report</h1>
          <p className="meta">{CASE.title} · {CASE.id} · Incident {CASE.incident}</p>
        </div>
        <p className="advisory-box">{ADVISORY} Each lead is marked with the reviewer's decision.</p>
        <dl className="kv">
          <dt>Generated</dt><dd>{new Date(generated).toLocaleString()}</dd>
          <dt>Leads</dt><dd>{byPriority.length} total, {reviewed} reviewed, {byPriority.length - reviewed} not yet reviewed</dd>
          <dt>Statements</dt><dd>{STATEMENTS.map((s) => `${s.label} (v${s.transcriptVersion}, ${s.sha256}…)`).join(' · ')}</dd>
          <dt>Report SHA-256</dt><dd className="mono">{hash || 'computing…'}</dd>
        </dl>

        {byPriority.map((f, i) => {
          const r = reviews[f.id]
          return (
            <section key={f.id} className="report-item">
              <h2>
                {i + 1}. {CATEGORY[f.category]} <span className="muted">· {whoName(f.subjectId)}</span>
              </h2>
              <p className="badges">
                <StatusBadge status={statusOf(f, reviews)} type={f.type} /> <StrengthBadge f={f} /> <span className="meta">Review priority {f.priority}</span>
              </p>
              <p>{f.summary}</p>
              {[f.a, f.b].map((id) => {
                const c = claim(id)
                span(c) // throws if the quote can't be located: no unsourced evidence in a report
                return (
                  <blockquote key={id}>
                    “{c.quote}”<footer><ClaimSource c={c} /></footer>
                  </blockquote>
                )
              })}
              {r ? (
                <p className="meta">
                  Decision recorded {new Date(r.at).toLocaleString()}
                  {r.errorSource && <> · reason: {ERROR_SOURCES.find(([v]) => v === r.errorSource)?.[1]}</>}
                  {r.note && <> · note: “{r.note}”</>}
                </p>
              ) : (
                <p className="meta">Not yet reviewed.</p>
              )}
            </section>
          )
        })}
      </article>
    </div>
  )
}
