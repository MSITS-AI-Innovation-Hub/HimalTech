// Mock API over the synthetic fixture. Pure functions, no React, so `node --test` can import it.
// shortcut: reads the fixture synchronously; swap for fetch + TanStack Query hooks when services/api lands (§12.7).
import { CASE, CLAIMS, FINDINGS, FOLDERS, LATEST_RUN, PENDING, PENDING_LIST, PEOPLE, STATEMENTS } from './data/case.ts'
import type { CaseDoc, Claim, Finding, PendingStatement, RiskToken, Role, Statement } from './data/case.ts'
import { timeRange } from './lib/format.ts'
import type { Relation } from './lib/language.ts'

// Route prefix of the open case. A live binding: importers see it change when another case opens.
export let BASE = `/cases/${CASE.id}`

export type Status = 'OPEN' | 'CONFIRMED_DISCREPANCY' | 'NEEDS_FOLLOW_UP' | 'BENIGN_RECONCILABLE' | 'DISMISSED'
export interface Review { status: Status; note: string; errorSource?: string; at: string }
export type Reviews = Record<string, Review>
export type Bucket = 'CONFLICTED' | 'UNRESOLVED' | 'CORROBORATED' | 'SINGLE_SOURCE'

const byId = <T extends { id: string }>(list: T[], id: string) => {
  const x = list.find((i) => i.id === id)
  if (!x) throw new Error(`Unknown id ${id}`)
  return x
}
export const person = (id: string) => byId(PEOPLE, id)
// Who or what a lead is about: a person's name, or the thing's own words ("delivery van").
// A person's name, or a thing's words with a capital ("people" -> "People").
export const whoName = (id: string) => PEOPLE.find((p) => p.id === id)?.name ?? id.replace(/^./, (x) => x.toUpperCase())
// One key per place however it was written: "the Rapid Fuel" and "Rapid Fuel", "Mike's House" and "mike's  house".
export const placeKey = (place: string) => place.trim().replace(/^(the|a|an)\s+/i, '').replace(/\s+/g, ' ').toLowerCase()
export const statement = (id: string) => byId(STATEMENTS, id)
export const claim = (id: string) => byId(CLAIMS, id)
export const finding = (id: string) => byId(FINDINGS, id)

// P2: the quote must be an exact substring of the cited segment, or the claim has no evidence.
export function span(c: Claim) {
  const st = statement(c.statementId)
  const index = st.segments.findIndex((s) => s.id === c.segmentId)
  const seg = st.segments[index]
  const start = seg ? seg.text.indexOf(c.quote) : -1
  if (start < 0) throw new Error(`Provenance: quote of claim ${c.id} not found in segment ${c.segmentId}`)
  return { st, seg, index, start, end: start + c.quote.length }
}

export const speakerName = (speaker: string) => (speaker === 'INV' ? 'Investigator' : person(speaker).name)
export const statusOf = (f: Finding, r: Reviews): Status => r[f.id]?.status ?? 'OPEN'
export const byPriority = [...FINDINGS].sort((a, b) => b.priority - a.priority)
export const cites = (f: Finding, claimId: string) => f.a === claimId || f.b === claimId
export const findingsFor = (claimId: string) => byPriority.filter((f) => cites(f, claimId))
export const stillStands = (s: Status) => s !== 'DISMISSED' && s !== 'BENIGN_RECONCILABLE'

// What the rail shows between two accounts. Fixed-logic conflicts differ; vaguer or AI-only ones need a closer look;
// a lead the reviewer has set aside keeps its place but goes quiet.
export const relationOf = (f: Finding, s: Status): Relation =>
  !stillStands(s) ? 'stale'
    : f.type === 'CORROBORATION' ? 'corroboration'
    : f.strength === 'DEFINITE' ? 'conflict' : 'unresolved'

// Who or what a claim is about: a person, or a thing ("delivery van") when the subject isn't a person.
export const thingKey = (about: string) => `thing:${about.replace(/^(the|a|an)\s+/i, '').replace(/^(red|blue|black|white|green|grey|gray|silver|dark|light)\s+/i, '').toLowerCase()}`
export const laneOf = (c: Claim) => c.subject ?? (c.about ? thingKey(c.about) : null)

// Dashboard partition (§4.3): CONFLICTED > UNRESOLVED > CORROBORATED > SINGLE_SOURCE.
export function bucketOf(c: Claim, r: Reviews): Bucket {
  const live = (type: Finding['type']) =>
    FINDINGS.some((f) => f.type === type && cites(f, c.id) && stillStands(statusOf(f, r)))
  if (live('CONFLICT')) return 'CONFLICTED'
  if (c.unresolved || c.certainty === 'NO_RECALL' || c.time?.relative) return 'UNRESOLVED'
  if (live('CORROBORATION')) return 'CORROBORATED'
  return 'SINGLE_SOURCE'
}

export const isConflictLive = (c: Claim, r: Reviews) =>
  FINDINGS.some((f) => f.type === 'CONFLICT' && cites(f, c.id) && stillStands(statusOf(f, r)))

// ── Transcript approval (§5.5) ──────────────────────────────────────────────────────────
export type SpeakerRole = 'INVESTIGATOR' | Role
export type SpeakerMap = Record<string, { role: SpeakerRole; person: string }>
export interface Approval {
  mapping: SpeakerMap
  texts: Record<string, string>
  at: string
  // Saved AI output, so a reload replays it instead of paying for the calls again.
  ai?: { claims: Claim[]; findings: Finding[]; model: string; dropped: number }
}

// An interview has exactly one interviewee; everyone else must be marked as an investigator.
export function mappingProblem(m: SpeakerMap): string | null {
  const people = Object.values(m).filter((x) => x.role !== 'INVESTIGATOR')
  if (people.length === 0) return 'Mark which speaker is the person being interviewed.'
  if (people.length > 1) return 'Only one speaker can be the person interviewed. Mark the others as Investigator.'
  if (!people[0].person) return 'Choose who the interviewee is.'
  return null
}

// Pure: what approving the pending statement with this mapping and these corrections produces.
export function computeApproval(a: Approval, p: PendingStatement = PENDING) {
  const base = p.statement
  const interviewee = Object.values(a.mapping).find((x) => x.role !== 'INVESTIGATOR')!
  const segments = base.segments.map((seg) => {
    const m = a.mapping[seg.speaker]
    return { ...seg, text: a.texts[seg.id] ?? seg.text, speaker: m.role === 'INVESTIGATOR' ? 'INV' : m.person }
  })
  const edited = segments.some((seg, i) => seg.text !== base.segments[i].text)
  const statement: Statement = {
    ...base, segments, personId: interviewee.person, role: interviewee.role as Role,
    transcriptVersion: edited ? 2 : 1, sha256: base.sha256,
  }
  // P2 + §6.1: keep a claim only if its quote is in the approved text, spoken by the interviewee (not the investigator).
  // First person ("I") resolves to whoever the analyst mapped, never to a guess.
  const source = a.ai ?? { claims: p.claims ?? [], findings: p.findings ?? [] }
  const claims = source.claims
    .filter((c) => {
      const seg = segments.find((x) => x.id === c.segmentId)!
      return seg.speaker !== 'INV' && seg.text.includes(c.quote)
    })
    .map((c) => (c.subject === 'SELF' ? { ...c, subject: interviewee.person, paraphrase: c.paraphrase.replace('The interviewee', person(interviewee.person).name) } : c))
  const ids = new Set(claims.map((c) => c.id))
  const known = (id: string) => ids.has(id) || CLAIMS.some((c) => c.id === id)
  const findings = source.findings.filter((f) => known(f.a) && known(f.b))
  const conflicts = findings.filter((f) => f.type === 'CONFLICT')
  return {
    statement, claims, findings,
    run: {
      id: `run-${STATEMENTS.length + 1}`, trigger: base.id, at: a.at,
      newClaims: [...ids],
      newlyCorroborated: findings.filter((f) => f.type === 'CORROBORATION').flatMap((f) => [f.a, f.b]).filter((id) => !ids.has(id)),
      newConflicts: conflicts.map((f) => f.id),
      newTimelineConflicts: conflicts.filter((f) => f.category.startsWith('TEMPORAL')).map((f) => f.id),
      withheld: source.claims.length - claims.length + (a.ai?.dropped ?? 0),
      by: a.ai?.model ?? '',
    },
  }
}

export const pendingOf = (sid: string) => PENDING_LIST.find((p) => p.statement.id === sid)

// Writes an approval into the open case: the new statement, its claims and leads, and the run summary.
export function commitApproval(a: Approval, p: PendingStatement = PENDING) {
  if (!PENDING_LIST.includes(p)) return // already approved
  const r = computeApproval(a, p)
  PENDING_LIST.splice(PENDING_LIST.indexOf(p), 1)
  STATEMENTS.push(r.statement)
  CLAIMS.push(...r.claims)
  for (const f of FINDINGS) f.newInLatestRun = false
  FINDINGS.push(...r.findings.map((f) => ({ ...f, newInLatestRun: true })))
  byPriority.splice(0, byPriority.length, ...[...FINDINGS].sort((x, y) => y.priority - x.priority))
  Object.assign(LATEST_RUN, r.run)
}

// ── Open case ──────────────────────────────────────────────────────────────────────────
const replace = <T,>(arr: T[], items: T[]) => void arr.splice(0, arr.length, ...structuredClone(items))

export const incidentLabel = (w: CaseDoc['incident']) => {
  const day = new Date(`${w.date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
  return `${day}, ${timeRange([w.start, w.end])}`
}

// Swaps every live array to this case; screens re-read them on their next render.
export function loadCase(doc: CaseDoc) {
  Object.assign(CASE, { id: doc.id, title: doc.title, window: { ...doc.incident }, incident: incidentLabel(doc.incident) })
  replace(PEOPLE, doc.people)
  replace(STATEMENTS, doc.statements)
  replace(PENDING_LIST, doc.pending)
  replace(CLAIMS, doc.claims)
  replace(FINDINGS, doc.findings)
  replace(FOLDERS, doc.folders ?? [])
  byPriority.splice(0, byPriority.length, ...[...FINDINGS].sort((x, y) => y.priority - x.priority))
  Object.assign(LATEST_RUN, doc.latestRun ?? { id: '', trigger: '', at: '', newClaims: [], newlyCorroborated: [], newConflicts: [], newTimelineConflicts: [], withheld: 0, by: '' })
  BASE = `/cases/${doc.id}`
}

export const currentDoc = (reviews: Reviews, version: number): CaseDoc => structuredClone({
  id: CASE.id, title: CASE.title, incident: CASE.window, people: PEOPLE, statements: STATEMENTS, pending: PENDING_LIST,
  claims: CLAIMS, findings: FINDINGS, reviews, latestRun: LATEST_RUN.trigger ? LATEST_RUN : null, version, folders: FOLDERS,
})

// ── New statements ─────────────────────────────────────────────────────────────────────
const PALETTE = ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9', '#D55E00', '#7A5195', '#8C564B']
const INVESTIGATOR = /^(q|question|inv|investigator|interviewer|officer|det|detective|agent|sgt|sergeant)\b/i

// "Name: words" lines become turns; unlabelled lines continue the previous turn. With no labels at all,
// each paragraph is one turn by the author (a written statement).
export function parseTurns(text: string, author: string) {
  const turns: { speaker: string; text: string }[] = []
  let labelled = false
  for (const raw of text.split(/\n/)) {
    const line = raw.trim()
    if (!line) {
      if (!labelled && turns.length && turns[turns.length - 1].text) turns.push({ speaker: author, text: '' })
      continue
    }
    const m = line.match(/^([A-Za-z][\w .'-]{0,40}):\s+(.+)$/)
    if (m) {
      labelled = true
      turns.push({ speaker: m[1].trim(), text: m[2] })
    } else if (turns.length) {
      const last = turns[turns.length - 1]
      last.text = last.text ? `${last.text} ${line}` : line
    } else {
      turns.push({ speaker: author, text: line })
    }
  }
  return { turns: turns.filter((t) => t.text), labelled }
}

// Suggested mapping (the analyst confirms it): question-askers and investigator-like labels are the investigator;
// the speaker who answers most is the interviewee.
export function suggestSpeakers(segments: { speaker: string; text: string }[], interviewee: string) {
  const labels = [...new Set(segments.map((s) => s.speaker))]
  const questions = (l: string) => segments.filter((s) => s.speaker === l && s.text.trim().endsWith('?')).length
  const investigatorLike = (l: string) => INVESTIGATOR.test(l) || (labels.length > 1 && questions(l) > segments.filter((s) => s.speaker === l).length / 2)
  const answerer = labels.find((l) => !investigatorLike(l)) ?? labels[labels.length - 1]
  return Object.fromEntries(labels.map((l): [string, { role: SpeakerRole; person: string }] => [l, l === answerer
    ? { role: 'WITNESS', person: interviewee }
    : { role: 'INVESTIGATOR', person: '' }]))
}

export function newPending(input: {
  personId: string; role: Role; kind: 'Interview' | 'Written statement'; sha256: string
  segments: { speaker: string; t: number; text: string }[]; untimed: boolean; durationSec: number
  media?: Statement['media']; tokens?: { segment: number; heard: string; kind: RiskToken['kind']; confidence: number; options?: string[] }[]
  name?: string // what the investigator calls it ("Night clerk, Rapid Fuel"); blank means "Interview 3"
}): PendingStatement {
  const n = STATEMENTS.length + PENDING_LIST.length + 1
  const id = `st${n}-${Math.random().toString(36).slice(2, 6)}`
  const same = [...STATEMENTS, ...PENDING_LIST.map((p) => p.statement)].filter((s) => s.label.startsWith(input.kind)).length + 1
  const named = cleanName(input.name ?? '')
  const segments = input.segments.map((s, i) => ({ id: `${id}-${i + 1}`, ...s }))
  const suggested = suggestSpeakers(segments, input.personId)
  for (const m of Object.values(suggested)) if (m.role !== 'INVESTIGATOR') m.role = input.role
  return {
    statement: {
      id, label: named || `${input.kind} ${same}`, short: named || `${input.kind === 'Interview' ? 'Int' : 'Stmt'} ${same}`,
      personId: '', role: input.role, recorded: new Date().toISOString().slice(0, 10), durationSec: input.durationSec,
      transcriptVersion: 1, sha256: input.sha256.slice(0, 12), color: PALETTE[(n - 1) % PALETTE.length],
      segments, untimed: input.untimed, media: input.media,
    },
    uploaded: new Date().toLocaleString(),
    declaredInterviewee: input.personId,
    suggested,
    tokens: (input.tokens ?? []).map((t, i) => ({
      id: `${id}-rt${i + 1}`, segmentId: segments[t.segment].id, heard: t.heard, options: t.options ?? [], confidence: t.confidence, kind: t.kind,
    })),
  }
}

// ── Folders, renaming and deleting (Statements tab) ─────────────────────────────────────────
// A statement name or folder name: spaces tidied, at most 80 characters.
export const cleanName = (name: string) => name.split(/\s+/).filter(Boolean).join(' ').slice(0, 80)
const anyStatement = (sid: string) => STATEMENTS.find((s) => s.id === sid) ?? PENDING_LIST.find((p) => p.statement.id === sid)?.statement
const allStatements = () => [...STATEMENTS, ...PENDING_LIST.map((p) => p.statement)]

// Returns the folder's name as kept: one folder whatever the capitals. Blank names make no folder.
export function addFolder(name: string): string {
  const clean = cleanName(name)
  if (!clean) return ''
  const same = FOLDERS.find((f) => f.toLowerCase() === clean.toLowerCase())
  if (same) return same
  FOLDERS.push(clean)
  return clean
}

export function moveToFolder(sid: string, folder: string | null) {
  const st = anyStatement(sid)
  if (!st) return
  const name = folder ? addFolder(folder) : ''
  if (name) st.folder = name
  else delete st.folder
}

// Renaming into an existing folder merges the two.
export function renameFolder(from: string, to: string) {
  const clean = cleanName(to)
  if (!clean || !FOLDERS.includes(from)) return
  FOLDERS.splice(FOLDERS.indexOf(from), 1)
  const name = addFolder(clean)
  for (const st of allStatements()) if (st.folder === from) st.folder = name
}

// The folder goes; its statements stay, just not in a folder.
export function removeFolder(name: string) {
  const i = FOLDERS.indexOf(name)
  if (i >= 0) FOLDERS.splice(i, 1)
  for (const st of allStatements()) if (st.folder === name) delete st.folder
}

export function renameStatement(sid: string, name: string): boolean {
  const st = anyStatement(sid)
  const clean = cleanName(name)
  if (!st || !clean) return false
  st.label = st.short = clean
  return true
}

// What deleting a statement takes with it, for the confirmation: its claims, and every lead citing one.
export function deleteImpact(sid: string) {
  const ids = new Set(CLAIMS.filter((c) => c.statementId === sid).map((c) => c.id))
  return { claims: ids.size, leads: FINDINGS.filter((f) => ids.has(f.a) || ids.has(f.b)).map((f) => f.id) }
}

// Deletes a statement (approved or waiting) with its claims and the leads built on them. Returns the removed
// lead ids, so their decisions can go too. The original recording or document file stays stored (write-once).
export function deleteStatement(sid: string): string[] {
  const { leads } = deleteImpact(sid)
  const gone = new Set(leads)
  const claimIds = new Set(CLAIMS.filter((c) => c.statementId === sid).map((c) => c.id))
  const keep = <T,>(arr: T[], ok: (x: T) => boolean) => arr.splice(0, arr.length, ...arr.filter(ok))
  keep(STATEMENTS, (s) => s.id !== sid)
  keep(PENDING_LIST, (p) => p.statement.id !== sid)
  keep(CLAIMS, (c) => !claimIds.has(c.id))
  keep(FINDINGS, (f) => !gone.has(f.id))
  byPriority.splice(0, byPriority.length, ...[...FINDINGS].sort((x, y) => y.priority - x.priority))
  // "What changed" must not point at anything that is gone.
  if (LATEST_RUN.trigger === sid) Object.assign(LATEST_RUN, { id: '', trigger: '', at: '', newClaims: [], newlyCorroborated: [], newConflicts: [], newTimelineConflicts: [], withheld: 0, by: '' })
  for (const k of ['newClaims', 'newlyCorroborated'] as const) keep(LATEST_RUN[k], (id) => !claimIds.has(id))
  for (const k of ['newConflicts', 'newTimelineConflicts'] as const) keep(LATEST_RUN[k], (id) => !gone.has(id))
  return leads
}
