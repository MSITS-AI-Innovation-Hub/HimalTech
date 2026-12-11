import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { PEOPLE, type Role, type Statement } from '../data/case.ts'
import { BASE, newPending, parseTurns } from '../api.ts'
import { mmss } from '../lib/format.ts'
import { sha256Hex } from '../lib/sha256.ts'
import { addPending, useCase } from '../store.ts'
import { aiHealth, type AiHealth } from '../ai.ts'

type Way = 'type' | 'document' | 'recording' | 'record'
type Media = NonNullable<Statement['media']>
interface Transcript { segments: { speaker: string; t: number; text: string }[]; tokens: { segment: number; heard: string; kind: 'Time' | 'Negation' | 'Name' | 'Word'; confidence: number; options?: string[] }[]; duration?: number }

const WAYS: [Way, string, string][] = [
  ['type', 'Type or paste', 'Notes, a written statement or a transcript'],
  ['document', 'Upload a document', '.docx, .pdf or .txt'],
  ['recording', 'Upload a recording', 'Audio or video file'],
  ['record', 'Record now', 'Use this computer’s microphone'],
]

const sha256 = sha256Hex // works on plain http too (lib/sha256.ts)

async function upload(file: Blob, name: string): Promise<Media> {
  const body = new FormData()
  body.append('file', file, name)
  const r = await fetch('/api/v1/files', { method: 'POST', body })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.detail ?? `Upload failed (${r.status}).`)
  return { sha256: j.sha256, type: j.type, name: j.name }
}

async function call<T>(path: string): Promise<T> {
  const r = await fetch(path, { method: 'POST' })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.detail ?? `The case service answered ${r.status}.`)
  return j
}

export function AddStatement() {
  const navigate = useNavigate()
  const [personId, setPersonId] = useState('')
  const [newName, setNewName] = useState('')
  const [role, setRole] = useState<Role>('WITNESS')
  const [way, setWay] = useState<Way>('type')
  const [text, setText] = useState('')
  const [media, setMedia] = useState<Media | null>(null)
  const [transcript, setTranscript] = useState<Transcript | null>(null)
  const [duration, setDuration] = useState(0)
  const [busy, setBusy] = useState('')
  const [label, setLabel] = useState('') // blank: numbered automatically ("Interview 3")
  const { demo } = useCase()
  const [error, setError] = useState('')
  const [health, setHealth] = useState<AiHealth | null>(null)
  useEffect(() => void aiHealth().then(setHealth), [])
  const speechReady = !!health?.speech?.ready
  const noSpeech = health && !speechReady && (
    <p className="warn-note small">
      Transcription isn't connected yet ({health.speech?.reason ?? 'no AWS login'}). <Link to="/cases#aws">Connect AWS</Link> first,
      or go ahead: the recording is kept and you can type its transcript.
    </p>
  )

  const name = personId === 'new' ? newName.trim() : PEOPLE.find((p) => p.id === personId)?.name ?? ''
  const parsed = parseTurns(text, name || 'Author')
  const hasContent = transcript ? transcript.segments.length > 0 : parsed.turns.length > 0
  const ready = !!name && hasContent && !busy

  // A recording or document is kept as evidence (write-once, by SHA-256) before anything is read from it.
  const fromDocument = async (file: File) => {
    setError(''); setTranscript(null)
    try {
      setBusy('Uploading…')
      const m = await upload(file, file.name)
      setBusy('Reading the text…')
      const { text } = await call<{ text: string }>(`/api/v1/files/${m.sha256}/text`)
      setMedia(null) // a document isn't playable; its text becomes the statement
      setText(text)
      setWay('type')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy('')
    }
  }

  const fromRecording = async (blob: Blob, fileName: string, seconds?: number) => {
    setError(''); setTranscript(null)
    try {
      setBusy('Uploading the recording…')
      const m = await upload(blob, fileName)
      setMedia(m)
      if (seconds) setDuration(seconds)
      setBusy('Transcribing on Amazon Bedrock… about 30 seconds for a 5-minute recording')
      const tr = await call<Transcript>(`/api/v1/files/${m.sha256}/transcribe`)
      if (tr.duration) setDuration(tr.duration)
      setTranscript(tr)
    } catch (e) {
      setError(`${e instanceof Error ? e.message : String(e)} The recording is kept; type or paste its transcript below.`)
      setWay('type')
    } finally {
      setBusy('')
    }
  }

  const submitting = useRef(false) // a double click must not add the statement twice
  const submit = async () => {
    if (!ready || submitting.current) return
    submitting.current = true
    setBusy('Saving…')
    setError('')
    try {
      const person = personId === 'new' ? { id: `${newName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Math.random().toString(36).slice(2, 5)}`, name: newName.trim() } : undefined
      const pid = person?.id ?? personId
      const timed = !!transcript
      const segments = timed ? transcript.segments : parsed.turns.map((t, i) => ({ speaker: t.speaker, t: i, text: t.text }))
      const p = newPending({
        personId: pid, role, kind: timed || parsed.labelled ? 'Interview' : 'Written statement',
        sha256: media?.sha256 ?? (await sha256(new TextEncoder().encode(text))),
        segments, untimed: !timed, media: media ?? undefined, tokens: transcript?.tokens,
        name: label,
        durationSec: timed ? Math.max(duration, (segments.at(-1)?.t ?? 0) + 10) : 0,
      })
      await addPending(p, person)
      navigate(`${BASE}/statements/${p.statement.id}/review`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy('')
      submitting.current = false
    }
  }

  return (
    <div className="page add-statement">
      <Link to={`${BASE}/statements`}>← Statements</Link>
      <h1>Add a statement</h1>
      <p className="muted">Nothing is analyzed until you've checked the transcript on the next screen.</p>
      {demo && <p className="warn-note">This is the demo case: a statement you add here is kept only until you reload the page. Start a case of your own to keep your work.</p>}

      <section className="card" aria-labelledby="who-title">
        <h2 id="who-title">1. Who gave it?</h2>
        <div className="row">
          <label>
            Person
            <select value={personId} onChange={(e) => setPersonId(e.target.value)}>
              <option value="">Choose…</option>
              {PEOPLE.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              <option value="new">Someone new…</option>
            </select>
          </label>
          {personId === 'new' && (
            <label>
              Full name
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Lena Ortiz" autoFocus />
            </label>
          )}
          <label className="grow">
            <span>Name this statement <span className="muted">(optional)</span></span>
            <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} placeholder="e.g. Night clerk, Rapid Fuel" />
          </label>
          <fieldset className="inline-choice">
            <legend>Role</legend>
            {(['WITNESS', 'SUBJECT'] as const).map((r) => (
              <label key={r}><input type="radio" name="role" checked={role === r} onChange={() => setRole(r)} /> {r === 'WITNESS' ? 'Witness' : 'Subject'}</label>
            ))}
          </fieldset>
        </div>
      </section>

      <section className="card" aria-labelledby="how-title">
        <h2 id="how-title">2. Add what they said</h2>
        <div className="ways" role="radiogroup" aria-labelledby="how-title">
          {WAYS.map(([w, label, hint]) => (
            <button key={w} type="button" role="radio" aria-checked={way === w} className={`way ${way === w ? 'on' : ''}`} onClick={() => { setWay(w); setError('') }}>
              <strong>{label}</strong>
              <span className="muted small">{hint}</span>
            </button>
          ))}
        </div>

        {way === 'type' && (
          <div className="way-body">
            {media && <p className="small">Recording attached: {media.name}. Type or paste its transcript.</p>}
            <label className="sr-only" htmlFor="statement-text">Statement text</label>
            <textarea id="statement-text" rows={12} value={text} onChange={(e) => { setText(e.target.value); setTranscript(null) }}
              placeholder={'Paste or type the statement.\n\nFor an interview, start each turn with who is speaking:\nInvestigator: Did you see Dana that night?\nLena: I saw her at pump four around eight fifteen.'} />
            <p className="muted small" role="status">
              {!text.trim() ? 'Start each turn with “Name:” for an interview. Plain paragraphs are read as a written statement.'
                : parsed.labelled ? `Read as an interview: ${parsed.turns.length} turns by ${new Set(parsed.turns.map((t) => t.speaker)).size} speakers.`
                : `Read as a written statement: ${parsed.turns.length} ${parsed.turns.length === 1 ? 'paragraph' : 'paragraphs'}.`}
            </p>
          </div>
        )}
        {way === 'document' && (
          <div className="way-body">
            <input type="file" accept=".docx,.pdf,.txt" aria-label="Choose a document" disabled={!!busy}
              onChange={(e) => e.target.files?.[0] && fromDocument(e.target.files[0])} />
            <p className="muted small">The original file is kept unchanged as evidence. Its text opens for you to check before continuing.</p>
          </div>
        )}
        {way === 'recording' && (
          <div className="way-body">
            <input type="file" accept="audio/*,video/*" aria-label="Choose a recording" disabled={!!busy}
              onChange={(e) => e.target.files?.[0] && fromRecording(e.target.files[0], e.target.files[0].name)} />
            <p className="muted small">Audio or video (MP4, MOV, WebM, MP3, WAV, M4A…). Transcribed on Amazon Bedrock with speakers separated; words two transcriptions disagree on come up for you to check.</p>
            {noSpeech}
          </div>
        )}
        {way === 'record' && <>
          <Recorder disabled={!!busy} onDone={(blob, seconds) => fromRecording(blob, `recording-${Date.now()}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`, seconds)} />
          {noSpeech}
        </>}

        {busy && <p className="busy" role="status"><span className="spinner" aria-hidden="true" /> {busy}</p>}
        {error && <p className="warn-note" role="alert">{error}</p>}
        {transcript && (
          <div className="transcribed" role="status">
            <p><strong>Transcribed:</strong> {transcript.segments.length} turns, {new Set(transcript.segments.map((s) => s.speaker)).size} voices,{' '}
              {transcript.tokens.length} {transcript.tokens.length === 1 ? 'word' : 'words'} to check.</p>
            <ol className="transcript compact">
              {transcript.segments.slice(0, 4).map((s, i) => <li key={i}><span className="ts">{mmss(s.t)}</span><span className="speaker">{s.speaker}</span><p>{s.text}</p></li>)}
            </ol>
          </div>
        )}
      </section>

      <div className="row">
        <button type="button" className="btn primary big" disabled={!ready} onClick={submit}>Continue to transcript check →</button>
        {!ready && !busy && <p className="gate">{!name ? 'Choose who gave the statement.' : 'Add what they said.'}</p>}
      </div>
    </div>
  )
}

function Recorder({ onDone, disabled }: { onDone: (blob: Blob, seconds: number) => void; disabled: boolean }) {
  const [rec, setRec] = useState<MediaRecorder | null>(null)
  const [seconds, setSeconds] = useState(0)
  const [error, setError] = useState('')
  const [health, setHealth] = useState<AiHealth | null>(null)
  useEffect(() => void aiHealth().then(setHealth), [])
  const speechReady = !!health?.speech?.ready
  const noSpeech = health && !speechReady && (
    <p className="warn-note small">
      Transcription isn't connected yet ({health.speech?.reason ?? 'no AWS login'}). <Link to="/cases#aws">Connect AWS</Link> first,
      or go ahead: the recording is kept and you can type its transcript.
    </p>
  )
  const started = useRef(0)
  useEffect(() => {
    if (!rec) return
    const t = setInterval(() => setSeconds(Math.floor((Date.now() - started.current) / 1000)), 250)
    return () => clearInterval(t)
  }, [rec])
  useEffect(() => () => {
    if (!rec) return
    rec.onstop = null // leaving or switching away abandons the recording: nothing is uploaded or paid for
    rec.stream.getTracks().forEach((t) => t.stop())
  }, [rec])

  const start = async () => {
    setError('')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const r = new MediaRecorder(stream)
      const chunks: Blob[] = []
      r.ondataavailable = (e) => chunks.push(e.data)
      r.onstop = () => {
        stream.getTracks().forEach((t) => t.stop())
        onDone(new Blob(chunks, { type: r.mimeType || 'audio/webm' }), Math.round((Date.now() - started.current) / 1000))
        setRec(null)
      }
      started.current = Date.now()
      setSeconds(0)
      r.start()
      setRec(r)
    } catch {
      // Browsers only allow the microphone on https or localhost, so from a network address it can't be granted at all.
      setError(window.isSecureContext
        ? 'The microphone is blocked or missing. Allow microphone access for this site, or upload a recording instead.'
        : 'Recording only works when TruStory is opened on the computer that runs it, or over https. From this device, record on your phone or recorder and use Upload a recording.')
    }
  }

  return (
    <div className="way-body recorder">
      {rec ? (
        <button type="button" className="btn record on" onClick={() => rec.stop()}>
          <span className="rec-dot" aria-hidden="true" /> Stop recording · {mmss(seconds)}
        </button>
      ) : (
        <button type="button" className="btn record" disabled={disabled} onClick={start}>
          <span className="rec-dot" aria-hidden="true" /> Start recording
        </button>
      )}
      <p className="muted small">Tell the person they are being recorded. When you stop, the recording is saved and transcribed.</p>
      {error && <p className="warn-note" role="alert">{error}</p>}
    </div>
  )
}
