import { Fragment, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { CLAIMS, PENDING_LIST, STATEMENTS, type Claim } from '../data/case.ts'
import { byPriority, person, statement, type Reviews } from '../api.ts'
import { BASE, Detent, FindingRow, sourceLink } from '../components.tsx'
import { buildCaseMap, lineRelation, traced, type CaseMap as Model, type MapLine, type MapNode } from '../lib/casemap.ts'
import { MAP, RELATION } from '../lib/language.ts'
import { useReviews } from '../store.ts'

const COUNT_ORDER = ['conflict', 'unresolved', 'corroboration'] as const
const isTyping = (e: KeyboardEvent) => e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)
// Labels are cut to fit their card; the full text stays in the title and the aria-label.
const fit = (text: string, width: number, px: number) => {
  const max = Math.max(4, Math.floor(width / (px * 0.52)))
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}
// The count row: words where they fit ("4 differ"), otherwise just the number; the key below the map gives the words.
function counts(n: MapNode, room: number) {
  const lay = (words: boolean) => {
    let x = 0
    const items = COUNT_ORDER.filter((r) => n.counts[r] > 0).map((r) => {
      const text = words ? MAP.count[r](n.counts[r]) : String(n.counts[r])
      const item = { r, text, x }
      x += 26 + text.length * 7 + 14
      return item
    })
    return { items, width: x - 14 }
  }
  const words = lay(n.kind !== 'place')
  return words.width <= room ? words.items : lay(false).items
}
const hasCounts = (n: MapNode) => n.counts.conflict + n.counts.unresolved + n.counts.corroboration > 0
const ariaOf = (n: MapNode) => `${n.label}: ${n.kind === 'account' ? `${n.meta}, ${MAP.claims(n.claims.length)}` : n.meta}${n.kind === 'account' ? '' : `; ${MAP.countSentence(n.counts)}`}`

// Where each line meets its two nodes, spread along the node's edge so they don't all meet at one point.
function ports(m: Model) {
  const nodes = new Map([...m.accounts, ...m.about, ...m.places].map((n) => [n.id, n]))
  const at = new Map<string, { y1: number; y2: number }>()
  const spread = (n: MapNode, ls: MapLine[], end: 'y1' | 'y2', other: (l: MapLine) => MapNode) => {
    const sorted = [...ls].sort((a, b) => other(a).y - other(b).y)
    const step = sorted.length > 1 ? Math.min(8, (n.h * 0.6) / (sorted.length - 1)) : 0
    sorted.forEach((l, i) => {
      const p = at.get(l.id) ?? at.set(l.id, { y1: 0, y2: 0 }).get(l.id)!
      p[end] = n.y + n.h / 2 + (i - (sorted.length - 1) / 2) * step
    })
  }
  for (const n of nodes.values()) {
    spread(n, m.lines.filter((l) => l.from === n.id), 'y1', (l) => nodes.get(l.to)!)
    spread(n, m.lines.filter((l) => l.to === n.id), 'y2', (l) => nodes.get(l.from)!)
  }
  return { nodes, at }
}

export function CaseMap() {
  const reviews = useReviews()
  const [sp, setSp] = useSearchParams()
  const [hover, setHover] = useState<string | null>(null)
  const m = buildCaseMap(reviews)
  const { nodes, at } = ports(m)
  const picked = sp.get('node')
  const selected = picked && nodes.has(picked) ? nodes.get(picked)! : null // a stale or foreign id selects nothing
  const focusId = selected?.id ?? (hover && nodes.has(hover) ? hover : null)
  const trace = focusId ? traced(m, focusId) : null

  const select = (id: string | null) => setSp(id ? { node: id } : {}, { replace: true })
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || isTyping(e)) return
      select(null)
      setHover(null) // a focused node's preview would otherwise keep the trace lit
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (STATEMENTS.length === 0) {
    return (
      <div className="page">
        <h1>{MAP.title}</h1>
        <Pending />
        <p className="muted">{MAP.noStatements}</p>
        <Link className="btn primary" to={`${BASE}/statements/new`}>Add a statement <span aria-hidden="true">→</span></Link>
      </div>
    )
  }

  const lit = (id: string) => !trace || trace.nodes.has(id)
  return (
    <div className="page case-map">
      <div className="page-head">
        <h1>{MAP.title}</h1>
        <p>{MAP.intro}</p>
      </div>
      <Pending />
      {CLAIMS.length === 0 && <p className="muted">{MAP.noClaims}</p>}

      <div className="map-card">
        <svg viewBox={`0 0 ${m.width} ${m.height}`} className="map" role="group" aria-label={MAP.title}>
          <text className="map-head" x={20} y={22}>{MAP.heads.account}</text>
          <text className="map-head" x={430} y={22}>{MAP.heads.about}</text>
          <text className="map-head" x={900} y={22}>{MAP.heads.place}</text>

          {m.lines.map((l) => {
            const a = nodes.get(l.from)!, b = nodes.get(l.to)!, p = at.get(l.id)!
            const x1 = a.x + a.w, x2 = b.x, mx = (x1 + x2) / 2
            const on = trace?.lines.has(l.id)
            const rel = on ? lineRelation(l, reviews) : null
            return (
              <g key={l.id} className={`map-line ${on ? 'on' : ''} ${rel ? `rel-${rel}` : ''} ${l.negated ? 'negated' : ''} ${trace && !on ? 'faded' : ''}`}>
                <path d={`M${x1} ${p.y1} C${mx} ${p.y1} ${mx} ${p.y2} ${x2} ${p.y2}`} style={{ strokeWidth: l.width + (rel === 'unresolved' ? 0.75 : 0) }} />
                {rel && <MidDetent x={mx} y={(p.y1 + p.y2) / 2} rel={rel} />}
              </g>
            )
          })}

          {m.sameTime.filter((s) => !trace || (trace.nodes.has(s.about) && s.places.every((p) => trace.nodes.has(p)))).map((s) => {
            // Sits where the subject's two place lines leave its card, so it reads as theirs.
            const about = nodes.get(s.about)!
            const starts = s.places.map((pid) => {
              const l = m.lines.find((x) => x.from === s.about && x.to === pid && !x.negated)
              return l ? at.get(l.id)!.y1 : about.y + about.h / 2
            })
            const y = (starts[0] + starts[1]) / 2, x = about.x + about.w + 40
            return (
              <g key={s.id} className="same-time">
                <title>{MAP.sameTime}</title>
                <MidDetent x={x} y={y} rel={s.relation} />
                <text x={x + 13} y={y + 4}>{MAP.sameTime}</text>
              </g>
            )
          })}

          {[...m.accounts, ...m.about, ...m.places].map((n) => (
            <MapNodeView key={n.id} n={n} selected={selected?.id === n.id} faded={!lit(n.id)}
              onToggle={() => select(selected?.id === n.id ? null : n.id)} onHover={setHover} />
          ))}
        </svg>
      </div>

      <ul className="timeline-key" aria-label="How to read the map">
        {COUNT_ORDER.map((r) => (
          <li key={r}><svg className="key key-square" viewBox="0 0 16 16" aria-hidden="true"><rect className={`detent-${r}`} x="1" y="1" width="14" height="14" /></svg> {RELATION[r].glyph} {RELATION[r].word}</li>
        ))}
        <li><svg className="key" viewBox="0 0 40 12" aria-hidden="true"><path className="key-line negated" d="M0 6 H40" /></svg> {MAP.saysNotAt[0].toUpperCase() + MAP.saysNotAt.slice(1)} a place</li>
        <li><svg className="key key-square" viewBox="0 0 16 16" aria-hidden="true"><rect className="marker statement" x="3" y="3" width="10" height="10" /></svg> Statement</li>
        <li><svg className="key key-square" viewBox="0 0 16 16" aria-hidden="true"><rect className="marker entity" x="3" y="3" width="10" height="10" /></svg> Person, thing or place</li>
      </ul>

      <Panel m={m} n={selected} reviews={reviews} onClose={() => select(null)} />

      <details className="disclosure">
        <summary>{MAP.asList}</summary>
        <ul className="map-list">
          {m.about.map((a) => (
            <li key={a.id}>
              <strong>{a.label}</strong> <span className="meta">· {a.meta} · {MAP.countSentence(a.counts)}</span>
              {a.folded && <p className="meta">{a.folded.join(', ')}</p>}
              <ul>
                {a.claims.map((id) => CLAIMS.find((c) => c.id === id)).filter((c): c is Claim => !!c).map((c) => (
                  <li key={c.id}>
                    <span className="speaker">{person(statement(c.statementId).personId).name} · {statement(c.statementId).label}</span>{' '}
                    <Link to={sourceLink(c)}>“{c.quote}”</Link>
                    {c.place && <span className="meta"> · {c.polarity === 'NEGATED' ? `${MAP.saysNotAt} ` : ''}{c.place}</span>}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </details>
    </div>
  )
}

function Pending() {
  return <>{PENDING_LIST.map((p) => (
    <p key={p.statement.id} className="warn-note">
      <span>{MAP.pending(p.statement.label)} <Link to={`${BASE}/statements/${p.statement.id}/review`}>Check it</Link></span>
    </p>
  ))}</>
}

function MidDetent({ x, y, rel }: { x: number; y: number; rel: 'conflict' | 'unresolved' | 'corroboration' }) {
  return (
    <g className="mid-detent" aria-hidden="true">
      <rect className={`detent-${rel}`} x={x - 8} y={y - 8} width={16} height={16} />
      <text x={x} y={y + 4.5} textAnchor="middle">{RELATION[rel].glyph}</text>
    </g>
  )
}

function MapNodeView({ n, selected, faded, onToggle, onHover }: { n: MapNode; selected: boolean; faded: boolean; onToggle: () => void; onHover: (id: string | null) => void }) {
  const isPlace = n.kind === 'place'
  const nameSize = n.kind === 'about' ? 17 : isPlace ? 15 : 16
  const marker = isPlace ? Math.min(16, 8 + n.claims.length) : 10
  const tx = n.x + (isPlace ? marker + 12 : 30)
  return (
    <g className={`map-node kind-${n.kind} ${selected ? 'selected' : ''} ${faded ? 'faded' : ''}`} role="button" tabIndex={0}
      aria-pressed={selected} aria-label={ariaOf(n)}
      onClick={onToggle} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onToggle())}
      onMouseEnter={() => onHover(n.id)} onMouseLeave={() => onHover(null)} onFocus={() => onHover(n.id)} onBlur={() => onHover(null)}>
      <title>{n.label}</title>
      <rect className="card" x={n.x} y={n.y} width={n.w} height={n.h} />
      <rect className={`marker ${n.kind === 'account' ? 'statement' : 'entity'}`} x={n.x + (isPlace ? 0 : 12)} y={n.y + 22 - marker / 2} width={marker} height={marker} />
      <text className="node-name" x={tx} y={n.y + 26} style={{ fontSize: nameSize }}>{fit(n.label, n.w - (tx - n.x) - 8, nameSize)}</text>
      <text className="node-meta" x={tx} y={n.y + 44}>{fit(n.meta, n.w - (tx - n.x) - 8, 12)}</text>
      {n.kind !== 'account' && hasCounts(n) && (
        <g className="node-counts">
          {counts(n, n.w - (tx - n.x) - 10).map(({ r, text, x }) => (
            <g key={r} transform={`translate(${tx + x} ${n.y + 58})`}>
              <rect className={`detent-${r}`} width={20} height={20} />
              <text className="glyph" x={10} y={15} textAnchor="middle">{RELATION[r].glyph}</text>
              <text className="count" x={26} y={15}>{text}</text>
            </g>
          ))}
        </g>
      )}
    </g>
  )
}

function Panel({ m, n, reviews, onClose }: { m: Model; n: MapNode | null; reviews: Reviews; onClose: () => void }) {
  if (!n) {
    return (
      <section className="map-panel" aria-live="polite" aria-labelledby="map-panel-title">
        <h2 id="map-panel-title">Exact words</h2>
        <p className="muted">{MAP.empty}</p>
      </section>
    )
  }
  const claims = n.claims.map((id) => CLAIMS.find((c) => c.id === id)).filter((c): c is Claim => !!c)
  // Group the quotes: by account for a person or thing; by who or what it is about for an account or a place.
  const aboutLabel = (c: Claim) => m.about.find((a) => a.claims.includes(c.id))?.label ?? MAP.unknown
  const saidBy = (c: Claim) => `${person(statement(c.statementId).personId).name} · ${statement(c.statementId).label}`
  const groupKey = (c: Claim) => (n.kind === 'about' ? saidBy(c) : aboutLabel(c))
  const groups = [...new Set(claims.map(groupKey))].map((k) => ({ k, items: claims.filter((c) => groupKey(c) === k) }))
  const leads = byPriority.filter((f) => n.leads.includes(f.id))
  const st = n.kind === 'account' ? statement(n.id.slice(8)) : null
  const same = m.sameTime.filter((s) => s.about === n.id || s.places.includes(n.id))
  return (
    <section className="map-panel" aria-live="polite" aria-labelledby="map-panel-title">
      <div className="card-head">
        <div>
          <h2 id="map-panel-title">{n.label}</h2>
          <p className="meta">{n.meta}{n.kind !== 'account' && ` · ${MAP.countSentence(n.counts)}`}</p>
        </div>
        <button type="button" className="link" onClick={onClose}>Close</button>
      </div>
      {st && <Link className="btn" to={`${BASE}/statements/${st.id}`}>Open the statement</Link>}
      {n.folded && <p>{n.folded.join(', ')}</p>}
      {same.length > 0 && <p className="warn-note"><span><Detent rel="conflict" small /> {MAP.sameTime}: {same.map((s) => s.places.map((p) => m.places.find((x) => x.id === p)?.label).join(' and ')).join('; ')}</span></p>}
      {groups.map(({ k, items }) => (
        <Fragment key={k}>
          <h3 className="speaker">{k}</h3>
          {items.map((c) => (
            <div key={c.id} className="map-quote">
              <blockquote>“{c.quote}”</blockquote>
              <p className="meta">
                {n.kind === 'place' ? `${c.polarity === 'NEGATED' ? `${MAP.saysNotHere} · ` : ''}${saidBy(c)} · `
                  : c.place ? `${c.polarity === 'NEGATED' ? MAP.saysNotAt : 'at'} ${c.place} · ` : ''}
                <Link to={sourceLink(c)}>Open in the statement</Link>
              </p>
            </div>
          ))}
        </Fragment>
      ))}
      {leads.length > 0 && (
        <>
          <h3>{leads.length === 1 ? 'The lead behind it' : `The ${leads.length} leads behind it`}</h3>
          <div className="finding-list">{leads.map((f) => <FindingRow key={f.id} f={f} reviews={reviews} />)}</div>
        </>
      )}
    </section>
  )
}
