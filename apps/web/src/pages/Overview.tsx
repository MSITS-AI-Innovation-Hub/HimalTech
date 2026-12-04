import { useState } from 'react'
import { Link } from 'react-router'
import { CASE, CLAIMS, FINDINGS, LATEST_RUN, PENDING_LIST, STATEMENTS } from '../data/case.ts'
import { bucketOf, byPriority, claim, finding, statement, statusOf, type Bucket } from '../api.ts'
import { BASE, ClaimSource, Detent, FindingRow, relationOf, sourceLink } from '../components.tsx'
import { BUCKET, CATEGORY, type Relation } from '../lib/language.ts'
import { useReviews } from '../store.ts'
import { ApproveAll } from './ApproveAll.tsx'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const ORDER: Bucket[] = ['CONFLICTED', 'UNRESOLVED', 'CORROBORATED', 'SINGLE_SOURCE']

export function Overview() {
  const reviews = useReviews()
  const [bucket, setBucket] = useState<Bucket | null>(null)
  const open = byPriority.filter((f) => statusOf(f, reviews) === 'OPEN')
  const done = FINDINGS.length - open.length
  const buckets = Object.fromEntries(ORDER.map((b) => [b, CLAIMS.filter((c) => bucketOf(c, reviews) === b)])) as Record<Bucket, typeof CLAIMS>
  const trigger = LATEST_RUN.trigger ? statement(LATEST_RUN.trigger) : null
  const openBy = (r: Relation) => open.filter((f) => relationOf(f, 'OPEN') === r).length
  const pending = PENDING_LIST[0]
  const openConflicts = open.filter((f) => f.type === 'CONFLICT').length

  // Exactly one next step: a waiting transcript changes the leads, so it comes before reviewing them.
  const next = pending ? {
    title: `Check the transcript of ${pending.statement.label}`,
    text: `Added ${pending.uploaded}. Confirm who is speaking${pending.tokens.length ? ` and ${plural(pending.tokens.length, 'uncertain word')}` : ''}, then it joins the analysis.` +
      (PENDING_LIST.length > 1 ? ` ${PENDING_LIST.length - 1} more ${PENDING_LIST.length === 2 ? 'is' : 'are'} waiting.` : ''),
    to: `${BASE}/statements/${pending.statement.id}/review`, action: 'Check transcript',
  } : STATEMENTS.length === 0 ? {
    title: 'Add the first statement',
    text: "Type, upload or record what each person said. Once you've checked a transcript, TruStory reads its claims and compares them with every other statement in the case.",
    to: `${BASE}/statements/new`, action: 'Add a statement',
  } : FINDINGS.length === 0 ? {
    title: 'Add another statement',
    text: STATEMENTS.length === 1 ? 'Leads come from comparing statements, so add at least one more.' : 'The statements so far agree or don’t overlap. Add more as they come in.',
    to: `${BASE}/statements/new`, action: 'Add a statement',
  } : open.length > 0 ? {
    title: `Review ${plural(open.length, 'lead')}`,
    text: `${plural(openConflicts, 'potential conflict')} and ${plural(open.length - openConflicts, 'corroboration')}, highest priority first. Each one puts the exact quotes side by side.`,
    to: `${BASE}/findings/${open[0].id}`, action: done === 0 ? 'Start reviewing' : 'Continue reviewing',
  } : {
    title: 'Print the report',
    text: 'Every lead has a decision. The report lists each one with its quotes and your notes.',
    to: `${BASE}/report`, action: 'Open the report',
  }

  return (
    <div className="page overview">
      <div className="page-head">
        <h1>{CASE.title}</h1>
        <p className="meta">{CASE.id} · {CASE.incident} · {plural(STATEMENTS.length, 'statement')}</p>
      </div>

      <section className="next-step" aria-labelledby="next-title">
        <div>
          <h2 id="next-title"><span className="next-label">Next step:</span> {next.title}</h2>
          <p>{next.text}</p>
        </div>
        <Link className="btn primary" to={next.to}>{next.action} <span aria-hidden="true">→</span></Link>
      </section>

      <ApproveAll min={2} />

      {FINDINGS.length > 0 && <section className="results" aria-labelledby="results-title">
        <div className="results-head">
          <h2 id="results-title">Leads to review</h2>
          <div className="progress" aria-label={`${done} of ${FINDINGS.length} leads reviewed`}>
            <div className="progress-bar"><span style={{ width: `${(done / FINDINGS.length) * 100}%` }} /></div>
            <span>{done} of {FINDINGS.length} reviewed</span>
          </div>
        </div>
        <ul className="counts">
          {([['conflict', 'potential conflict', 'potential conflicts'], ['unresolved', 'needs a closer look', 'need a closer look'], ['corroboration', 'corroboration', 'corroborations']] as const).map(([r, one, many]) => (
            <li key={r} className="count"><Detent rel={r} /><strong>{openBy(r)}</strong> {openBy(r) === 1 ? one : many}</li>
          ))}
        </ul>
        <div className="finding-list">
          {byPriority.slice(0, 5).map((f) => <FindingRow key={f.id} f={f} reviews={reviews} />)}
        </div>
        <Link to={`${BASE}/findings`}>All {FINDINGS.length} leads →</Link>
      </section>}

      {CLAIMS.length > 0 && <div className="grid2">
        <section className="card" aria-labelledby="claims-title">
          <h2 id="claims-title">{CLAIMS.length} claims extracted</h2>
          <div className="stack-bar" aria-hidden="true">
            {ORDER.map((b) => buckets[b].length > 0 && <span key={b} className={`seg b-${b}`} style={{ flex: buckets[b].length }} />)}
          </div>
          <ul className="legend">
            {ORDER.map((b) => (
              <li key={b}>
                <button type="button" className={`legend-btn ${bucket === b ? 'on' : ''}`} aria-expanded={bucket === b} onClick={() => setBucket(bucket === b ? null : b)}>
                  <span className={`dot b-${b}`} aria-hidden="true" />
                  <span>
                    <strong>{buckets[b].length}</strong> {BUCKET[b].label.toLowerCase()}
                    <span className="muted small hint-line">{BUCKET[b].hint}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {bucket && (
            <ul className="claim-list" aria-label={`${BUCKET[bucket].label} claims`}>
              {buckets[bucket].map((c) => (
                <li key={c.id}>
                  <Link to={sourceLink(c)}>“{c.quote}”</Link>
                  <ClaimSource c={c} />
                </li>
              ))}
            </ul>
          )}
        </section>

        {trigger && <section className="card" aria-labelledby="changed-title">
          <h2 id="changed-title">What changed</h2>
          <p className="muted">{trigger.label} was processed. Compared with the previous analysis:</p>
          <ul className="changes">
            <li>
              <strong>{LATEST_RUN.newClaims.length}</strong> new {LATEST_RUN.newClaims.length === 1 ? 'claim' : 'claims'} from {trigger.label}{' '}
              <Link to={`${BASE}/statements/${trigger.id}`}>view</Link>
            </li>
            <li>
              <strong>{LATEST_RUN.newlyCorroborated.length}</strong> existing {LATEST_RUN.newlyCorroborated.length === 1 ? 'claim' : 'claims'} now corroborated
              <ul>
                {LATEST_RUN.newlyCorroborated.map((id) => (
                  <li key={id}><Link to={sourceLink(claim(id))}>“{claim(id).quote}”</Link></li>
                ))}
              </ul>
            </li>
            <li>
              <strong>{LATEST_RUN.newConflicts.length}</strong> new potential {LATEST_RUN.newConflicts.length === 1 ? 'conflict' : 'conflicts'}, {LATEST_RUN.newTimelineConflicts.length} on the timeline
              <ul>
                {LATEST_RUN.newConflicts.map((id) => (
                  <li key={id}><Link to={`${BASE}/findings/${id}`}>{CATEGORY[finding(id).category]}</Link></li>
                ))}
              </ul>
            </li>
            {LATEST_RUN.withheld > 0 && (
              <li><strong>{LATEST_RUN.withheld}</strong> claim left out: its quote isn't in the approved transcript</li>
            )}
            <li><strong>0</strong> earlier leads withdrawn</li>
          </ul>
        </section>}
      </div>}

    </div>
  )
}
