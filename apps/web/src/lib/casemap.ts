// Case map: who gave a statement → who or what it is about → where (spec: docs/superpowers/specs/2026-12-03-case-map-design.md).
// Pure model and layout, no React, so `node --test` covers it. Worked out on every render: the case arrays change in place.
import { CLAIMS, FINDINGS, PEOPLE, STATEMENTS, type Claim, type Finding } from '../data/case.ts'
import { laneOf, placeKey, relationOf, statusOf, stillStands, type Reviews } from '../api.ts'
import { MAP, ROLE, type Relation } from './language.ts'

export type MapKind = 'account' | 'about' | 'place'
export type Counts = { conflict: number; unresolved: number; corroboration: number }
export interface MapNode { id: string; kind: MapKind; label: string; meta: string; claims: string[]; leads: string[]; counts: Counts; folded?: string[]; x: number; y: number; w: number; h: number }
export interface MapLine { id: string; from: string; to: string; claims: string[]; negated: boolean; width: number }
export interface SameTime { id: string; about: string; places: [string, string]; lead: string; relation: 'conflict' | 'unresolved' }
export interface CaseMap { accounts: MapNode[]; about: MapNode[]; places: MapNode[]; lines: MapLine[]; sameTime: SameTime[]; width: number; height: number }

const WIDTH = 1120, TOP = 40, GAP = 16, BOTTOM = 24
const COL: Record<MapKind, [number, number]> = { account: [20, 250], about: [430, 730], place: [900, 1100] }
const HEIGHT: Record<MapKind, number> = { account: 54, about: 64, place: 44 }
const COUNTS_ROW = 34
const MAX_ABOUT = 25, MAX_PLACES = 15
// Places whose meaning depends on who says them: one person's "home" is not another's. "My house" is the
// speaker's; "home", "work" and the rest belong to whoever the claim is about.
const GENERIC = new Set(['home', 'my house', 'my place', 'work', 'the store', 'the car'])
const SPEAKERS_OWN = new Set(['my house', 'my place'])

const nameOf = (pid: string) => PEOPLE.find((p) => p.id === pid)?.name ?? pid
const aboutOf = (c: Claim) => (c.subject ? `person:${c.subject}` : laneOf(c) ?? 'about:unknown')
const aboutLabel = (id: string) =>
  id.startsWith('person:') ? nameOf(id.slice(7)) : id.startsWith('thing:') ? id.slice(6).replace(/^./, (x) => x.toUpperCase()) : MAP.unknown
// The first way a place was written (without "the") names it; later spellings join it.
const placeLabels = new Map<string, string>()
function placeOf(c: Claim): { id: string; label: string } | null {
  if (!c.place) return null
  const key = c.place.trim().toLowerCase()
  if (!GENERIC.has(key)) {
    const k = placeKey(c.place)
    const label = placeLabels.get(k) ?? placeLabels.set(k, c.place.trim().replace(/^(the|a|an)\s+/i, '')).get(k)!
    return { id: `place:${label}`, label }
  }
  const owner = SPEAKERS_OWN.has(key) ? STATEMENTS.find((s) => s.id === c.statementId)?.personId ?? null : c.subject
  return { id: `place:${key}|${owner ?? 'unknown'}`, label: `${c.place} (${owner ? nameOf(owner) : MAP.unknown.toLowerCase()})` }
}

const noCounts = (): Counts => ({ conflict: 0, unresolved: 0, corroboration: 0 })
// Leads still standing whose two claims both exist in this case: a lead citing a removed claim is skipped.
const standing = (reviews: Reviews) => {
  const ids = new Set(CLAIMS.map((c) => c.id))
  return FINDINGS.filter((f) => stillStands(statusOf(f, reviews)) && ids.has(f.a) && ids.has(f.b))
}
const cited = (f: Finding, ids: Set<string>) => ids.has(f.a) || ids.has(f.b)

function leadsOf(claimIds: string[], leads: Finding[], reviews: Reviews) {
  const ids = new Set(claimIds)
  const mine = leads.filter((f) => cited(f, ids))
  const counts = noCounts()
  for (const f of mine) {
    const r = relationOf(f, statusOf(f, reviews))
    if (r !== 'stale') counts[r]++
  }
  return { leads: mine.map((f) => f.id), counts }
}

type Group = { label: string; claims: string[] }
const add = (m: Map<string, Group>, id: string, label: string, claim: string) => {
  const g = m.get(id) ?? m.set(id, { label, claims: [] }).get(id)!
  g.claims.push(claim)
}

// Folds one-claim, lead-free entries into one node when a column would be too long to read.
function foldMap(groups: Map<string, Group>, max: number, onceId: string, leads: Finding[], keep: (id: string) => boolean) {
  const alias = new Map<string, string>()
  if (groups.size <= max) return alias
  for (const [id, g] of groups) {
    if (keep(id) || g.claims.length !== 1) continue
    if (leads.some((f) => cited(f, new Set(g.claims)))) continue
    alias.set(id, onceId)
  }
  return alias.size >= 2 ? alias : new Map<string, string>() // folding one entry saves nothing
}

export function buildCaseMap(reviews: Reviews): CaseMap {
  placeLabels.clear()
  const approved = new Set(STATEMENTS.map((s) => s.id))
  const claims = CLAIMS.filter((c) => approved.has(c.statementId))
  const byId = new Map(claims.map((c) => [c.id, c]))
  const leads = standing(reviews)

  const aboutGroups = new Map<string, Group>()
  const placeGroups = new Map<string, Group>()
  for (const c of claims) {
    add(aboutGroups, aboutOf(c), aboutLabel(aboutOf(c)), c.id)
    const p = placeOf(c)
    if (p) add(placeGroups, p.id, p.label, c.id)
  }
  const aboutAlias = foldMap(aboutGroups, MAX_ABOUT, 'about:once', leads, (id) => id === 'about:unknown')
  const placeAlias = foldMap(placeGroups, MAX_PLACES, 'place:once', leads, () => false)
  const fold = (groups: Map<string, Group>, alias: Map<string, string>) => {
    const out = new Map<string, Group & { folded?: string[] }>()
    for (const [id, g] of groups) {
      const to = alias.get(id)
      if (!to) { out.set(id, { ...g, claims: [...g.claims] }); continue }
      const once = out.get(to) ?? out.set(to, { label: '', claims: [], folded: [] }).get(to)!
      once.claims.push(...g.claims)
      once.folded!.push(g.label)
    }
    const once = [...out.entries()].find(([id]) => id.endsWith(':once'))?.[1]
    if (once) once.label = MAP.once(once.folded!.length)
    return out
  }
  const about = fold(aboutGroups, aboutAlias)
  const places = fold(placeGroups, placeAlias)
  const aboutId = (c: Claim) => aboutAlias.get(aboutOf(c)) ?? aboutOf(c)
  const placeId = (c: Claim) => { const p = placeOf(c); return p ? placeAlias.get(p.id) ?? p.id : null }

  // Lines: account → about per (statement, subject); about → place per (subject, place, polarity).
  const lineMap = new Map<string, MapLine>()
  const line = (from: string, to: string, negated: boolean, claim: string) => {
    const id = `${from}>${to}${negated ? '~' : ''}`
    const l = lineMap.get(id) ?? lineMap.set(id, { id, from, to, claims: [], negated, width: 0 }).get(id)!
    l.claims.push(claim)
  }
  for (const c of claims) {
    line(`account:${c.statementId}`, aboutId(c), false, c.id)
    const p = placeId(c)
    if (p) line(aboutId(c), p, c.polarity === 'NEGATED', c.id)
  }
  const lines = [...lineMap.values()].map((l) => ({ ...l, width: Math.min(6, 1 + 0.8 * l.claims.length) }))

  // Fixed ordering, so the same case is always drawn the same way.
  const aboutOrder = [...about.entries()].sort(([a, ga], [b, gb]) => {
    const last = (id: string) => (id === 'about:unknown' ? 1 : id === 'about:once' ? 2 : 0)
    return last(a) - last(b) || gb.claims.length - ga.claims.length || ga.label.localeCompare(gb.label)
  })
  const aboutIndex = new Map(aboutOrder.map(([id], i) => [id, i]))
  const mean = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : Infinity)
  const accountOrder = STATEMENTS.map((st, i) => {
    const targets = lines.filter((l) => l.from === `account:${st.id}`).map((l) => aboutIndex.get(l.to)!)
    return { st, i, at: mean(targets) }
  }).sort((a, b) => a.at - b.at || a.i - b.i)
  const placeOrder = [...places.entries()].map(([id, g]) => {
    const sources = lines.filter((l) => l.to === id).map((l) => aboutIndex.get(l.from)!)
    return { id, g, at: mean(sources) }
  }).sort((a, b) => a.at - b.at || b.g.claims.length - a.g.claims.length || a.g.label.localeCompare(b.g.label))

  const node = (kind: MapKind, id: string, label: string, meta: string, claimIds: string[], folded?: string[]): MapNode => {
    const { leads: l, counts } = leadsOf(claimIds, leads, reviews)
    const hot = kind !== 'account' && l.length > 0
    const [x0, x1] = COL[kind]
    return { id, kind, label, meta, claims: claimIds, leads: l, counts, ...(folded ? { folded } : {}), x: x0, y: 0, w: x1 - x0, h: HEIGHT[kind] + (hot ? COUNTS_ROW : 0) }
  }
  const accountsCount = (ids: string[]) => new Set(ids.map((id) => byId.get(id)!.statementId)).size
  const accounts = accountOrder.map(({ st }) =>
    node('account', `account:${st.id}`, nameOf(st.personId), `${st.label} · ${ROLE[st.role].toLowerCase()}`, claims.filter((c) => c.statementId === st.id).map((c) => c.id)))
  const aboutNodes = aboutOrder.map(([id, g]) =>
    node('about', id, g.label, g.folded ? MAP.onceMeta : MAP.claimsFrom(g.claims.length, accountsCount(g.claims)), g.claims, g.folded))
  const placeNodes = placeOrder.map(({ id, g }) => node('place', id, g.label, MAP.claims(g.claims.length), g.claims, g.folded))

  // Stack each column, centred against the tallest.
  const columnHeight = (col: MapNode[]) => col.reduce((s, n) => s + n.h, 0) + Math.max(0, col.length - 1) * GAP
  const tallest = Math.max(columnHeight(accounts), columnHeight(aboutNodes), columnHeight(placeNodes))
  for (const col of [accounts, aboutNodes, placeNodes]) {
    let y = TOP + (tallest - columnHeight(col)) / 2
    for (const n of col) { n.y = y; y += n.h + GAP }
  }

  // Same time, two places: a standing overlap lead whose two claims are about one subject at different places.
  // One marker per subject and pair of places; it takes the strongest lead's relation (≠ over ?).
  const sameTime: SameTime[] = []
  for (const f of leads) {
    if (f.category !== 'TEMPORAL_OVERLAP') continue
    const a = byId.get(f.a)!, b = byId.get(f.b)!
    const pa = placeId(a), pb = placeId(b)
    if (aboutId(a) !== aboutId(b) || !pa || !pb || pa === pb) continue
    const places = [pa, pb].sort() as [string, string]
    const relation = relationOf(f, statusOf(f, reviews)) === 'conflict' ? 'conflict' : 'unresolved'
    const seen = sameTime.find((s) => s.about === aboutId(a) && s.places[0] === places[0] && s.places[1] === places[1])
    if (seen) seen.relation = seen.relation === 'conflict' ? 'conflict' : relation
    else sameTime.push({ id: `same:${f.id}`, about: aboutId(a), places, lead: f.id, relation })
  }

  return { accounts, about: aboutNodes, places: placeNodes, lines, sameTime, width: WIDTH, height: TOP + tallest + BOTTOM }
}

// The evidence colour of a line: the strongest standing lead that cites any of its claims.
export function lineRelation(line: MapLine, reviews: Reviews): Exclude<Relation, 'stale'> | null {
  const ids = new Set(line.claims)
  const rels = standing(reviews).filter((f) => cited(f, ids)).map((f) => relationOf(f, statusOf(f, reviews)))
  return (['conflict', 'unresolved', 'corroboration'] as const).find((r) => rels.includes(r)) ?? null
}

// What stays lit when a node is selected. An id not on the map lights nothing.
export function traced(map: CaseMap, nodeId: string): { nodes: Set<string>; lines: Set<string> } {
  const nodes = new Set<string>(), lines = new Set<string>()
  const all = [...map.accounts, ...map.about, ...map.places]
  const me = all.find((n) => n.id === nodeId)
  if (!me) return { nodes, lines }
  const mine = new Set(me.claims)
  const touches = (l: MapLine) => l.claims.some((c) => mine.has(c))
  // Every line carrying one of the selected node's claims is part of its story, on both sides.
  for (const l of map.lines) {
    if (!touches(l)) continue
    lines.add(l.id)
    nodes.add(l.from)
    nodes.add(l.to)
  }
  nodes.add(nodeId)
  return { nodes, lines }
}
