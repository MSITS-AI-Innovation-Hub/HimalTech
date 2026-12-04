// The open case and the reviewer's decisions. The demo case lives in this browser (localStorage);
// cases you create live in services/api and every change is saved back to it.
import { useSyncExternalStore } from 'react'
import { CASE, DEMO_DOC, PEOPLE, PENDING, PENDING_LIST, type CaseDoc, type PendingStatement, type Person } from './data/case.ts'
import { addFolder as addFolderTo, commitApproval, currentDoc, deleteStatement as deleteFrom, loadCase, moveToFolder as moveTo, pendingOf, removeFolder as removeFrom, renameFolder as renameIn, renameStatement as renameIn2, type Approval, type Review, type Reviews } from './api.ts'

type SaveState = 'idle' | 'saving' | 'error' | 'conflict'
interface State { caseId: string | null; demo: boolean; reviews: Reviews; save: SaveState; saveError?: string; rev: number }

let state: State = { caseId: null, demo: true, reviews: {}, save: 'idle', rev: 0 }
let version = 0
const subs = new Set<() => void>()
const emit = (patch: Partial<State> = {}) => {
  state = { ...state, ...patch, rev: state.rev + 1 } // new snapshot so every screen re-reads the case
  subs.forEach((f) => f())
}
const subscribe = (cb: () => void) => (subs.add(cb), () => void subs.delete(cb))
export const useCase = () => useSyncExternalStore(subscribe, () => state)
export const useReviews = () => useCase().reviews

const DEMO_REVIEWS = 'trustory.reviews.v1'
const DEMO_APPROVAL = 'trustory.approval.v1'

export function openDemo() {
  loadCase(DEMO_DOC)
  const saved = localStorage.getItem(DEMO_APPROVAL)
  try {
    if (saved) commitApproval(JSON.parse(saved), pendingOf(PENDING.statement.id))
  } catch { // an approval this demo can't replay (older versions saved other statements here): start clean
    localStorage.removeItem(DEMO_APPROVAL)
    loadCase(DEMO_DOC)
  }
  emit({ caseId: CASE.id, demo: true, reviews: JSON.parse(localStorage.getItem(DEMO_REVIEWS) ?? '{}'), save: 'idle' })
}

async function json<T>(r: Response): Promise<T> {
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(body.detail ?? `The case service answered ${r.status}.`), { status: r.status })
  return body as T
}

export async function openRemote(id: string) {
  let r: Response
  try {
    r = await fetch(`/api/v1/cases/${encodeURIComponent(id)}`)
  } catch {
    throw new Error('The case service is not running. Start it with `npm run api`.')
  }
  const doc = await json<CaseDoc>(r)
  loadCase(doc)
  version = doc.version
  emit({ caseId: doc.id, demo: false, reviews: (doc.reviews ?? {}) as Reviews, save: 'idle', saveError: undefined })
}

export const createCase = async (body: { title: string; date: string; start: string; end: string; people: string[] }) =>
  json<CaseDoc>(await fetch('/api/v1/cases', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))

// Saves run one after another, each based on the version the previous save returned (§11.1).
// A failed save keeps everything in memory and offers a retry; a conflict never overwrites someone else's change.
let queue: Promise<void> = Promise.resolve()
// Drafts of approved statements, cleared only once the approval is saved, so a failed save loses nothing.
const draftsToClear = new Set<string>()
const saved = () => {
  for (const k of draftsToClear) localStorage.removeItem(k)
  draftsToClear.clear()
}
function persist(): Promise<void> {
  if (state.demo) {
    localStorage.setItem(DEMO_REVIEWS, JSON.stringify(state.reviews))
    saved()
    return Promise.resolve()
  }
  const caseId = state.caseId!
  queue = queue.then(async () => {
    if (state.caseId !== caseId || state.save === 'conflict') return
    emit({ save: 'saving' })
    try {
      const r = await fetch(`/api/v1/cases/${encodeURIComponent(caseId)}`, {
        method: 'PUT', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ version, doc: currentDoc(state.reviews, version) }),
      })
      const doc = await json<CaseDoc>(r)
      if (state.caseId !== caseId) return // another case opened meanwhile; its version and save state are its own
      version = doc.version
      saved()
      emit({ save: 'idle', saveError: undefined })
    } catch (e) {
      if (state.caseId !== caseId) return
      const conflict = (e as { status?: number }).status === 409
      emit({ save: conflict ? 'conflict' : 'error', saveError: e instanceof Error ? e.message : String(e) })
    }
  })
  return queue
}
export const retrySave = () => persist()

const setReviews = (next: Reviews) => {
  emit({ reviews: next })
  void persist()
}
// Returns the previous review so the caller can offer Undo.
export const saveReview = (findingId: string, r: Review) => {
  const prev = state.reviews[findingId]
  setReviews({ ...state.reviews, [findingId]: r })
  return prev
}
export const restoreReview = (findingId: string, prev: Review | undefined) => {
  const { [findingId]: _, ...rest } = state.reviews
  setReviews(prev ? { ...rest, [findingId]: prev } : rest)
}

export const draftKey = (sid: string) => `trustory.draft.${CASE.id}.${sid}`

export function approveTranscript(a: Approval, p: PendingStatement) {
  // The demo replays only its own Interview 7 on reload; other statements added to the demo aren't kept.
  if (state.demo && p.statement.id === PENDING.statement.id) localStorage.setItem(DEMO_APPROVAL, JSON.stringify(a))
  draftsToClear.add(draftKey(p.statement.id))
  commitApproval(a, p)
  emit()
  return persist()
}

// Throws away a statement still waiting for its check: its draft goes, and it is never analysed. Approved
// statements can't be discarded, and an uploaded recording or document stays stored (files are write-once).
export function discardPending(sid: string) {
  const i = PENDING_LIST.findIndex((p) => p.statement.id === sid)
  if (i < 0) return Promise.resolve()
  PENDING_LIST.splice(i, 1)
  localStorage.removeItem(draftKey(sid))
  emit()
  return persist()
}

// Statements tab: folders, renaming and deleting. Each change is saved with the case.
const change = (apply: () => unknown) => {
  apply()
  emit()
  return persist()
}
export const addFolder = (name: string) => change(() => addFolderTo(name))
export const moveToFolder = (sid: string, folder: string | null) => change(() => moveTo(sid, folder))
export const renameFolder = (from: string, to: string) => change(() => renameIn(from, to))
export const removeFolder = (name: string) => change(() => removeFrom(name))
export const renameStatement = (sid: string, name: string) => change(() => renameIn2(sid, name))
// The leads it took with it lose their decisions too, and any draft of its transcript check goes.
export function deleteStatement(sid: string) {
  const gone = new Set(deleteFrom(sid))
  localStorage.removeItem(draftKey(sid))
  emit({ reviews: Object.fromEntries(Object.entries(state.reviews).filter(([id]) => !gone.has(id))) })
  return persist()
}

// Someone involved in the case, so claims that name them can be matched and compared.
export function addPerson(name: string) {
  const clean = name.trim()
  if (!clean || PEOPLE.some((p) => p.name.toLowerCase() === clean.toLowerCase())) return
  PEOPLE.push({ id: `${clean.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.random().toString(36).slice(2, 5)}`, name: clean })
  emit()
  return persist()
}

// A new statement waiting for its transcript check; `person` is added to the roster if they are new.
export function addPending(p: PendingStatement, person?: Person) {
  if (person && !PEOPLE.some((x) => x.id === person.id)) PEOPLE.push(person)
  PENDING_LIST.push(p)
  emit()
  return persist()
}

// Demo only: clears the demo's decisions, approval and drafts (never another case's drafts), then reloads.
export const resetDemo = () => {
  const demoDraft = `trustory.draft.${DEMO_DOC.id}.`
  for (const k of Object.keys(localStorage)) if (k === DEMO_REVIEWS || k === DEMO_APPROVAL || k.startsWith(demoDraft)) localStorage.removeItem(k)
  location.reload()
}

// Which quotes the reviewer has opened this session ("F1:A"), so leaving to play the audio doesn't reset the gate.
export const checked = new Set<string>()
