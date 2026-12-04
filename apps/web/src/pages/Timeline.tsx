import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { CASE, CLAIMS, FINDINGS, type Claim } from '../data/case.ts'
import { claim, findingsFor, isConflictLive, laneOf, person, statement, statusOf } from '../api.ts'
import { BASE, Chips, ClaimSource, FindingRow, sourceLink } from '../components.tsx'
import { CATEGORY } from '../lib/language.ts'
import { timeRange, toMin } from '../lib/format.ts'
import { useReviews } from '../store.ts'

// Layout constants (SVG user units). Times come pre-normalized from the API: no conflict math here (§12.4).
const W = 1000, GUTTER = 168, PAD = 24, ROW = 32, AXIS = 40, LANE_GAP = 14
const CHAR = 5.6 // estimated width of one label character at 12 units, so labels never overlap
const VERB: Record<string, string> = { PRESENT_AT: 'At', ARRIVED_AT: 'Arrived at', DEPARTED_FROM: 'Left', OCCURRED: 'Happened at', SAW: 'Saw', HEARD: 'Heard', SPOKE_WITH: 'Spoke with', MET_WITH: 'Met', TRAVELED_TO: 'Went to', HAD: 'Had', USED: 'Used', DID: 'Did', CONTACTED: 'Contacted' }
// "7 PM" on the hour, "7:30" between.
const tickLabel = (m: number) => {
  const t = m % 1440 // past midnight the axis keeps going: 12 AM, 1 AM
  const h = ((Math.floor(t / 60) + 11) % 12) + 1
  return t % 60 ? `${h}:${String(t % 60).padStart(2, '0')}` : `${h} ${t < 720 ? 'AM' : 'PM'}`
}
// A lane is a person, or a thing when the claim is about one ("delivery van"), so both get placed in time (laneOf, api.ts).
const laneName = (id: string) => (id.startsWith('thing:') ? id.slice(6).replace(/^./, (x) => x.toUpperCase()) : person(id).name)
// What the mark says: a description reads as its one-line summary ("The delivery van was blue"), so differences show at a glance.
const what = (c: Claim) => c.predicate === 'OBSERVED_ATTRIBUTE'
  ? c.paraphrase.replace(/[.!]$/, '')
  : `${c.polarity === 'NEGATED' ? 'Not ' : ''}${VERB[c.predicate] ?? c.predicate.toLowerCase().replace(/_/g, ' ')} ${c.place ?? ''}`.trim()
const labelLength = (c: Claim) => what(c).length + 3 + statement(c.statementId).label.length + 2

// Everything here depends on the open case, so it is worked out on each render, never once at startup.
function layout() {
  const placed = CLAIMS.filter((c) => laneOf(c) && c.time?.envelope)
  const notPlaced = CLAIMS.filter((c) => c.time && (c.time.relative || (!laneOf(c) && c.time.envelope)))
  // Axis: the case's incident window, widened to fit every placed claim, on round ticks.
  const mins = placed.flatMap((c) => c.time!.envelope!.map(toMin))
  const wStart = toMin(CASE.window.start)
  const wEnd = toMin(CASE.window.end) + (toMin(CASE.window.end) < wStart ? 1440 : 0) // 22:00–02:00 ends the next day
  const T0 = Math.max(0, Math.floor((Math.min(wStart, ...mins) - 15) / 30) * 30)
  const T1 = Math.ceil((Math.max(wEnd, ...mins) + 15) / 30) * 30 // may run past midnight
  const x = (t: string | number) => GUTTER + (((typeof t === 'number' ? t : toMin(t)) - T0) / (T1 - T0)) * (W - GUTTER - PAD)
  const step = Math.max(30, Math.ceil((T1 - T0) / 12 / 30) * 30)
  const ticks: number[] = []
  for (let m = Math.ceil(T0 / step) * step; m <= T1; m += step) ticks.push(m)

  // Greedy row packing per lane.
  const lanes = [...new Set(placed.map((c) => laneOf(c)!))].map((pid) => {
    const rowsEnd: number[] = []
    const items = placed
      .filter((c) => laneOf(c) === pid)
      .sort((a, b) => toMin(a.time!.envelope![0]) - toMin(b.time!.envelope![0]))
      .map((c) => {
        const x0 = x(c.time!.envelope![0]) - 8
        const x1 = x(c.time!.envelope![1]) + 12 + labelLength(c) * CHAR + 12
        let row = rowsEnd.findIndex((end) => end < x0)
        if (row < 0) row = rowsEnd.push(0) - 1
        rowsEnd[row] = x1
        return { c, row, x1 }
      })
    return { pid, items, rows: rowsEnd.length }
  })
  return { notPlaced, lanes, x, ticks }
}

export function Timeline() {
  const reviews = useReviews()
  const { notPlaced, lanes, x, ticks } = layout()
  const navigate = useNavigate()
  const [sel, setSel] = useState<string | null>(null)
  let y = AXIS
  const laneY = lanes.map((l) => { const top = y; y += l.rows * ROW + LANE_GAP; return top })
  const height = y
  const selected = sel ? claim(sel) : null
  const leads = selected ? findingsFor(selected.id) : []

  // Shade the overlap of open timeline conflicts, on the lane they share.
  const bands = FINDINGS.filter((f) => f.category === 'TEMPORAL_OVERLAP' && !['DISMISSED', 'BENIGN_RECONCILABLE'].includes(statusOf(f, reviews))).flatMap((f) => {
    const [a, b] = [claim(f.a), claim(f.b)]
    const li = lanes.findIndex((l) => l.pid === laneOf(a))
    if (!a.time?.envelope || !b.time?.envelope || li < 0) return []
    const s = a.time.envelope[0] > b.time.envelope[0] ? a.time.envelope[0] : b.time.envelope[0]
    const e = a.time.envelope[1] < b.time.envelope[1] ? a.time.envelope[1] : b.time.envelope[1]
    return s < e ? [{ f, li, s, e }] : []
  })

  return (
    <div className="page">
      <div className="page-head">
        <h1>When things happened</h1>
        <p>{CASE.incident}. Times come from what people said. TruStory never guesses a time, so claims without one are kept to the side.</p>
      </div>
      <ul className="timeline-key" aria-label="How to read the timeline">
        <li><svg className="key" viewBox="0 0 40 12" aria-hidden="true"><line className="range" x1="2" x2="38" y1="6" y2="6" /><line className="cap" x1="2" x2="2" y1="2" y2="10" /><line className="cap" x1="38" x2="38" y1="2" y2="10" /></svg> Range the wording allows</li>
        <li><svg className="key" viewBox="0 0 40 12" aria-hidden="true"><rect className="firm" x="6" y="2" width="28" height="8" /></svg> Stated firmly</li>
        <li><svg className="key" viewBox="0 0 40 12" aria-hidden="true"><rect className="moment" x="14" y="0" width="12" height="12" /></svg> About one moment</li>
        <li><svg className="key" viewBox="0 0 40 12" aria-hidden="true"><rect className="band" x="0" y="0" width="40" height="12" /><line className="band-edge" x1="0.5" x2="0.5" y1="0" y2="12" /><line className="band-edge" x1="39.5" x2="39.5" y1="0" y2="12" /></svg> <span className="key-conflict">≠</span> Accounts that can't both hold, and where they overlap</li>
      </ul>

      {lanes.length === 0 && <p className="muted">Nothing to place yet: no claim so far gives a clock time for a person or thing. Claims without one are listed under “No time given”.</p>}
      {lanes.length > 0 && <div className="timeline-card">
        <svg viewBox={`0 0 ${W} ${height}`} className="timeline" role="group" aria-label="Timeline of placed claims by person or thing">
          <line className="gutter-rule" x1={GUTTER - 16} x2={GUTTER - 16} y1={0} y2={height} />
          {ticks.map((m) => (
            <g key={m} className={`tick ${m % 60 ? 'minor' : ''}`}>
              <line x1={x(m)} x2={x(m)} y1={AXIS - 8} y2={height} />
              <text x={x(m)} y={AXIS - 16} textAnchor="middle">{tickLabel(m)}</text>
            </g>
          ))}
          <line className="axis-rule" x1={GUTTER - 16} x2={W} y1={AXIS - 8} y2={AXIS - 8} />
          {bands.map(({ f, li, s, e }) => (
            <g key={f.id} className="band-link" role="link" tabIndex={0} aria-label={`${CATEGORY[f.category]}: accounts overlap ${timeRange([s, e])}. Open the lead.`}
              onClick={() => navigate(`${BASE}/findings/${f.id}`)} onKeyDown={(ev) => ev.key === 'Enter' && navigate(`${BASE}/findings/${f.id}`)}>
              <title>{`Overlap ${timeRange([s, e])}: open the lead`}</title>
              <rect className="band" x={x(s)} width={x(e) - x(s)} y={laneY[li] - 4} height={lanes[li].rows * ROW + 4} />
              <line className="band-edge" x1={x(s)} x2={x(s)} y1={laneY[li] - 4} y2={laneY[li] + lanes[li].rows * ROW} />
              <line className="band-edge" x1={x(e)} x2={x(e)} y1={laneY[li] - 4} y2={laneY[li] + lanes[li].rows * ROW} />
            </g>
          ))}
          {lanes.map((l, li) => (
            <g key={l.pid}>
              {li > 0 && <line className="lane-sep" x1={0} x2={W} y1={laneY[li] - LANE_GAP / 2} y2={laneY[li] - LANE_GAP / 2} />}
              <text className="lane-label" x={0} y={laneY[li] + ROW / 2 + 5}>{laneName(l.pid)}</text>
              {l.items.map(({ c, row, x1 }) => {
                const [es, ee] = c.time!.envelope!
                const cy = laneY[li] + row * ROW + ROW / 2
                const conflict = isConflictLive(c, reviews)
                const isSel = sel === c.id
                const choose = () => {
                  setSel(isSel ? null : c.id)
                  // bring the exact words into view, without animating for people who asked for less motion
                  requestAnimationFrame(() => document.getElementById('tl-selected-title')?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }))
                }
                return (
                  <g key={c.id} className={`item ${conflict ? 'conflict' : ''} ${isSel ? 'selected' : ''}`} role="button" tabIndex={0}
                    aria-pressed={isSel}
                    aria-label={`${laneName(l.pid)}: ${what(c)}, ${statement(c.statementId).label}, ${timeRange([es, ee])}${conflict ? ', in a potential conflict' : ''}`}
                    onClick={choose} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), choose())}>
                    <title>{`“${c.time!.phrase}” → ${timeRange([es, ee])}`}</title>
                    <rect className="hit" x={x(es) - 8} y={cy - ROW / 2 + 2} width={x1 - 12 - (x(es) - 8)} height={ROW - 4} />
                    <line className="range" x1={x(es)} x2={x(ee)} y1={cy} y2={cy} />
                    <line className="cap" x1={x(es)} x2={x(es)} y1={cy - 5} y2={cy + 5} />
                    <line className="cap" x1={x(ee)} x2={x(ee)} y1={cy - 5} y2={cy + 5} />
                    {c.time!.core
                      ? <rect className="firm" x={x(c.time!.core[0])} y={cy - 4} width={Math.max(3, x(c.time!.core[1]) - x(c.time!.core[0]))} height={8} />
                      : <rect className="moment" x={(x(es) + x(ee)) / 2 - 6} y={cy - 6} width={12} height={12} />}
                    <text className="item-label" x={x(ee) + 12} y={cy + 4}>
                      {conflict && <tspan className="neq">≠ </tspan>}{what(c)}<tspan className="item-src"> · {statement(c.statementId).label}</tspan>
                    </text>
                  </g>
                )
              })}
            </g>
          ))}
        </svg>
      </div>}

      <div className="timeline-below">
        <section className="tl-selected" aria-live="polite" aria-labelledby="tl-selected-title">
          {selected ? (
            <>
              <div className="card-head">
                <h2 id="tl-selected-title">{what(selected)}</h2>
                <button type="button" className="link" onClick={() => setSel(null)}>Close</button>
              </div>
              <blockquote>“{selected.quote}”</blockquote>
              <ClaimSource c={selected} />
              <Chips c={selected} />
              <Link className="btn" to={sourceLink(selected, true)}>Open in the statement</Link>
              {leads.length > 0 && (
                <>
                  <h3>{leads.length === 1 ? 'The lead that cites it' : `The ${leads.length} leads that cite it`}</h3>
                  <div className="finding-list">{leads.map((f) => <FindingRow key={f.id} f={f} reviews={reviews} />)}</div>
                </>
              )}
            </>
          ) : (
            <>
              <h2 id="tl-selected-title">Exact words</h2>
              <p className="muted">Select a mark on the timeline to read what was said and see the leads that cite it.</p>
            </>
          )}
        </section>
        <section className="card side-panel" aria-labelledby="no-time-title">
          <h2 id="no-time-title">No time given · {notPlaced.length}</h2>
          <p className="meta">The wording gives no clock time, or the person isn't identified yet.</p>
          <ul className="claim-list">
            {notPlaced.map((c) => (
              <li key={c.id}>
                <span className="speaker">{c.subject ? person(c.subject).name : c.about ?? 'Person not identified'}</span>
                <Link to={sourceLink(c)}>“{c.quote}”</Link>
                <span className="meta">“{c.time!.phrase}” · {statement(c.statementId).label}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}
