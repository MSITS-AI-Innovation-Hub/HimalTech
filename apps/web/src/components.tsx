import { Link } from 'react-router'
import type { Claim, Finding, Segment, Statement } from './data/case.ts'
import { BASE, claim, person, relationOf, whoName, span, speakerName, statement, statusOf, type Reviews, type Status } from './api.ts'
import { CATEGORY, CERTAINTY, PRIORITY_TIP, RELATION, STATUS, STRENGTH, type Relation } from './lib/language.ts'
import { mmss, timeRange } from './lib/format.ts'

export { BASE, relationOf }

// Where a line sits: its time in a recording, or its line number in a typed/written statement.
export const stamp = (st: Statement, seg: Segment) =>
  st.untimed ? `line ${st.segments.indexOf(seg) + 1}` : mmss(seg.t)

export function StatusBadge({ status, type }: { status: Status; type: Finding['type'] }) {
  const s = STATUS[status]
  return <span className={`chip status status-${s.chip}`}>{type === 'CONFLICT' ? s.conflict : s.corroboration}</span>
}

export function StrengthBadge({ f }: { f: Finding }) {
  const s = STRENGTH[f.strength]
  return <span className="chip strength" title={s.hint}>{s.label}</span>
}

export function Detent({ rel, small }: { rel: Relation; small?: boolean }) {
  return <span className={`detent detent-${rel}${small ? ' sm' : ''}`} aria-hidden="true">{RELATION[rel].glyph}</span>
}

// The fingerprint mark (Lucide "fingerprint").
export function Mark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 10a2 2 0 0 0-2 2c0 1.02-.1 2.51-.26 4" /><path d="M14 13.12c0 2.38 0 6.38-1 8.88" />
      <path d="M17.29 21.02c.12-.6.43-2.3.5-3.02" /><path d="M2 12a10 10 0 0 1 18-6" /><path d="M2 16h.01" />
      <path d="M21.8 16c.2-2 .131-5.354 0-6" /><path d="M5 19.5C5.5 18 6 15 6 12a6 6 0 0 1 .34-2" />
      <path d="M8.65 22c.21-.66.45-1.32.57-2" /><path d="M9 6.8a6 6 0 0 1 9 5.2v2" />
    </svg>
  )
}

export function Priority({ value }: { value: number }) {
  return (
    <span className="priority" tabIndex={0} title={PRIORITY_TIP} aria-label={`Review priority ${value}. ${PRIORITY_TIP}`}>
      Review priority <strong>{value}</strong> <span aria-hidden="true">ⓘ</span>
    </span>
  )
}

export function Chips({ c }: { c: Claim }) {
  const chips: { text: string; tone?: string }[] = [{ text: CERTAINTY[c.certainty], tone: c.certainty === 'CERTAIN' ? '' : 'warn' }]
  if (c.about) chips.push({ text: `About: ${c.about}` })
  if (c.polarity === 'NEGATED') chips.push({ text: 'Denial' })
  if (c.basis === 'HEARSAY') chips.push({ text: 'Hearsay', tone: 'warn' })
  if (c.time) {
    const w = c.time.envelope ? ` → ${timeRange(c.time.envelope)}` : c.time.relative ? ' → time not placed' : ''
    chips.push({ text: `“${c.time.phrase}”${w}` })
  }
  for (const flag of c.flags ?? []) chips.push({ text: flag === 'Day inferred' ? 'Day inferred: check the audio' : flag, tone: 'info' })
  if (c.unresolved) chips.push({ text: `Unresolved: ${c.unresolved}`, tone: 'warn' })
  return (
    <ul className="chips" aria-label="Claim details">
      {chips.map((x) => <li key={x.text} className={`chip ${x.tone ?? ''}`}>{x.text}</li>)}
    </ul>
  )
}

// Renders segment text with the cited character range marked (P1: always render from the transcript).
export function SegmentText({ seg, marks }: { seg: Segment; marks: { start: number; end: number; className?: string; onClick?: () => void; label?: string }[] }) {
  const sorted = [...marks].sort((a, b) => a.start - b.start)
  const out: React.ReactNode[] = []
  let at = 0
  for (const m of sorted) {
    if (m.start < at) continue // overlapping marks: keep the first
    out.push(seg.text.slice(at, m.start))
    const text = seg.text.slice(m.start, m.end)
    out.push(
      m.onClick ? (
        <button key={m.start} type="button" className={`mark ${m.className ?? ''}`} onClick={m.onClick} aria-label={m.label}>{text}</button>
      ) : (
        <mark key={m.start} className={m.className}>{text}</mark>
      ),
    )
    at = m.end
  }
  out.push(seg.text.slice(at))
  return <>{out}</>
}

export function ClaimSource({ c }: { c: Claim }) {
  const { st, seg } = span(c)
  const p = person(st.personId)
  return (
    <span className="source">
      {st.label} · {p.name} ({st.role === 'SUBJECT' ? 'Subject' : 'Witness'}) · {stamp(st, seg)}
    </span>
  )
}

// `from` = the lead you came from, so the statement viewer can offer a way back.
export const sourceLink = (c: Claim, play = false, from?: string) =>
  `${BASE}/statements/${c.statementId}?claim=${c.id}${play ? '&play=1' : ''}${from ? `&from=${from}` : ''}`

// A row shows a status chip only once the lead has a decision: no chip means not reviewed yet.
export function FindingRow({ f, reviews, active, search = '' }: { f: Finding; reviews: Reviews; active?: boolean; search?: string }) {
  const status = statusOf(f, reviews)
  return (
    <Link to={`${BASE}/findings/${f.id}${search}`} className={`finding-row ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined}>
      <Detent rel={relationOf(f, status)} small />
      <span className="sr-only">{RELATION[relationOf(f, status)].word}, {STRENGTH[f.strength].label}: </span>
      <span className="row-title">
        {CATEGORY[f.category]}
        {f.newInLatestRun && <span className="new-tag">New</span>}
      </span>
      <span className="row-meta">
        {whoName(f.subjectId)} · {pairLabel(f)}
      </span>
      <span className="row-badges">
        <StrengthBadge f={f} />
        {status !== 'OPEN' && <StatusBadge status={status} type={f.type} />}
        <span className="row-prio" title="Review priority">{f.priority}</span>
      </span>
    </Link>
  )
}

export const pairLabel = (f: Finding) =>
  `${statement(claim(f.a).statementId).label} vs ${statement(claim(f.b).statementId).label}`

export function SpeakerTag({ speaker }: { speaker: string }) {
  return <span className={`speaker ${speaker === 'INV' ? 'inv' : ''}`}>{speakerName(speaker)}</span>
}

// The original recording, served write-once by the case service: video files show the picture, audio files don't.
type MediaProps = React.MediaHTMLAttributes<HTMLMediaElement> & { media: NonNullable<Statement['media']>; ref?: React.Ref<HTMLMediaElement> }
export function Media({ media, ref, className = '', ...rest }: MediaProps) {
  const src = `/api/v1/files/${media.sha256}`
  return media.type.startsWith('video/')
    ? <video {...rest} ref={ref as React.Ref<HTMLVideoElement>} src={src} playsInline className={`media-video ${className}`} />
    : <audio {...rest} ref={ref as React.Ref<HTMLAudioElement>} src={src} className={className} />
}
