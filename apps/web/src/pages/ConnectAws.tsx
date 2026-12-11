import { useEffect, useState } from 'react'
import { aiHealth, modelName, type AiHealth } from '../ai.ts'

type Check = { ok: boolean | null; note?: string; error?: string; account?: string; arn?: string; name?: string; model?: string }
type TestResult = { identity?: Check; bucket?: Check; bedrock?: Check }

async function call<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, body === undefined ? { method: 'POST' } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.detail ?? `The case service answered ${r.status}.`)
  return j
}

// AWS login for analysis (Bedrock) and transcription (Transcribe + S3). Keys go only to the case service on
// this computer, which keeps them for this user in ~/.trustory/.env (shared by every copy of the app); they are never shown again.
export function ConnectAws() {
  const [health, setHealth] = useState<AiHealth | null | undefined>(undefined)
  const [open, setOpen] = useState(false)
  const [pasted, setPasted] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [bucket, setBucket] = useState('')
  const [region, setRegion] = useState('')
  const [model, setModel] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [test, setTest] = useState<TestResult | null>(null)

  useEffect(() => {
    void aiHealth().then((h) => {
      setHealth(h)
      // Open by default until both parts work, so the keys box can't be missed.
      if (location.hash === '#aws' || (h && !(h.auth.ready && h.speech?.ready))) setOpen(true)
      if (location.hash === '#aws') requestAnimationFrame(() => document.getElementById('aws')?.scrollIntoView()) // the router doesn't scroll to hashes
    })
  }, [])

  if (health === null) return null // case service not running: the page already says so
  const textReady = !!health?.auth.ready
  const speechReady = !!health?.speech?.ready

  const runTest = async () => {
    setBusy('Checking with AWS…')
    setTest(null)
    try {
      setTest(await call<TestResult>('/api/v1/settings/test'))
      setHealth(await aiHealth())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy('')
    }
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    const values: Record<string, string> = {}
    if (apiKey.trim()) values.AWS_BEARER_TOKEN_BEDROCK = apiKey.trim()
    if (bucket.trim()) values.TRUSTORY_TRANSCRIBE_BUCKET = bucket.trim()
    if (region.trim()) values.AWS_REGION = region.trim()
    if (model.trim()) values.TRUSTORY_MODEL = model.trim()
    setBusy('Saving…')
    try {
      await call('/api/v1/settings', { pasted, values })
      setPasted('')
      setApiKey('') // never kept in the page after saving
      setBusy('')
      await runTest()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy('')
    }
  }

  return (
    <section className="card aws" id="aws" aria-labelledby="aws-title">
      <div className="card-head">
        <h2 id="aws-title">AWS connection</h2>
        <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Close' : textReady ? 'Update keys' : 'Connect AWS'}
        </button>
      </div>
      <ul className="aws-status">
        <li className={textReady ? 'ok' : 'off'}>
          Reading and comparing claims:{' '}
          {health === undefined ? 'checking…' : textReady
            ? `${modelName(health.model)} on Amazon Bedrock (${health.region}, ${health.auth.mode})`
            : `not connected${health.auth.reason ? ` (${health.auth.reason})` : ''}`}
        </li>
        <li className={speechReady ? 'ok' : 'off'}>
          Transcribing recordings:{' '}
          {health === undefined ? 'checking…' : speechReady ? `${health.speech?.engine ?? 'ready'}${health.speech?.bucket ? `, bucket ${health.speech.bucket}` : ''}` : `not connected (${health.speech?.reason})`}
        </li>
      </ul>
      {(textReady || speechReady) && !open && (
        <button type="button" className="link small" onClick={runTest} disabled={!!busy}>Test the connection</button>
      )}

      {open && (
        <form className="aws-form" onSubmit={save} autoComplete="off">
          <ol className="steps small">
            <li>Sign in to your AWS access portal (the MSAI Hub sign-in page).</li>
            <li>Next to the TruStory account, choose <strong>Access keys</strong>.</li>
            <li>Copy the block under “Set AWS environment variables” (any tab: macOS, Windows or PowerShell) and paste it below.</li>
          </ol>
          <label>
            AWS access keys
            <textarea rows={4} value={pasted} onChange={(e) => { setPasted(e.target.value); setError('') }} spellCheck={false}
              placeholder={'export AWS_ACCESS_KEY_ID="…"\nexport AWS_SECRET_ACCESS_KEY="…"\nexport AWS_SESSION_TOKEN="…"'} />
          </label>
          <p className="muted small">These keys work for Bedrock and for transcribing recordings. They expire after a few hours; paste fresh ones when the app says so.</p>
          <label>
            S3 bucket for transcription
            <input value={bucket} onChange={(e) => setBucket(e.target.value)} placeholder="e.g. trustory-transcribe-himaltech-2026" spellCheck={false} />
          </label>
          <details>
            <summary className="small">More options</summary>
            <label>
              Amazon Bedrock API key <span className="muted">(only reads and compares claims; can't transcribe)</span>
              <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="new-password" />
            </label>
            <label>
              Region <span className="muted">(default us-east-1)</span>
              <input value={region} onChange={(e) => setRegion(e.target.value)} placeholder="us-east-1" spellCheck={false} />
            </label>
            <label>
              Bedrock model ID <span className="muted">(default Claude Sonnet 4.5)</span>
              <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="us.anthropic.claude-sonnet-4-5-20250929-v1:0" spellCheck={false} />
            </label>
          </details>
          <div className="row">
            <button type="submit" className="btn primary" disabled={!!busy || !(pasted.trim() || apiKey.trim() || bucket.trim() || region.trim() || model.trim())}>
              Save keys and test
            </button>
            <span className="muted small">Saved only on this computer, for your user account (~/.trustory/.env), and never shown again. Every copy of TruStory on this computer uses them.</span>
          </div>
        </form>
      )}
      {busy && <p className="busy" role="status"><span className="spinner" aria-hidden="true" /> {busy}</p>}
      {open && pasted.trim() && !busy && <p className="hint-line small">Pasted. Now click <strong>Save keys and test</strong>.</p>}
      {error && <p className="warn-note" role="alert">{error}</p>}
      {test && (
        <ul className="aws-test" role="status" aria-label="Connection test">
          {test.identity && (test.identity.ok === null
            ? <li className="neutral">Using the Bedrock API key. Transcribing recordings would also need AWS access keys.</li>
            : <li className={test.identity.ok ? 'ok' : 'off'}>{test.identity.ok ? `Signed in to AWS account ${test.identity.account}` : `AWS login: ${test.identity.error}`}</li>)}
          {test.bucket && test.bucket.ok === null && <li className="neutral">Bucket {test.bucket.name} is saved; it's checked once AWS access keys are added.</li>}
          {test.bucket && test.bucket.ok !== null && <li className={test.bucket.ok ? 'ok' : 'off'}>{test.bucket.ok ? `Bucket ${test.bucket.name} is reachable` : `Bucket ${test.bucket.name}: ${test.bucket.error}`}</li>}
          {test.bedrock && <li className={test.bedrock.ok ? 'ok' : 'off'}>{test.bedrock.ok ? `${modelName(test.bedrock.model ?? '')} answered on Bedrock` : `Bedrock (${test.bedrock.model}): ${test.bedrock.error}`}</li>}
        </ul>
      )}
    </section>
  )
}
