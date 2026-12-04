// Talks to services/api, which calls Amazon Bedrock. The browser never sees AWS credentials.
import { CASE, CLAIMS, PENDING_LIST, PEOPLE, type Category, type Claim, type Finding, type PendingStatement, type Segment } from './data/case.ts'
import { person, placeKey, statement, type SpeakerMap } from './api.ts'
import { mmss, timeRange, toMin } from './lib/format.ts'

export interface AiHealth {
  model: string
  region: string
  auth: { mode: string; ready: boolean; reason?: string }
  speech?: { ready: boolean; reason?: string; bucket?: string; engine?: string }
  spend: { calls: number; max_calls: number; est_usd: number }
}
export interface AiResult { claims: Claim[]; findings: Finding[]; model: string; dropped: number }
type Verdict = {
  relation: 'CONTRADICTS' | 'CORROBORATES' | 'COMPATIBLE' | 'UNRELATED' | 'INSUFFICIENT_CONTEXT'
  conflict_type: 'TEMPORAL' | 'LOCATION' | 'NUMERIC' | 'OBJECT' | 'EXPLICIT' | 'SEMANTIC' | 'NA'
  confidence: 'HIGH' | 'MEDIUM' | 'LOW'
  rationale: string
  alternative_reconciliation: string
}

const MAX_PAIRS = 10 // each pair is one paid model call (about 1-2 cents)

export async function aiHealth(): Promise<AiHealth | null> {
  try {
    const r = await fetch('/api/v1/ai/health')
    return r.ok ? await r.json() : null
  } catch {
    return null // service not running
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.detail ? `${j.code}: ${j.detail}` : `The AI service answered ${r.status}.`)
  return j as T
}

export const modelName = (id: string) =>
  /claude-sonnet-4-5/.test(id) ? 'Claude Sonnet 4.5' : /nova-lite/.test(id) ? 'Amazon Nova Lite' : id

const speakerOf = (seg: Segment) => (seg.speaker === 'INV' ? 'Investigator' : person(seg.speaker).name)
const describeTime = (c: Claim) => (c.time ? `${c.time.phrase}${c.time.envelope ? ` (${timeRange(c.time.envelope)})` : ''}` : '')

// Bounded context for the verifier: the quoted line and its neighbours, never whole transcripts (P3).
function view(c: Claim, segments: Segment[], label: string) {
  const i = segments.findIndex((s) => s.id === c.segmentId)
  const seg = segments[i]
  return {
    statement: label, speaker: speakerOf(seg), quote: c.quote, paraphrase: c.paraphrase,
    time: describeTime(c), place: c.place ?? '',
    context: segments.slice(Math.max(0, i - 2), i + 2).map((s) => `${speakerOf(s)}: ${s.text}`),
  }
}

// Candidate pairs (§8.1): claims in other statements about the same person or the same thing, or at the same
// place around the same time. Ranked so the likeliest comparisons are checked first; the verifier decides.
// shortcut: things match on their last word before any place or owner phrase ("delivery van", "van outside
// walmart" ~ "van"); add embedding blocking (§8.1) for synonyms.
const thing = (c: Claim) => c.about?.toLowerCase().replace(/[^a-z ]/g, '')
  .split(/\s+(?:outside|inside|at|in|on|near|by|behind|beside|next|across|from|of|with|parked|belonging)\s+/)[0]
  .trim().split(/\s+/).pop()?.replace(/s$/, '') || null
const STOP = new Set('a an the of in on at to for from and or but i you he she we they it me my your his her our their there that this was were is are be been have had do did not no so then when what with about just like said'.split(' '))
const keywords = (q: string) => new Set(q.toLowerCase().match(/[a-z0-9']+/g)?.filter((w) => w.length > 2 && !STOP.has(w)) ?? [])

export function candidates(fresh: Claim[], existing: Claim[] = CLAIMS) {
  const near = (a: Claim, b: Claim) => {
    const [x, y] = [a.time?.envelope, b.time?.envelope]
    return !!x && !!y && toMin(x[0]) - 60 <= toMin(y[1]) && toMin(y[0]) - 60 <= toMin(x[1])
  }
  const samePlace = (a: Claim, b: Claim) => !!a.place && !!b.place && placeKey(a.place) === placeKey(b.place)
  const known = (c: Claim) => !!c.subject || !!thing(c)
  const shared = (a: Claim, b: Claim) => [...keywords(a.quote)].filter((w) => keywords(b.quote).has(w)).length
  const pair = (e: Claim, n: Claim) => {
    const samePerson = !!n.subject && e.subject === n.subject
    const sameThing = !!thing(n) && thing(e) === thing(n)
    const within = e.statementId === n.statementId
    const score = (samePerson || sameThing ? 2 : 0) + (samePlace(e, n) ? 1 : 0) + (near(e, n) ? 1 : 0) + Math.min(2, shared(e, n)) - (within ? 1 : 0)
    // Across statements: same person or thing, or same place and time. Within one statement (§8.1 optional):
    // only when the two sentences are clearly about the same matter, so a long interview doesn't pair everything.
    const eligible = within
      ? e.segmentId !== n.segmentId && (samePerson || sameThing) && shared(e, n) >= 1
      : samePerson || sameThing || (samePlace(e, n) && near(e, n) && known(e) && known(n)) // unidentified people aren't compared
    return { old: e, fresh: n, score: eligible ? score : 0 }
  }
  const within = fresh.flatMap((n, i) => fresh.slice(0, i).map((e) => pair(e, n)))
  return [...fresh.flatMap((n) => existing.filter((e) => e.statementId !== n.statementId).map((e) => pair(e, n))), ...within]
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score)
    // One check per pair of quotes: the model often splits a sentence into several claims ("I saw…", "the van was…").
    .filter((p, i, all) => p.old.quote !== p.fresh.quote && all.findIndex((q) => q.old.quote === p.old.quote && q.fresh.quote === p.fresh.quote) === i)
    .slice(0, MAX_PAIRS)
}

export function toFinding(old: Claim, fresh: Claim, v: Verdict, model: string, n: number, freshSpeaker?: string): Finding | null {
  if (v.confidence === 'LOW' || (v.relation !== 'CONTRADICTS' && v.relation !== 'CORROBORATES')) return null
  const conflict = v.relation === 'CONTRADICTS'
  const category: Category = !conflict ? 'CORROBORATION'
    : v.conflict_type === 'TEMPORAL' ? (old.place && fresh.place && old.place !== fresh.place ? 'TEMPORAL_OVERLAP' : 'TEMPORAL_DISCREPANCY')
    : ({ LOCATION: 'LOCATION', NUMERIC: 'NUMERIC', OBJECT: 'OBJECT_ATTRIBUTE', EXPLICIT: 'EXPLICIT' } as const)[v.conflict_type as 'LOCATION'] ?? 'SEMANTIC'
  const S = v.confidence === 'HIGH' ? 0.85 : 0.55
  const within = old.statementId === fresh.statementId
  // §8.8 priority weights; corroborations are scaled down so they queue after potential conflicts.
  const priority = Math.round(100 * (0.4 * S + 0.2 * 0.9 + 0.15 * (within ? 0.6 : 0.8) + 0.15 + 0.1 * 0.5) * (conflict ? 1 : 0.35))
  const [la, lb] = [speakerOfClaim(old), freshSpeaker ?? speakerOfClaim(fresh)]
  const q = (c: Claim) => `“${c.quote.replace(/[.?!,;:]+$/, '')}”` // the evidence cards show the exact quote
  // What the lead is about: the thing when either claim names one (the shorter wording, so it doesn't take a side:
  // "delivery van", not "red delivery van"), otherwise the person.
  const things = [old.about, fresh.about].filter(Boolean).map((t) => t!.replace(/^(the|a|an)\s+/i, '').toLowerCase())
  const thingName = things.sort((x, y) => x.length - y.length)[0]
  const subject = fresh.subject ?? old.subject
  const who = thingName ? `the ${thingName}` : subject ? person(subject).name : 'an unidentified person'
  return {
    id: `${fresh.statementId}-f${n}`, type: conflict ? 'CONFLICT' : 'CORROBORATION', category,
    strength: v.confidence === 'HIGH' ? 'SEMANTIC_HIGH' : 'SEMANTIC_MEDIUM', method: 'LLM', scope: within ? 'WITHIN_STATEMENT' : 'CROSS_ASSERTER',
    priority, a: old.id, b: fresh.id, subjectId: thingName ?? fresh.subject ?? old.subject ?? '', newInLatestRun: true,
    summary: within
      ? (conflict ? `${lb} gave two different accounts${who === lb ? '' : ` of ${who}`}: ${q(old)} and later ${q(fresh)}.`
        : `${lb} said the same thing twice${who === lb ? '' : ` about ${who}`}: ${q(old)} and ${q(fresh)}.`)
      : conflict
      ? `${la} and ${lb} differ about ${who}: ${q(old)} vs ${q(fresh)}.`
      : `${la} and ${lb} both describe ${who}: ${q(old)} and ${q(fresh)}.`,
    why: [
      `Checked by the AI model (${modelName(model)}), not by a fixed rule.`,
      `Paired because both statements describe ${who}${old.place && old.place === fresh.place ? ` at ${old.place}` : ''}.`,
      'Both quotes were checked word for word against the transcripts.',
    ],
    ai: {
      relation: conflict ? 'Accounts differ' : 'Consistent', confidence: v.confidence === 'HIGH' ? 'High' : 'Medium',
      rationale: v.rationale, reconciliation: v.alternative_reconciliation || 'None offered.', model,
    },
  }
}

// The person who gave the statement, for readable summaries ("Lena Ward and Omar Reed differ about…").
const speakerOfClaim = (c: Claim) => {
  const st = PENDING_LIST.find((p) => p.statement.id === c.statementId)?.statement ?? statement(c.statementId)
  return st.personId ? person(st.personId).name : statementLabel(c)
}
const statementLabel = (c: Claim) => PENDING_LIST.find((p) => p.statement.id === c.statementId)?.statement.label ?? statement(c.statementId).label

// Extraction, then verification of each candidate pair. onStep reports progress for the UI.
export async function analyzeWithAi(p: PendingStatement, mapping: SpeakerMap, texts: Record<string, string>,
  onStep: (step: number, note?: string) => void): Promise<AiResult> {
  const st = p.statement
  const interviewee = Object.values(mapping).find((m) => m.role !== 'INVESTIGATOR')!
  const segments: Segment[] = st.segments.map((s) => ({
    ...s, text: texts[s.id] ?? s.text, speaker: mapping[s.speaker].role === 'INVESTIGATOR' ? 'INV' : mapping[s.speaker].person,
  }))
  onStep(0)
  const ex = await post<{ claims: Claim[]; dropped: unknown[]; model: string }>('/api/v1/ai/extract', {
    statement_id: st.id, statement_label: st.label, incident_start: CASE.window.start, incident_end: CASE.window.end,
    interviewee: { id: interviewee.person, name: person(interviewee.person).name },
    roster: PEOPLE.map((p) => ({ id: p.id, name: p.name })),
    segments: segments.map((s) => ({ id: s.id, role: s.speaker === 'INV' ? 'INVESTIGATOR' : interviewee.role, t: s.t, text: s.text })),
  })
  onStep(1)
  const pairs = candidates(ex.claims)
  const findings: Finding[] = []
  for (const [i, p] of pairs.entries()) {
    onStep(2, `pair ${i + 1} of ${pairs.length}`)
    const oldSegs = p.old.statementId === st.id ? segments : statement(p.old.statementId).segments
    const v = await post<Verdict>('/api/v1/ai/verify', {
      a: view(p.old, oldSegs, p.old.statementId === st.id ? `${st.label}, earlier` : statementLabel(p.old)), b: view(p.fresh, segments, st.label),
    })
    const f = toFinding(p.old, p.fresh, v, ex.model, findings.length + 1, person(interviewee.person).name)
    if (f) findings.push(f)
  }
  return { claims: ex.claims, findings, model: ex.model, dropped: ex.dropped.length }
}
