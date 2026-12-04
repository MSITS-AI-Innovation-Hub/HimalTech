import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { PENDING_LIST, type PendingStatement } from '../data/case.ts'
import { BASE, mappingProblem, type SpeakerMap } from '../api.ts'
import { aiHealth, analyzeWithAi, type AiHealth } from '../ai.ts'
import { approveTranscript, draftKey, useReviews } from '../store.ts'

const STEP = ['Reading claims', 'Matching people and things', 'Checking against the other statements']

// What the analyst already decided on the check screen (speakers, edits, kept words), if anything.
function choices(p: PendingStatement): { mapping: SpeakerMap; texts: Record<string, string>; kept: string[] } {
  const d = JSON.parse(localStorage.getItem(draftKey(p.statement.id)) ?? 'null')
  return { mapping: d?.mapping ?? p.suggested, texts: d?.texts ?? {}, kept: d?.kept ?? [] }
}
const text = (p: PendingStatement, texts: Record<string, string>, segId: string) =>
  texts[segId] ?? p.statement.segments.find((s) => s.id === segId)!.text
const openWords = (p: PendingStatement) => {
  const c = choices(p)
  return p.tokens.filter((t) => !c.kept.includes(t.id) && text(p, c.texts, t.segmentId).includes(t.heard)).length
}

// One click approves every statement waiting for a check, as it stands, then reads and compares each in turn.
export function ApproveAll({ min = 1 }: { min?: number }) {
  useReviews() // re-render as statements are approved
  const [health, setHealth] = useState<AiHealth | null | undefined>(undefined)
  const [run, setRun] = useState<{ i: number; total: number; label: string; step: string } | null>(null)
  const [result, setResult] = useState('')
  const [error, setError] = useState('')
  useEffect(() => void aiHealth().then(setHealth), [])

  const waiting = PENDING_LIST.length
  if (waiting < min && !run && !result && !error) return null // stays while running, so progress and errors show
  const aiReady = !!health?.auth.ready
  const unchecked = PENDING_LIST.reduce((n, p) => n + openWords(p), 0)

  const running = useRef(false) // one run at a time, however many clicks
  const approveAll = async () => {
    if (running.current) return
    const ok = confirm(
      (waiting === 1 ? `Approve ${PENDING_LIST[0].statement.label} as it is?\n\n` : `Approve all ${waiting} waiting statements as they are?\n\n`) +
      `• Suggested speakers are used, or the ones you already chose.\n` +
      (unchecked ? `• ${unchecked} uncertain ${unchecked === 1 ? 'word is' : 'words are'} kept as heard.\n` : '') +
      `• Each is then read by the AI and compared with the rest of the case.`)
    if (!ok) return
    running.current = true
    setError('')
    setResult('')
    const list = [...PENDING_LIST]
    let approved = 0
    let conflicts = 0
    const skipped: string[] = []
    for (const [i, p] of list.entries()) {
      const { mapping, texts } = choices(p)
      if (mappingProblem(mapping)) {
        skipped.push(`${p.statement.label} (choose who is speaking)`)
        continue
      }
      if (!aiReady && !p.claims) {
        skipped.push(`${p.statement.label} (AI not connected)`)
        continue
      }
      setRun({ i, total: list.length, label: p.statement.label, step: STEP[0] })
      try {
        const ai = aiReady ? await analyzeWithAi(p, mapping, texts, (s, note) => setRun({ i, total: list.length, label: p.statement.label, step: `${STEP[s]}${note ? ` (${note})` : ''}` })) : undefined
        await approveTranscript({ mapping, texts, at: new Date().toISOString(), ai }, p)
        approved++
        conflicts += (ai?.findings ?? p.findings ?? []).filter((f) => f.type === 'CONFLICT').length
      } catch (e) {
        setError(`${p.statement.label}: ${e instanceof Error ? e.message : String(e)} Nothing was lost; it and any after it are still waiting.`)
        break
      }
    }
    setRun(null)
    running.current = false
    setResult(`Approved ${approved} ${approved === 1 ? 'statement' : 'statements'}: ${conflicts} new potential ${conflicts === 1 ? 'conflict' : 'conflicts'}.` +
      (skipped.length ? ` Not approved: ${skipped.join(', ')}.` : ''))
  }

  return (
    <section className="card approve-all" aria-labelledby="approve-all-title" aria-live="polite">
      <div className="card-head">
        <div>
          <h2 id="approve-all-title">{waiting ? `${waiting} ${waiting === 1 ? 'statement' : 'statements'} waiting for a transcript check` : 'Statements approved'}</h2>
          {waiting > 0 && !run && (
            <p className="muted small">Check each one, or approve them all as they are{unchecked ? ` (${unchecked} uncertain ${unchecked === 1 ? 'word' : 'words'} kept as heard)` : ''}.</p>
          )}
        </div>
        {waiting > 0 && (
          <button type="button" className="btn primary" disabled={!!run || health === undefined} onClick={approveAll}>
            {run ? 'Approving…' : waiting === 1 ? 'Approve' : `Approve all ${waiting}`}
          </button>
        )}
      </div>
      {run && (
        <p className="busy" role="status"><span className="spinner" aria-hidden="true" /> {run.i + 1} of {run.total}: {run.label}, {run.step.toLowerCase()}…</p>
      )}
      {result && <p className="done-line">{result} <Link to={`${BASE}/findings`}>Review the leads →</Link></p>}
      {error && <p className="warn-note" role="alert">{error}</p>}
    </section>
  )
}
