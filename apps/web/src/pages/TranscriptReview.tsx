import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { LATEST_RUN, PEOPLE, STATEMENTS, type PendingStatement, type RiskToken } from '../data/case.ts'
import { finding, mappingProblem, pendingOf, person, statement, type SpeakerMap, type SpeakerRole } from '../api.ts'
import { BASE, Media, stamp } from '../components.tsx'
import { CATEGORY } from '../lib/language.ts'
import { mmss } from '../lib/format.ts'
import { approveTranscript, discardPending, draftKey, useReviews } from '../store.ts'
import { aiHealth, analyzeWithAi, modelName, type AiHealth } from '../ai.ts'

const ROLES: [SpeakerRole, string][] = [['INVESTIGATOR', 'Investigator'], ['WITNESS', 'Witness'], ['SUBJECT', 'Subject']]
const STEPS = ['Reading claims from the approved transcript', 'Matching people and places to the case', 'Checking against the other statements']
type Run = { step: number; note?: string } | { error: string } | null

interface Draft { mapping: SpeakerMap; confirmed: boolean; texts: Record<string, string>; kept: string[] }

export function TranscriptReview() {
  const { sid = '' } = useParams()
  useReviews() // re-render after approval
  const [approvedBy, setApprovedBy] = useState<'demo' | 'ai' | null>(null)
  const p = pendingOf(sid)
  // A discarded statement is neither waiting nor approved: show nothing while the page leaves.
  if (!p && !STATEMENTS.some((x) => x.id === sid)) return approvedBy ? null : <Navigate to={`${BASE}/statements`} replace />
  if (!p) return <Result sid={sid} animate={approvedBy === 'demo'} />
  return <Review key={sid} p={p} onApproved={setApprovedBy} />
}

function Review({ p, onApproved }: { p: PendingStatement; onApproved: (by: 'demo' | 'ai') => void }) {
  const ST = p.statement
  const navigate = useNavigate()
  const discard = async () => {
    if (!confirm(`Discard ${ST.label}?\n\nIt won't be analysed, and your checks on it are thrown away. This can't be undone.${ST.media ? '\nThe original recording stays stored as evidence.' : ''}`)) return
    navigate(`${BASE}/statements`) // leave first: this page has nothing to show once the statement is gone
    await discardPending(ST.id)
  }
  const SPEAKERS = [...new Set(ST.segments.map((s) => s.speaker))]
  const speakerLabel = (spk: string) => (ST.untimed ? spk : `Speaker ${SPEAKERS.indexOf(spk) + 1}`)
  const key = draftKey(ST.id)
  const [draft, setDraft] = useState<Draft>(() => ({
    mapping: structuredClone(p.suggested), confirmed: false, texts: {}, kept: [], ...JSON.parse(localStorage.getItem(key) ?? '{}'),
  }))
  const [editing, setEditing] = useState<string | null>(null)
  const audio = useRef<HTMLMediaElement>(null)
  const hear = (t: number) => {
    if (!audio.current) return
    audio.current.currentTime = Math.max(0, t - 1)
    audio.current.play().catch(() => {}) // a missing or unplayable file just doesn't play
  }
  const hasPrewritten = !!p.claims
  // undefined = still checking; null = AI service not running
  const [health, setHealth] = useState<AiHealth | null | undefined>(undefined)
  const [run, setRun] = useState<Run>(null)
  useEffect(() => void aiHealth().then(setHealth), [])
  const aiReady = !!health?.auth.ready
  useEffect(() => localStorage.setItem(key, JSON.stringify(draft)), [draft, key])

  const update = (fn: (d: Draft) => Draft) => setDraft((d) => fn(structuredClone(d)))
  const text = (segId: string) => draft.texts[segId] ?? ST.segments.find((s) => s.id === segId)!.text
  const setText = (segId: string, value: string) => update((d) => ({ ...d, texts: { ...d.texts, [segId]: value } }))
  const nameOf = (spk: string) => {
    const m = draft.mapping[spk]
    return m.role === 'INVESTIGATOR' ? 'Investigator' : m.person ? person(m.person).name : speakerLabel(spk)
  }
  // A word is checked once it was corrected, explicitly kept, or edited away by hand.
  const resolution = (t: RiskToken) =>
    draft.kept.includes(t.id) ? 'kept' : !text(t.segmentId).includes(t.heard) ? 'fixed' : null
  const open = p.tokens.filter((t) => !resolution(t))
  const problem = mappingProblem(draft.mapping)
  const changes = ST.segments.filter((s) => text(s.id) !== s.text)
  const canApprove = draft.confirmed && open.length === 0

  const texts = () => Object.fromEntries(changes.map((s) => [s.id, text(s.id)]))
  const finish = (ai?: Parameters<typeof approveTranscript>[0]['ai']) => {
    window.scrollTo(0, 0)
    onApproved(ai ? 'ai' : 'demo') // the AI path already showed its real progress
    void approveTranscript({ mapping: draft.mapping, texts: texts(), at: new Date().toISOString(), ai }, p)
  }
  const inFlight = useRef(false) // a double click must not pay for the analysis twice
  const approve = async (useDemo = false) => {
    if (inFlight.current) return
    if (useDemo || !aiReady) return hasPrewritten ? finish() : undefined
    inFlight.current = true
    setRun({ step: 0 })
    try {
      finish(await analyzeWithAi(p, draft.mapping, texts(), (step, note) => setRun({ step, note })))
    } catch (e) {
      // Nothing is saved on failure: the draft stays, so the analyst can retry or fall back.
      setRun({ error: e instanceof Error ? e.message : String(e) })
      inFlight.current = false
    }
  }
  const running = run !== null && 'step' in run

  return (
    <div className="page review">
      <Link to={`${BASE}/statements`}>← Statements</Link>
      <h1>Check transcript: {ST.label}</h1>
      <p className="muted">
        Added {p.uploaded} · {ST.untimed ? 'typed or written text' : `${mmss(ST.durationSec)} recording · machine transcript v1`}.
        Nothing from this statement is analyzed until you approve it.
      </p>

      <ol className="stepper" aria-label="Progress">
        <li className={draft.confirmed ? 'done' : 'current'} aria-current={!draft.confirmed ? 'step' : undefined}>
          <span aria-hidden="true">{draft.confirmed ? '✓' : '1'}</span> Who is speaking
        </li>
        <li className={!draft.confirmed ? '' : open.length ? 'current' : 'done'} aria-current={draft.confirmed && open.length ? 'step' : undefined}>
          <span aria-hidden="true">{draft.confirmed && !open.length ? '✓' : '2'}</span> {p.tokens.length ? `Uncertain words (${p.tokens.length - open.length}/${p.tokens.length})` : 'Read it over'}
        </li>
        <li className={canApprove ? 'current' : ''} aria-current={canApprove ? 'step' : undefined}>
          <span aria-hidden="true">3</span> Approve
        </li>
      </ol>

      {/* Step 1: speaker mapping */}
      <section className="card" aria-labelledby="spk-title">
        <div className="card-head">
          <h2 id="spk-title">1. Who is speaking?</h2>
          {draft.confirmed && <button type="button" className="link" onClick={() => update((d) => ({ ...d, confirmed: false }))}>Change</button>}
        </div>
        {draft.confirmed ? (
          <p>{SPEAKERS.length === 1 && ST.untimed ? `Written by ${nameOf(SPEAKERS[0])}` : SPEAKERS.map((spk) => `${speakerLabel(spk)} = ${nameOf(spk)}`).join(' · ')}</p>
        ) : (
          <>
            <p className="muted small">
              {ST.untimed ? `We found ${SPEAKERS.length} ${SPEAKERS.length === 1 ? 'speaker' : 'speakers'} in the text.` : `The recording was split into ${SPEAKERS.length} voices.`}{' '}
              We pre-filled our best guess; check the sample lines and confirm.
            </p>
            <div className="speakers">
              {SPEAKERS.map((spk) => {
                const m = draft.mapping[spk]
                const suggested = p.suggested[spk]
                const isSuggested = m.role === suggested.role && m.person === suggested.person
                return (
                  <fieldset key={spk} className="speaker-card">
                    <legend>{speakerLabel(spk)} {isSuggested && <span className="chip info">Suggested</span>}</legend>
                    <ul className="samples">
                      {ST.segments.filter((s) => s.speaker === spk).sort((x, y) => text(y.id).length - text(x.id).length).slice(0, 2).sort((x, y) => x.t - y.t).map((s) => (
                        <li key={s.id}><span className="ts">{stamp(ST, s)}</span> “{text(s.id)}”</li>
                      ))}
                    </ul>
                    <div className="row">
                      <label>
                        Role
                        <select value={m.role} onChange={(e) => update((d) => {
                          const role = e.target.value as SpeakerRole
                          d.mapping[spk] = { role, person: role === 'INVESTIGATOR' ? '' : d.mapping[spk].person }
                          return d
                        })}>
                          {ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                      </label>
                      {m.role !== 'INVESTIGATOR' && (
                        <label>
                          Person
                          <select value={m.person} onChange={(e) => update((d) => ((d.mapping[spk].person = e.target.value), d))}>
                            <option value="">Choose…</option>
                            {PEOPLE.map((x) => (
                              <option key={x.id} value={x.id}>{x.name}{x.id === p.declaredInterviewee ? ' (named when added)' : ''}</option>
                            ))}
                          </select>
                        </label>
                      )}
                    </div>
                  </fieldset>
                )
              })}
            </div>
            {problem && <p className="hint" role="alert">{problem}</p>}
            <button type="button" className="btn primary" disabled={!!problem} onClick={() => update((d) => ({ ...d, confirmed: true }))}>
              Confirm speakers
            </button>
          </>
        )}
      </section>

      {/* Step 2: risk-word queue next to the editable transcript */}
      {draft.confirmed && (
        <div className="review-grid">
          <section className="card" aria-labelledby="queue-title">
            <h2 id="queue-title">2. Words to check</h2>
            <p className="muted small">
              {p.tokens.length === 0
                ? 'Nothing to check: there were no machine guesses in this text. Read it over and fix anything with Edit.'
                : <>The machine was unsure about these. Times, names and “not” change what a claim means, so each needs your call.
                  {ST.media ? ' Use “hear it” to play the moment.' : ' (Demo: no audio file attached.)'}</>}
            </p>
            {ST.media && <Media media={ST.media} ref={audio} controls preload="metadata" className="review-audio" />}
            <ul className="queue">
              {p.tokens.map((t) => {
                const res = resolution(t)
                const seg = ST.segments.find((s) => s.id === t.segmentId)!
                return (
                  <li key={t.id} className={res ? 'resolved' : ''}>
                    <div className="queue-head">
                      <span className="chip warn">{t.kind}</span>
                      <span className="muted small">{t.confidence > 0 ? `${Math.round(t.confidence * 100)}% sure` : 'Two readings disagree'} · {stamp(ST, seg)} · {nameOf(seg.speaker)}</span>
                      {ST.media && <button type="button" className="link small" onClick={() => hear(seg.t)} aria-label={`Hear “${t.heard}” at ${mmss(seg.t)}`}>hear it</button>}
                      {res && <span className="chip status status-done">{res === 'kept' ? 'Kept as heard' : 'Corrected'}</span>}
                    </div>
                    <p className="queue-line">“{text(seg.id)}”</p>
                    {res ? (
                      <button type="button" className="link small" onClick={() => update((d) => {
                        d.kept = d.kept.filter((k) => k !== t.id)
                        if (res === 'fixed' && d.texts[seg.id] !== undefined) {
                          const opt = t.options.find((o) => d.texts[seg.id].includes(o))
                          if (opt) d.texts[seg.id] = d.texts[seg.id].replace(opt, t.heard)
                          if (d.texts[seg.id] === seg.text) delete d.texts[seg.id]
                        }
                        return d
                      })}>Change</button>
                    ) : (
                      <div className="row">
                        {t.options.map((o) => (
                          <button key={o} type="button" className="btn primary" onClick={() => setText(seg.id, text(seg.id).replace(t.heard, o))}>
                            Use “{o}”
                          </button>
                        ))}
                        <button type="button" className="btn" onClick={() => update((d) => ({ ...d, kept: [...d.kept, t.id] }))}>
                          Keep “{t.heard}”
                        </button>
                        <button type="button" className="btn" onClick={() => {
                          setEditing(seg.id)
                          setTimeout(() => document.getElementById(`rev-${seg.id}`)?.scrollIntoView({ block: 'center' }))
                        }}>Type it…</button>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </section>

          <section className="card" aria-labelledby="tx-title">
            <h2 id="tx-title">Transcript</h2>
            <p className="muted small">{p.tokens.length ? 'Uncertain words are highlighted. Fix anything else with Edit; ' : 'Fix anything with Edit; '}your changes become version 2.</p>
            <ol className="transcript compact">
              {ST.segments.map((s) => {
                const value = text(s.id)
                const risky = p.tokens.filter((t) => t.segmentId === s.id && !resolution(t))
                return (
                  <li key={s.id} id={`rev-${s.id}`} className={s.speaker && draft.mapping[s.speaker].role === 'INVESTIGATOR' ? 'inv' : ''}>
                    <span className="ts">{stamp(ST, s)}</span>
                    <span className="speaker">{nameOf(s.speaker)}</span>
                    {editing === s.id ? (
                      <EditBox initial={value} onCancel={() => setEditing(null)} onSave={(v) => { setText(s.id, v); setEditing(null) }} />
                    ) : (
                      <p>
                        {highlight(value, risky.map((t) => t.heard))}
                        {value !== s.text && <span className="new-tag edited">Edited</span>}{' '}
                        <button type="button" className="link small" onClick={() => setEditing(s.id)} aria-label={`Edit line at ${stamp(ST, s)}`}>Edit</button>
                      </p>
                    )}
                  </li>
                )
              })}
            </ol>
          </section>
        </div>
      )}

      {/* Step 3: approve */}
      {draft.confirmed && (
        <section className="card approve" aria-labelledby="approve-title">
          <h2 id="approve-title">3. Approve</h2>
          {changes.length > 0 ? (
            <>
              <p>{changes.length} {changes.length === 1 ? 'line' : 'lines'} changed from the machine transcript:</p>
              <ul className="diff">
                {changes.map((s) => (
                  <li key={s.id}>
                    <span className="ts">{stamp(ST, s)}</span> <del>{s.text}</del> <ins>{text(s.id)}</ins>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="muted">{ST.untimed ? 'No changes: the text will be approved as written.' : 'No changes: the machine transcript will be approved as is.'}</p>
          )}
          <p className="small ai-line" role="status">
            {health === undefined ? 'Checking the AI service…'
              : aiReady ? <>Analysis runs on <strong>{modelName(health!.model)}</strong> via Amazon Bedrock ({health!.region}, login: {health!.auth.mode}).</>
              : !hasPrewritten ? <>Approving needs the AI service with a working AWS login, because the model reads the claims.
                  {health ? ` The service is running but the AWS login isn't ready (${health.auth.reason ?? health.auth.mode}).` : ' The service isn’t reachable.'} Your checks are kept until then. <Link to="/cases#aws">Connect AWS</Link></>
              : health ? <>The AI service is running but has no working AWS login ({health.auth.reason ?? health.auth.mode}). Approving will use this demo's pre-written claims.</>
              : <>The AI service isn't running, so approving will use this demo's pre-written claims. Start the app with <code>npm run dev</code>.</>}
          </p>
          <button type="button" className="btn primary big" disabled={!canApprove || running || (!aiReady && !hasPrewritten)} onClick={() => approve()}>
            {running ? 'Analyzing…' : `Approve and analyze ${ST.label}`}
          </button>
          {!canApprove && <p className="gate">Check the {open.length} remaining {open.length === 1 ? 'word' : 'words'} first.</p>}
          {running && (
            <ol className="pipeline" aria-live="polite">
              {STEPS.map((label, i) => (
                <li key={label} className={i < run.step ? 'done' : i === run.step ? 'current' : ''}>
                  {label}
                  {i === run.step && run.note ? ` (${run.note})` : ''}
                </li>
              ))}
            </ol>
          )}
          {run && 'error' in run && (
            <div className="warn-note" role="alert">
              <p><strong>The AI analysis didn't finish.</strong> Nothing was saved; your corrections are still here.</p>
              <p className="small mono">{run.error}</p>
              <div className="row">
                <button type="button" className="btn primary" onClick={() => approve()}>Try again</button>
                {hasPrewritten && <button type="button" className="btn" onClick={() => approve(true)}>Use the demo's pre-written claims</button>}
              </div>
            </div>
          )}
        </section>
      )}
      <p className="discard-row">
        <button type="button" className="btn quiet" onClick={discard}>Discard this statement…</button>
        <span className="meta">If it was added by mistake. Only statements still waiting for a check can be discarded.</span>
      </p>
    </div>
  )
}

function highlight(text: string, words: string[]): React.ReactNode {
  const hit = words.find((w) => text.includes(w))
  if (!hit) return text
  const i = text.indexOf(hit)
  return <>{text.slice(0, i)}<mark className="risk">{hit}</mark>{highlight(text.slice(i + hit.length), words)}</>
}

function EditBox({ initial, onSave, onCancel }: { initial: string; onSave: (v: string) => void; onCancel: () => void }) {
  const [v, setV] = useState(initial)
  return (
    <div className="edit-box">
      <textarea autoFocus rows={2} value={v} onChange={(e) => setV(e.target.value)} aria-label="Line text"
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel()
          if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), v.trim() && onSave(v.trim()))
        }} />
      <div className="row">
        <button type="button" className="btn primary" disabled={!v.trim()} onClick={() => onSave(v.trim())}>Save line</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}

// After approval: a short run-through of the analysis, then what it found.
function Result({ sid, animate }: { sid: string; animate: boolean }) {
  const [step, setStep] = useState(animate ? 0 : STEPS.length)
  useEffect(() => {
    if (step >= STEPS.length) return
    const t = setTimeout(() => setStep(step + 1), 900)
    return () => clearTimeout(t)
  }, [step])
  const done = step >= STEPS.length
  const st = statement(sid)
  const mine = LATEST_RUN.trigger === sid // after a later approval, the latest run is someone else's
  const firstLead = mine ? LATEST_RUN.newConflicts[0] : undefined

  return (
    <div className="page review">
      <h1>{st.label} approved</h1>
      <ol className="pipeline" aria-live="polite">
        {STEPS.map((s, i) => (
          <li key={s} className={i < step ? 'done' : i === step ? 'current' : ''}>
            {s}
          </li>
        ))}
      </ol>
      {done && (
        <section className="card done" role="status">
          <h2>{st.label} is now part of the case</h2>
          {mine && <ul className="changes">
            <li><strong>{LATEST_RUN.newClaims.length}</strong> new claims</li>
            <li><strong>{LATEST_RUN.newConflicts.length}</strong> new potential {LATEST_RUN.newConflicts.length === 1 ? 'conflict' : 'conflicts'}
              {firstLead && <>: <Link to={`${BASE}/findings/${firstLead}`}>{CATEGORY[finding(firstLead).category]}</Link></>}
            </li>
            <li><strong>{LATEST_RUN.newlyCorroborated.length}</strong> existing {LATEST_RUN.newlyCorroborated.length === 1 ? 'claim' : 'claims'} now corroborated</li>
          </ul>}
          {mine && <p className="muted small">
            {LATEST_RUN.by ? `Claims and checks by ${modelName(LATEST_RUN.by)} on Amazon Bedrock.` : "Claims are this demo's pre-written ones (the AI service wasn't used)."}
          </p>}
          {mine && LATEST_RUN.withheld > 0 && (
            <p className="warn-note">
              {LATEST_RUN.withheld} {LATEST_RUN.withheld === 1 ? 'claim was' : 'claims were'} left out because the quote isn't word for word in an interviewee's line of the approved transcript.
              If a word was misheard, use “Reset demo” at the bottom of the page and check it again.
            </p>
          )}
          <div className="row">
            {firstLead && <Link className="btn primary" to={`${BASE}/findings/${firstLead}`}>Review the new lead →</Link>}
            <Link className="btn" to={BASE}>See what changed</Link>
            <Link className="btn" to={`${BASE}/statements/${st.id}`}>Read {st.label}</Link>
          </div>
        </section>
      )}
    </div>
  )
}
