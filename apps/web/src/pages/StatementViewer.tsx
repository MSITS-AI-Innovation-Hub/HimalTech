import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useParams, useSearchParams } from 'react-router'
import { CLAIMS } from '../data/case.ts'
import { bucketOf, claim, finding, findingsFor, pendingOf, person, span, statement, type Bucket } from '../api.ts'
import { BASE, Chips, FindingRow, Media, SegmentText, SpeakerTag, stamp } from '../components.tsx'
import { BUCKET, CATEGORY, ROLE } from '../lib/language.ts'
import { mmss } from '../lib/format.ts'
import { useReviews } from '../store.ts'

export function StatementViewer() {
  const { sid = '' } = useParams()
  if (pendingOf(sid)) return <Navigate to={`${BASE}/statements/${sid}/review`} replace />
  return <Viewer sid={sid} />
}

function Viewer({ sid }: { sid: string }) {
  const [sp, setSp] = useSearchParams()
  const st = statement(sid)
  const reviews = useReviews()
  const claims = CLAIMS.filter((c) => c.statementId === sid)
  const selectedId = sp.get('claim')
  const from = sp.get('from')
  const selected = selectedId ? claim(selectedId) : null

  // Clicking a quote seeks to 3 s before it (§12.5).
  const startAt = selected ? Math.max(0, span(selected).seg.t - 3) : 0
  const [t, setT] = useState(startAt)
  const [playing, setPlaying] = useState(sp.get('play') === '1' && !st.untimed)
  const audio = useRef<HTMLMediaElement>(null)
  const seek = (sec: number) => {
    setT(sec)
    if (audio.current) audio.current.currentTime = sec
  }
  useEffect(() => seek(startAt), [startAt])

  // A real recording drives the clock from its currentTime (§12.5); the synthetic demo has no audio,
  // so there the clock steps through the transcript timing instead.
  useEffect(() => {
    const el = audio.current
    if (el) {
      if (playing) el.play().catch(() => setPlaying(false))
      else el.pause()
    }
    if (!playing) return
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      setT((x) => (el ? el.currentTime : Math.min(st.durationSec, x + (now - last) / 1000)))
      last = now
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, st.durationSec])
  useEffect(() => { if (t >= st.durationSec) setPlaying(false) }, [t, st.durationSec])

  const active = st.untimed ? (selected ? span(selected).seg : undefined) : [...st.segments].reverse().find((s) => s.t <= t)
  useEffect(() => {
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    if (active) document.getElementById(active.id)?.scrollIntoView({ block: 'center', behavior })
  }, [active?.id])

  const select = (id: string | null) => {
    const next = new URLSearchParams()
    if (id) next.set('claim', id)
    if (from) next.set('from', from)
    setSp(next, { replace: true })
  }
  const related = [...new Set(claims.flatMap((c) => findingsFor(c.id)))].sort((a, b) => b.priority - a.priority)

  return (
    <div className="viewer">
      <div className="viewer-main">
        {from && (
          <Link className="btn back" to={`${BASE}/findings/${from}`}>
            <span aria-hidden="true">←</span> Back to lead: {CATEGORY[finding(from).category]}
          </Link>
        )}
        <header className="viewer-head">
          <h1>
            {person(st.personId).name}<span className="muted"> · {st.label}, {ROLE[st.role].toLowerCase()}</span>
          </h1>
          <p className="meta">
            Added {st.recorded} · {st.untimed ? 'typed or written' : mmss(st.durationSec)} · transcript v{st.transcriptVersion}, approved · SHA-256 {st.sha256}…
          </p>
        </header>

        {st.untimed && st.media && (
          <div className="player" role="group" aria-label="Recording">
            <Media media={st.media} controls preload="metadata" />
            <span className="muted small">Original recording ({st.media.name}). The transcript was typed, so it isn't synced to the recording.</span>
          </div>
        )}
        {!st.untimed && <div className="player" role="group" aria-label="Playback">
          {st.media && <Media media={st.media} ref={audio} preload="metadata" onEnded={() => setPlaying(false)} />}
          <button type="button" className="btn primary" onClick={() => setPlaying(!playing)} aria-label={playing ? 'Pause' : 'Play'}>
            {playing ? 'Pause' : 'Play'}
          </button>
          <span className="ts">{mmss(t)} / {mmss(st.durationSec)}</span>
          <input type="range" min={0} max={st.durationSec} step={1} value={Math.floor(t)} aria-label="Seek" onChange={(e) => seek(Number(e.target.value))} />
          {!st.media && <span className="meta">Demo: synthetic case, no audio file. Playback follows transcript timing.</span>}
        </div>}

        <ol className="transcript" aria-label="Transcript">
          {st.segments.map((s) => {
            const marks = claims.filter((c) => c.segmentId === s.id).map((c) => {
              const { start, end } = span(c)
              const b = bucketOf(c, reviews)
              return { start, end, className: `b-${b} ${c.id === selectedId ? 'selected' : ''}`, onClick: () => select(c.id), label: `Claim: ${c.paraphrase} (${BUCKET[b].label})` }
            })
            return (
              <li key={s.id} id={s.id} className={`${s.id === active?.id ? 'active' : ''} ${s.speaker === 'INV' ? 'inv' : ''}`}>
                {st.untimed
                  ? <span className="ts">{stamp(st, s)}</span>
                  : <button type="button" className="ts link" onClick={() => seek(s.t)} aria-label={`Play from ${mmss(s.t)}`}>{mmss(s.t)}</button>}
                <SpeakerTag speaker={s.speaker} />
                <p><SegmentText seg={s} marks={marks} /></p>
              </li>
            )
          })}
        </ol>
      </div>

      <aside className="viewer-side">
        {selected ? (
          <section className="card claim-card" aria-labelledby="claim-title">
            <div className="card-head">
              <h2 id="claim-title">Claim</h2>
              <button type="button" className="link" onClick={() => select(null)}>Close</button>
            </div>
            <blockquote>“{selected.quote}”</blockquote>
            <p>{selected.paraphrase} <span className="meta">(summary, not evidence)</span></p>
            <Chips c={selected} />
            <p className="small"><BucketTag b={bucketOf(selected, reviews)} /></p>
            {findingsFor(selected.id).length > 0 && (
              <>
                <h3>Leads citing this claim</h3>
                <div className="finding-list">{findingsFor(selected.id).map((f) => <FindingRow key={f.id} f={f} reviews={reviews} />)}</div>
              </>
            )}
          </section>
        ) : (
          <section className="card">
            <h2>Claims in this statement</h2>
            <p className="meta">Underlined words in the transcript are claims. Select one to see its details.</p>
            <ul className="claim-list">
              {claims.map((c) => (
                <li key={c.id}>
                  <button type="button" className="link" onClick={() => select(c.id)}>“{c.quote}”</button>
                  <BucketTag b={bucketOf(c, reviews)} />
                </li>
              ))}
            </ul>
          </section>
        )}
        <section className="card">
          <h2>Leads involving this statement</h2>
          {related.length ? (
            <div className="finding-list">{related.map((f) => <FindingRow key={f.id} f={f} reviews={reviews} />)}</div>
          ) : (
            <p className="muted">None.</p>
          )}
        </section>
        <Link to={`${BASE}/statements`}>← All statements</Link>
      </aside>
    </div>
  )
}

function BucketTag({ b }: { b: Bucket }) {
  return <span className={`bucket-tag`}><span className={`dot b-${b}`} aria-hidden="true" /> {BUCKET[b].label}</span>
}
