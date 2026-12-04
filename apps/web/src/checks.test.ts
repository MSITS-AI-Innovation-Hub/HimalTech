// Run with `npm test` (Node's built-in runner; no extra deps).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { CLAIMS, DEMO_DOC, FINDINGS, PENDING, PENDING_LIST, STATEMENTS } from './data/case.ts'
import { BASE, bucketOf, claim, computeApproval, currentDoc, loadCase, mappingProblem, newPending, parseTurns, span, suggestSpeakers } from './api.ts'
import { candidates, toFinding } from './ai.ts'
import { buildCaseMap, traced } from './lib/casemap.ts'
import { MAP as MAP_COPY } from './lib/language.ts'

test('P2: every claim quote is an exact substring of its cited segment', () => {
  for (const c of CLAIMS) {
    const { seg, start, end } = span(c)
    assert.equal(seg.text.slice(start, end), c.quote, c.id)
  }
})

test('P2: every lead cites two claims from different statements', () => {
  for (const f of FINDINGS) {
    const [a, b] = [claim(f.a), claim(f.b)]
    assert.notEqual(a.statementId, b.statementId, f.id)
  }
})

test('§4.3: buckets partition claims, and dismissing a conflict releases its claims', () => {
  const counts = (r = {}) => CLAIMS.reduce<Record<string, number>>((acc, c) => ((acc[bucketOf(c, r)] = (acc[bucketOf(c, r)] ?? 0) + 1), acc), {})
  const before = counts()
  assert.equal(Object.values(before).reduce((s, n) => s + n, 0), CLAIMS.length)
  assert.equal(bucketOf(claim('D3'), {}), 'CONFLICTED')
  const dismissed = { F6: { status: 'DISMISSED' as const, note: '', at: '' } }
  assert.notEqual(bucketOf(claim('D3'), dismissed), 'CONFLICTED')
})

test('P8: UI copy contains no banned judgement words', () => {
  const banned = /\b(lie|liar|lying|deceptive|deception|untruthful|truthful(ness)?|credib\w*|suspicious|suspect\w*|red flag|guilty|innocent|caught|fabricat\w*|perjur\w*)\b/i
  const files = readdirSync(import.meta.dirname, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith('.test.ts'))
  for (const f of files) {
    readFileSync(join(import.meta.dirname, f), 'utf8').split('\n').forEach((line, i) => {
      // allow-list: methodology lines that negate the term ("not conclusions about truthfulness")
      if (banned.test(line) && !/\bnot\b/i.test(line)) assert.fail(`${f}:${i + 1}: ${line.trim()}`)
    })
  }
})

const MAP = { SPEAKER_00: { role: 'INVESTIGATOR' as const, person: '' }, SPEAKER_01: { role: 'WITNESS' as const, person: 'lena' } }
const fixed = { 's7-4': 'I saw her at pump four around eight fifteen. She paid cash.' }

test('§5.5: approving with the time corrected yields the claim, the new conflict and the corroboration', () => {
  const r = computeApproval({ mapping: MAP, texts: fixed, at: '' })
  assert.deepEqual(r.claims.map((c) => c.id).sort(), ['L1', 'L2', 'L3'])
  assert.deepEqual(r.findings.map((f) => f.id).sort(), ['C5', 'F8'])
  assert.equal(r.statement.transcriptVersion, 2)
  assert.equal(r.claims.find((c) => c.id === 'L2')!.subject, 'lena', 'first person resolves from the mapping')
  for (const c of r.claims) assert.ok(r.statement.segments.find((s) => s.id === c.segmentId)!.text.includes(c.quote))
})

test('P2: leaving the misheard time drops the claim and every lead built on it', () => {
  const r = computeApproval({ mapping: MAP, texts: {}, at: '' })
  assert.ok(!r.claims.some((c) => c.id === 'L1'))
  assert.equal(r.findings.length, 0)
  assert.equal(r.run.withheld, 1)
  assert.equal(r.statement.transcriptVersion, 1)
})

test('§6.1: swapping the speakers drops claims spoken by the investigator', () => {
  const swapped = { SPEAKER_00: { role: 'WITNESS' as const, person: 'lena' }, SPEAKER_01: { role: 'INVESTIGATOR' as const, person: '' } }
  assert.equal(computeApproval({ mapping: swapped, texts: fixed, at: '' }).claims.length, 0)
})

test('speaker mapping needs exactly one named interviewee', () => {
  assert.equal(mappingProblem(MAP), null)
  assert.ok(mappingProblem({ ...MAP, SPEAKER_01: { role: 'INVESTIGATOR', person: '' } }))
  assert.ok(mappingProblem({ ...MAP, SPEAKER_00: { role: 'WITNESS', person: 'tom' } }))
  assert.ok(mappingProblem({ ...MAP, SPEAKER_01: { role: 'WITNESS', person: '' } }))
  assert.ok(PENDING.tokens.every((t) => PENDING.statement.segments.find((s) => s.id === t.segmentId)!.text.includes(t.heard)))
})

const aiClaim = (id: string, segmentId: string, quote: string) => ({ ...PENDING.claims![0], id, segmentId, quote })

test('AI path: model claims still need a verbatim quote from the interviewee (P2, §6.1)', () => {
  const ai = {
    model: 'm', dropped: 1, findings: [],
    claims: [aiClaim('ai1', 's7-4', 'I saw her at pump four around eight fifteen'), aiClaim('ai2', 's7-4', 'I saw her around 8:15'),
      aiClaim('ai3', 's7-3', 'Did you see Dana Whitfield')],
  }
  const r = computeApproval({ mapping: MAP, texts: fixed, at: '', ai })
  assert.deepEqual(r.claims.map((c) => c.id), ['ai1'])
  assert.equal(r.run.withheld, 3) // 2 dropped here + 1 the service already dropped
  assert.equal(r.run.by, 'm')
})

test('AI path: pairs are blocked by person and verdicts map to leads', () => {
  const fresh = aiClaim('ai1', 's7-4', 'I saw her at pump four around eight fifteen')
  const pairs = candidates([fresh])
  assert.ok(pairs.length > 0 && pairs.length <= 10)
  assert.ok(pairs.every((p) => p.old.subject === 'dana'))
  assert.equal(pairs[0].old.place, 'Rapid Fuel') // shared place ranks first
  const v = { relation: 'CONTRADICTS' as const, conflict_type: 'TEMPORAL' as const, confidence: 'MEDIUM' as const, rationale: 'r', alternative_reconciliation: '' }
  const f = toFinding(claim('D2'), fresh, v, 'us.anthropic.claude-sonnet-4-5-20250929-v1:0', 1)!
  assert.equal(f.category, 'TEMPORAL_OVERLAP')
  assert.equal(f.strength, 'SEMANTIC_MEDIUM')
  assert.equal(toFinding(claim('R1'), fresh, { ...v, relation: 'CORROBORATES', conflict_type: 'NA' }, 'm', 2)!.type, 'CORROBORATION')
  assert.equal(toFinding(claim('R1'), fresh, { ...v, confidence: 'LOW' }, 'm', 3), null)
  assert.equal(toFinding(claim('R1'), fresh, { ...v, relation: 'COMPATIBLE' }, 'm', 4), null)
})

test('typed input: "Name:" lines become turns, plain paragraphs become a written statement', () => {
  const interview = parseTurns('Investigator: Did you see Dana that night?\nLena: I saw her at pump four\naround eight fifteen.\n\nQ: Was anyone with her?\nA: No, she was alone.', 'Lena Ortiz')
  assert.equal(interview.labelled, true)
  assert.deepEqual(interview.turns.map((t) => t.speaker), ['Investigator', 'Lena', 'Q', 'A'])
  assert.equal(interview.turns[1].text, 'I saw her at pump four around eight fifteen.')
  const written = parseTurns('I left the house at eight.\n\nThen I drove to the store.', 'Tom Becker')
  assert.equal(written.labelled, false)
  assert.deepEqual(written.turns.map((t) => [t.speaker, t.text]), [['Tom Becker', 'I left the house at eight.'], ['Tom Becker', 'Then I drove to the store.']])
})

test('speaker suggestions: investigator-like labels and question-askers are the investigator', () => {
  const byLabel = suggestSpeakers([{ speaker: 'Det. Ruiz', text: 'Where were you?' }, { speaker: 'Lena', text: 'At work.' }], 'lena')
  assert.deepEqual(byLabel, { 'Det. Ruiz': { role: 'INVESTIGATOR', person: '' }, Lena: { role: 'WITNESS', person: 'lena' } })
  const byQuestions = suggestSpeakers([{ speaker: 'spk_0', text: 'Did you see her?' }, { speaker: 'spk_1', text: 'Yes.' }, { speaker: 'spk_0', text: 'When?' }], 'lena')
  assert.equal(byQuestions.spk_0.role, 'INVESTIGATOR')
  assert.equal(mappingProblem(byQuestions), null)
})

test('a case round-trips through the API shape, and new statements start pending', () => {
  const blank = { id: 'TS-20260314-AB12', title: 'Blank', incident: { date: '2026-03-14', start: '19:00', end: '23:30' }, people: [{ id: 'lena', name: 'Lena Ortiz' }],
    statements: [], pending: [], claims: [], findings: [], reviews: {}, latestRun: null, version: 3, folders: [] }
  try {
    loadCase(blank)
    assert.equal(BASE, '/cases/TS-20260314-AB12')
    assert.equal(STATEMENTS.length + CLAIMS.length + PENDING_LIST.length, 0)
    assert.deepEqual(currentDoc({}, 3), blank)
    const p = newPending({ personId: 'lena', role: 'WITNESS', kind: 'Interview', sha256: 'f'.repeat(64), untimed: true, durationSec: 0,
      segments: [{ speaker: 'Q', t: 0, text: 'Did you see her?' }, { speaker: 'Lena', t: 1, text: 'I saw her around eight fifteen.' }] })
    assert.equal(p.statement.label, 'Interview 1')
    assert.equal(p.suggested.Lena.person, 'lena')
    const r = computeApproval({ mapping: p.suggested, texts: {}, at: '' }, p)
    assert.deepEqual(r.statement.segments.map((x) => x.speaker), ['INV', 'lena'])
    assert.equal(r.claims.length, 0) // no claims without the extractor; never invented
  } finally {
    loadCase(DEMO_DOC)
  }
  assert.equal(STATEMENTS.length, 6) // demo restored
})

test('things are compared too: two descriptions of the same van become a candidate pair', () => {
  const base = { ...PENDING.claims![0], subject: null, place: 'Cypress Market', time: { phrase: 'At eight ten p.m.', envelope: ['20:09', '20:11'] as [string, string] } }
  const lena = { ...base, id: 'l1', statementId: 'st1', about: 'blue delivery van', quote: 'I saw a blue delivery van' }
  const omar = { ...base, id: 'o1', statementId: 'st2', about: 'delivery van', quote: 'I saw a red delivery van' }
  const pairs = candidates([omar], [lena])
  assert.equal(pairs.length, 1)
  assert.equal(candidates([{ ...omar, about: 'green jacket', place: 'Elm Street', time: undefined }], [lena]).length, 0)
  const v = { relation: 'CONTRADICTS' as const, conflict_type: 'OBJECT' as const, confidence: 'HIGH' as const, rationale: 'r', alternative_reconciliation: '' }
  const f = toFinding(lena, omar, v, 'm', 1)!
  assert.equal(f.category, 'OBJECT_ATTRIBUTE')
  assert.equal(f.subjectId, 'delivery van')
})

test('within one statement: two answers about the same matter are paired; unrelated ones are not', () => {
  const base = { ...PENDING.claims![0], statementId: 'st3', subject: 'dana', time: undefined, place: undefined }
  const a = { ...base, id: 'w1', segmentId: 's3-5', quote: 'I moved to the house in 1978' }
  const b = { ...base, id: 'w2', segmentId: 's3-7', quote: 'I have lived in that house since 1985' }
  const c = { ...base, id: 'w3', segmentId: 's3-9', quote: 'My blue sedan' }
  const pairs = candidates([a, b, c], [])
  assert.deepEqual(pairs.map((p) => [p.old.id, p.fresh.id]), [['w1', 'w2']])
  const v = { relation: 'CONTRADICTS' as const, conflict_type: 'TEMPORAL' as const, confidence: 'MEDIUM' as const, rationale: 'r', alternative_reconciliation: '' }
  const f = toFinding(a, b, v, 'm', 1)!
  assert.equal(f.scope, 'WITHIN_STATEMENT')
  assert.match(f.summary, /gave two different accounts/)
})

// ── Case map (docs/superpowers/specs/2026-12-03-case-map-design.md) ──────────────────────
const mapNode = (m: ReturnType<typeof buildCaseMap>, id: string) => [...m.accounts, ...m.about, ...m.places].find((n) => n.id === id)
const isAccountLine = (id: string) => id.startsWith('account:')

test('case map: each claim is on one account line and at most one place line', () => {
  const m = buildCaseMap({})
  for (const c of CLAIMS) {
    assert.equal(m.lines.filter((l) => isAccountLine(l.from) && l.claims.includes(c.id)).length, 1, c.id)
    assert.equal(m.lines.filter((l) => l.to.startsWith('place:') && l.claims.includes(c.id)).length, c.place ? 1 : 0, c.id)
  }
})

test('case map: Dana has 10 claims from 5 accounts, ≠4 ?1 =4', () => {
  const dana = mapNode(buildCaseMap({}), 'person:dana')!
  assert.equal(dana.claims.length, 10)
  assert.equal(dana.meta, '10 claims from 5 accounts')
  assert.deepEqual(dana.counts, { conflict: 4, unresolved: 1, corroboration: 4 })
  assert.equal(dana.leads.length, 9)
})

test('case map: counts equal the leads a node lists', () => {
  const m = buildCaseMap({})
  for (const n of [...m.accounts, ...m.about, ...m.places]) {
    assert.equal(n.counts.conflict + n.counts.unresolved + n.counts.corroboration, n.leads.length, n.id)
  }
})

test('case map: dismissing F1 drops Dana to ≠3 and removes the same-time marker', () => {
  const before = buildCaseMap({})
  const f1 = before.sameTime.find((x) => x.lead === 'F1')!
  assert.deepEqual([...f1.places].sort(), ["place:Mike's House", 'place:Rapid Fuel'])
  const after = buildCaseMap({ F1: { status: 'DISMISSED', note: '', at: '' } })
  assert.equal(mapNode(after, 'person:dana')!.counts.conflict, 3)
  assert.ok(!after.sameTime.some((x) => x.lead === 'F1'))
})

test('case map: pending Interview 7 is absent', () => {
  assert.equal(mapNode(buildCaseMap({}), 'account:st7'), undefined)
})

test('case map: T3 lands in Not identified yet, and reaches its place', () => {
  const m = buildCaseMap({})
  assert.ok(mapNode(m, 'about:unknown')!.claims.includes('T3'))
  assert.ok(m.lines.some((l) => l.id === "about:unknown>place:Mike's House"))
})

test('case map: Marcus at Mike\'s House is a solid and a dashed line', () => {
  const m = buildCaseMap({})
  const solid = m.lines.find((l) => l.id === "person:marcus>place:Mike's House")!
  const dashed = m.lines.find((l) => l.id === "person:marcus>place:Mike's House~")!
  assert.ok(solid.claims.includes('M4') && !solid.negated)
  assert.ok(dashed.claims.includes('X2') && dashed.negated)
})

test('case map: Home is per person', () => {
  assert.equal(mapNode(buildCaseMap({}), 'place:home|marcus')!.label, 'Home (Marcus Hale)')
})

test('case map: "my place" belongs to the speaker, and "home" and "Home" are one place', () => {
  CLAIMS.push({ ...CLAIMS[0], id: 'G1', statementId: 'st4', subject: 'dana', place: 'my place' }, { ...CLAIMS[0], id: 'G2', statementId: 'st2', subject: 'marcus', place: 'home' })
  try {
    const m = buildCaseMap({})
    assert.equal(mapNode(m, 'place:my place|jordan')!.label, 'my place (Jordan Price)')
    assert.ok(mapNode(m, 'place:home|marcus')!.claims.includes('G2'))
  } finally {
    CLAIMS.splice(-2, 2)
  }
})

test('case map: one same-time marker per subject and pair of places, in its lead\'s colour', () => {
  FINDINGS.push({ ...FINDINGS.find((f) => f.id === 'F1')!, id: 'F1b', strength: 'POSSIBLE' })
  try {
    const both = buildCaseMap({}).sameTime.filter((x) => x.about === 'person:dana')
    assert.equal(both.length, 1)
    assert.equal(both[0].relation, 'conflict')
    const possibleOnly = buildCaseMap({ F1: { status: 'DISMISSED', note: '', at: '' } }).sameTime.filter((x) => x.about === 'person:dana')
    assert.equal(possibleOnly[0].relation, 'unresolved')
  } finally {
    FINDINGS.pop()
  }
})

test('case map: the count sentence always names leads', () => {
  assert.equal(MAP_COPY.countSentence({ conflict: 0, unresolved: 1, corroboration: 0 }), '1 lead that needs a closer look')
  assert.equal(MAP_COPY.countSentence({ conflict: 4, unresolved: 1, corroboration: 4 }), '4 leads where accounts differ, 1 that needs a closer look, 4 where they agree')
})

test('case map: same input, same layout; no overlaps and no NaN', () => {
  const m = buildCaseMap({})
  assert.deepEqual(buildCaseMap({}), m)
  for (const col of [m.accounts, m.about, m.places]) {
    col.forEach((n, i) => {
      for (const v of [n.x, n.y, n.w, n.h]) assert.ok(Number.isFinite(v), n.id)
      if (col[i + 1]) assert.ok(n.y + n.h + 8 <= col[i + 1].y, `${n.id} overlaps ${col[i + 1].id}`)
    })
  }
  for (const l of m.lines) assert.ok(Number.isFinite(l.width), l.id)
  assert.ok(Number.isFinite(m.height) && m.height > 0)
})

test('case map: tracing Dana lights her accounts and places, and unknown ids light nothing', () => {
  const m = buildCaseMap({})
  const t = traced(m, 'person:dana')
  for (const id of ['account:st1', 'account:st3', 'account:st4', 'account:st5', 'account:st6', "place:Mike's House", 'place:Rapid Fuel']) assert.ok(t.nodes.has(id), id)
  assert.ok(!t.nodes.has('account:st2'))
  const none = traced(m, 'person:nobody')
  assert.equal(none.nodes.size + none.lines.size, 0)
})

test('case map: a lead citing a claim the case no longer has is skipped', () => {
  FINDINGS.push({ ...FINDINGS[0], id: 'GONE', a: 'NOPE', b: 'D2' })
  try {
    const dana = mapNode(buildCaseMap({}), 'person:dana')!
    assert.deepEqual(dana.counts, { conflict: 4, unresolved: 1, corroboration: 4 })
    assert.ok(!dana.leads.includes('GONE'))
  } finally {
    FINDINGS.pop()
  }
})

test('case map: statements with no claims yet, and a big case that folds one-mention subjects', () => {
  const doc = (people: { id: string; name: string }[], claims: typeof CLAIMS) => ({ id: 'TS-MAP', title: 'Map', incident: { date: '2026-03-14', start: '19:00', end: '23:30' },
    people: [...DEMO_DOC.people, ...people], statements: [DEMO_DOC.statements[0]], pending: [], claims, findings: [], reviews: {}, latestRun: null, version: 1 })
  try {
    loadCase(doc([], []))
    const empty = buildCaseMap({})
    assert.deepEqual([empty.accounts.length, empty.about.length, empty.places.length], [1, 0, 0])
    assert.ok(Number.isFinite(empty.height))
    const people = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, name: `Person ${i}` }))
    loadCase(doc(people, people.map((p, i) => ({ ...DEMO_DOC.claims[0], id: `B${i}`, statementId: 'st1', subject: p.id }))))
    const big = buildCaseMap({})
    assert.ok(big.about.length <= 26)
    assert.ok(mapNode(big, 'about:once')!.folded!.length >= 5)
  } finally {
    loadCase(DEMO_DOC)
  }
})

test('security: the /api proxy forwards the caller\'s address, so "this computer only" settings see who is asking', () => {
  const config = readFileSync(join(import.meta.dirname, '..', 'vite.config.ts'), 'utf8')
  assert.match(config, /'\/api':\s*\{[^}]*xfwd:\s*true/)
})

// ── Bug fixes from the 2026-12-03 review: each test reproduces one finding ────────────────
import { clock, timeRange } from './lib/format.ts'

test('bug: claims about nobody we know are not paired by place and time, and never crash a lead summary', () => {
  const base = { ...PENDING.claims![0], subject: null, about: undefined, place: 'Rapid Fuel', time: { phrase: 'at nine', envelope: ['20:55', '21:05'] as [string, string] } }
  const a = { ...base, id: 'u1', statementId: 'st1', quote: 'Some guy was at the pumps at nine' }
  const b = { ...base, id: 'u2', statementId: 'st2', quote: 'A man was inside the store at nine' }
  assert.equal(candidates([b], [a]).length, 0)
  const v = { relation: 'CONTRADICTS' as const, conflict_type: 'LOCATION' as const, confidence: 'HIGH' as const, rationale: 'r', alternative_reconciliation: '' }
  assert.doesNotThrow(() => toFinding(a, b, v, 'm', 1))
})

test('bug: times past midnight read as AM, and midnight is not noon', () => {
  assert.equal(clock('00:00'), '12:00 AM')
  assert.equal(clock('24:05'), '12:05 AM')
  assert.equal(clock('25:00'), '1:00 AM')
  assert.equal(timeRange(['23:50', '24:10']), '11:50 PM–12:10 AM')
})

// A stand-in for the browser's storage, so the store's demo and draft rules can be tested here.
function fakeBrowser() {
  const data = new Map<string, string>()
  const storage = {
    getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k), clear: () => data.clear(), key: (i: number) => [...data.keys()][i] ?? null,
    get length() { return data.size },
  }
  Object.defineProperty(globalThis, 'localStorage', { value: new Proxy(storage, { ownKeys: () => [...data.keys()], getOwnPropertyDescriptor: (_, k) => (data.has(String(k)) ? { enumerable: true, configurable: true, value: data.get(String(k)) } : undefined) }), configurable: true })
  Object.defineProperty(globalThis, 'location', { value: { reload: () => {} }, configurable: true })
  return data
}

test('bug: a statement added to the demo cannot brick the demo on reload', async () => {
  const data = fakeBrowser()
  const store = await import('./store.ts')
  data.set('trustory.approval.v1', JSON.stringify({ mapping: { Investigator: { role: 'INVESTIGATOR', person: '' } }, texts: {}, at: '' }))
  try {
    assert.doesNotThrow(() => store.openDemo())
    assert.equal(data.has('trustory.approval.v1'), false) // the unusable approval is dropped so the next load is clean
  } finally {
    loadCase(DEMO_DOC)
  }
})

test('bug: Reset demo keeps drafts of real cases', async () => {
  const data = fakeBrowser()
  const store = await import('./store.ts')
  data.set('trustory.reviews.v1', '{}')
  data.set(`trustory.draft.${DEMO_DOC.id}.st7`, '{}')
  data.set('trustory.draft.TS-REAL-0001.st1', '{"kept":[]}')
  store.resetDemo()
  assert.deepEqual([...data.keys()], ['trustory.draft.TS-REAL-0001.st1'])
})

test('bug: approving a real case keeps the draft until the save is confirmed', async () => {
  const data = fakeBrowser()
  const store = await import('./store.ts')
  const doc = { ...structuredClone(DEMO_DOC), id: 'TS-REAL-0002', version: 1 }
  const realFetch = globalThis.fetch
  let failSaves = true
  globalThis.fetch = (async (_url: string, init?: RequestInit) =>
    init?.method === 'PUT'
      ? new Response(JSON.stringify(failSaves ? { detail: 'disk full' } : { ...doc, version: 2 }), { status: failSaves ? 500 : 200 })
      : new Response(JSON.stringify(doc), { status: 200 })) as typeof fetch
  try {
    await store.openRemote('TS-REAL-0002')
    const p = PENDING_LIST[0]
    data.set(store.draftKey(p.statement.id), '{"kept":[]}')
    await store.approveTranscript({ mapping: p.suggested, texts: {}, at: '' }, p)
    assert.ok(data.has(store.draftKey(p.statement.id)), 'draft kept while the save failed')
    failSaves = false
    await store.retrySave()
    assert.ok(!data.has(store.draftKey(p.statement.id)), 'draft cleared once saved')
  } finally {
    globalThis.fetch = realFetch
    loadCase(DEMO_DOC)
  }
})

test('bug: an AI-made lead remembers which model made it', () => {
  const base = { ...PENDING.claims![0], subject: 'dana', place: 'Rapid Fuel', time: undefined }
  const v = { relation: 'CONTRADICTS' as const, conflict_type: 'LOCATION' as const, confidence: 'HIGH' as const, rationale: 'r', alternative_reconciliation: '' }
  const f = toFinding({ ...base, id: 'm1', statementId: 'st1' }, { ...base, id: 'm2', statementId: 'st3' }, v, 'us.amazon.nova-lite-v1:0', 1)!
  assert.equal(f.ai?.model, 'us.amazon.nova-lite-v1:0')
})

// ── QA pass 2026-12-03 (docs/qa/2026-12-03-qa-pass.md) ─────────────────────────────────────
import { placeKey, whoName } from './api.ts'

test('qa U4: one place however it is written', () => {
  assert.equal(placeKey("Mike's House"), placeKey("mike's  house"))
  assert.equal(placeKey('the Rapid Fuel'), placeKey('Rapid Fuel'))
  assert.notEqual(placeKey('Rapid Fuel'), placeKey("Mike's House"))
  CLAIMS.push({ ...CLAIMS[0], id: 'P1', statementId: 'st5', subject: 'rosa', place: 'the Rapid Fuel' })
  try {
    const m = buildCaseMap({})
    assert.ok(!m.places.some((p) => p.label === 'the Rapid Fuel'))
    assert.ok(m.places.find((p) => p.label === 'Rapid Fuel')!.claims.includes('P1'))
  } finally {
    CLAIMS.pop()
  }
})

test('qa U12: things read with a capital in lead rows', () => {
  assert.equal(whoName('people'), 'People')
  assert.equal(whoName('dana'), 'Dana Whitfield')
})

test('discard: a statement waiting for its check can be discarded, and the case is saved without it', async () => {
  const data = fakeBrowser()
  const store = await import('./store.ts')
  const doc = { ...structuredClone(DEMO_DOC), id: 'TS-REAL-0003', version: 1 }
  const realFetch = globalThis.fetch
  let saved: { doc: typeof doc } | null = null
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      saved = JSON.parse(String(init.body))
      return new Response(JSON.stringify({ ...doc, version: 2 }), { status: 200 })
    }
    return new Response(JSON.stringify(doc), { status: 200 })
  }) as typeof fetch
  try {
    await store.openRemote('TS-REAL-0003')
    const p = PENDING_LIST[0]
    data.set(store.draftKey(p.statement.id), '{"kept":[]}')
    await store.discardPending(p.statement.id)
    assert.equal(PENDING_LIST.length, 0)
    assert.equal(saved!.doc.pending.length, 0)
    assert.equal(saved!.doc.statements.length, DEMO_DOC.statements.length) // approved statements untouched
    assert.ok(!data.has(store.draftKey(p.statement.id)))
  } finally {
    globalThis.fetch = realFetch
    loadCase(DEMO_DOC)
  }
})

test('sha256 works where the browser offers no crypto.subtle (plain http on the network)', async () => {
  const { sha256Hex, sha256Js } = await import('./lib/sha256.ts')
  const { createHash } = await import('node:crypto')
  const enc = (s: string) => new TextEncoder().encode(s)
  assert.equal(sha256Js(enc('')), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  assert.equal(sha256Js(enc('abc')), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  const big = new Uint8Array(1_000_003).map((_, i) => (i * 31) % 256) // crosses many 64-byte blocks, odd length
  assert.equal(sha256Js(big), createHash('sha256').update(big).digest('hex'))
  assert.equal(await sha256Hex(enc('abc')), sha256Js(enc('abc'))) // same answer as the built-in path
})

test('a statement can be given its own name when added; otherwise it is numbered', () => {
  const base = { personId: 'lena', role: 'WITNESS' as const, kind: 'Interview' as const, sha256: 'a'.repeat(64), untimed: true, durationSec: 0,
    segments: [{ speaker: 'Lena', t: 0, text: 'I saw her around nine.' }] }
  assert.equal(newPending({ ...base, name: '  Night clerk at   Rapid Fuel ' }).statement.label, 'Night clerk at Rapid Fuel')
  assert.equal(newPending({ ...base, name: '   ' }).statement.label, `Interview ${STATEMENTS.filter((s) => s.label.startsWith('Interview')).length + PENDING_LIST.filter((p) => p.statement.label.startsWith('Interview')).length + 1}`)
  assert.equal(newPending({ ...base, name: 'x'.repeat(200) }).statement.label.length, 80)
})

// ── Folders, renaming and deleting statements ─────────────────────────────────────────────
import * as statements from './api.ts'
import { FOLDERS, LATEST_RUN } from './data/case.ts'

test('statements: folders hold statements; renaming a folder moves its statements, deleting it unfiles them', () => {
  try {
    assert.equal(statements.addFolder('  Witnesses  '), 'Witnesses')
    assert.equal(statements.addFolder('witnesses'), 'Witnesses') // one folder whatever the capitals
    statements.moveToFolder('st1', 'Witnesses')
    statements.moveToFolder('st4', 'Night shift') // a new name makes the folder
    assert.deepEqual([...FOLDERS], ['Witnesses', 'Night shift'])
    statements.renameFolder('Witnesses', 'Neighbours')
    assert.equal(STATEMENTS.find((s) => s.id === 'st1')!.folder, 'Neighbours')
    statements.removeFolder('Neighbours')
    assert.equal(STATEMENTS.find((s) => s.id === 'st1')!.folder, undefined)
    assert.deepEqual([...FOLDERS], ['Night shift'])
    assert.deepEqual(currentDoc({}, 1).folders, ['Night shift']) // saved with the case
  } finally {
    loadCase(DEMO_DOC)
  }
})

test('statements: rename an approved or a waiting statement; a blank name is refused', () => {
  try {
    assert.equal(statements.renameStatement('st3', '  Dana,   first interview '), true)
    assert.equal(STATEMENTS.find((s) => s.id === 'st3')!.label, 'Dana, first interview')
    assert.equal(statements.renameStatement('st7', 'Night clerk'), true)
    assert.equal(PENDING_LIST[0].statement.label, 'Night clerk')
    assert.equal(statements.renameStatement('st3', '   '), false)
    assert.equal(STATEMENTS.find((s) => s.id === 'st3')!.label, 'Dana, first interview')
  } finally {
    loadCase(DEMO_DOC)
  }
})

test('statements: deleting one removes its claims and every lead built on them, and nothing dangles', () => {
  try {
    const impact = statements.deleteImpact('st5')
    assert.deepEqual(impact, { claims: 3, leads: ['F1', 'F4', 'C2'] })
    const removed = statements.deleteStatement('st5')
    assert.deepEqual(removed.sort(), ['C2', 'F1', 'F4'])
    assert.ok(!STATEMENTS.some((s) => s.id === 'st5'))
    assert.ok(!CLAIMS.some((c) => c.statementId === 'st5'))
    assert.ok(!FINDINGS.some((f) => ['F1', 'F4', 'C2'].includes(f.id)))
    for (const id of [...LATEST_RUN.newClaims, ...LATEST_RUN.newlyCorroborated]) assert.ok(CLAIMS.some((c) => c.id === id), id)
    for (const id of [...LATEST_RUN.newConflicts, ...LATEST_RUN.newTimelineConflicts]) assert.ok(FINDINGS.some((f) => f.id === id), id)
    assert.doesNotThrow(() => buildCaseMap({}))
    statements.deleteStatement('st7') // a waiting one goes too
    assert.equal(PENDING_LIST.length, 0)
  } finally {
    loadCase(DEMO_DOC)
  }
})

test('bug: a thing named with its place ("the van outside walmart") is paired with the same thing named alone ("the van")', () => {
  const base = { ...PENDING.claims![0], subject: null, place: 'outside walmart', time: undefined }
  const blue = { ...base, id: 'v1', statementId: 'st1', about: 'the van', quote: 'It was blue' }
  const yellow = { ...base, id: 'v2', statementId: 'st2', about: 'the van outside walmart', quote: 'It was yellow' }
  assert.equal(candidates([yellow], [blue]).length, 1)
  assert.equal(candidates([{ ...yellow, about: 'the car outside walmart' }], [blue]).length, 0)
})
