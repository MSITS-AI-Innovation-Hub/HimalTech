import { Link } from 'react-router'
import { useState } from 'react'
import { CLAIMS, FOLDERS, LATEST_RUN, PENDING_LIST, PEOPLE, STATEMENTS, type PendingStatement, type Statement } from '../data/case.ts'
import { deleteImpact, findingsFor, person, statusOf, type Reviews } from '../api.ts'
import { BASE } from '../components.tsx'
import { ROLE } from '../lib/language.ts'
import { mmss } from '../lib/format.ts'
import { addFolder, addPerson, deleteStatement, moveToFolder, removeFolder, renameFolder, renameStatement, useReviews } from '../store.ts'
import { ApproveAll } from './ApproveAll.tsx'

export function Statements() {
  const reviews = useReviews()
  type Item = { st: Statement; pending: PendingStatement | null }
  const all: Item[] = [...PENDING_LIST.map((p) => ({ st: p.statement, pending: p })), ...STATEMENTS.map((st) => ({ st, pending: null }))]
  const unfiled = all.filter((x) => !x.st.folder || !FOLDERS.includes(x.st.folder))
  const groups = [...FOLDERS.map((f) => ({ folder: f as string | null, items: all.filter((x) => x.st.folder === f) })), { folder: null, items: unfiled }]
  return (
    <div className="page">
      <h1>Statements</h1>
      <p className="muted">Select a statement to read it alongside its claims. File statements into folders, rename them or delete them below each one.</p>
      <ApproveAll />
      <People />
      <NewFolder />
      {groups.map((g) => (
        <section key={g.folder ?? '-'} className="folder" aria-label={g.folder ?? 'Not in a folder'}>
          {FOLDERS.length > 0 && <FolderHead folder={g.folder} count={g.items.length} />}
          <ul className="statement-grid">
            {g.folder === null && (
              <li>
                <Link to={`${BASE}/statements/new`} className="statement-card add">
                  <span className="statement-title"><span className="icon icon-plus" aria-hidden="true" /> Add a statement</span>
                  <span className="muted small">Type or paste, upload a document or recording, or record now</span>
                </Link>
              </li>
            )}
            {g.items.map(({ st, pending }) => (
              <li key={st.id}>
                {pending ? <PendingCard p={pending} /> : <ApprovedCard st={st} reviews={reviews} />}
                <StatementActions st={st} />
              </li>
            ))}
            {g.folder !== null && g.items.length === 0 && <li className="empty">Empty. Use “Folder” under a statement to move it here.</li>}
          </ul>
        </section>
      ))}
    </div>
  )
}

function PendingCard({ p }: { p: PendingStatement }) {
  return (
    <Link to={`${BASE}/statements/${p.statement.id}/review`} className="statement-card pending">
      <span className="statement-title">
        <span className={`icon ${p.statement.untimed ? 'icon-doc' : 'icon-mic'}`} aria-hidden="true" /> {p.statement.label}
      </span>
      <span>{p.declaredInterviewee ? person(p.declaredInterviewee).name : 'Speakers not confirmed yet'}</span>
      <span className="meta">Added {p.uploaded}{p.statement.untimed ? '' : ` · ${mmss(p.statement.durationSec)}`}</span>
      <span className="statement-stats">
        <span className="chip status">Needs a transcript check</span>
        {p.tokens.length > 0 && <span>{p.tokens.length} words to check</span>}
      </span>
      <span className="btn primary cta">Check transcript →</span>
    </Link>
  )
}

function ApprovedCard({ st, reviews }: { st: Statement; reviews: Reviews }) {
  const claims = CLAIMS.filter((c) => c.statementId === st.id)
  const leads = new Set(claims.flatMap((c) => findingsFor(c.id).filter((f) => f.type === 'CONFLICT' && statusOf(f, reviews) === 'OPEN').map((f) => f.id)))
  return (
    <Link to={`${BASE}/statements/${st.id}`} className="statement-card">
      <span className="statement-title">
        <span className={`icon ${st.untimed && !st.media ? 'icon-doc' : 'icon-mic'}`} aria-hidden="true" /> {st.label}
        {st.id === LATEST_RUN.trigger && <span className="new-tag">New</span>}
      </span>
      <span>{person(st.personId).name} · {ROLE[st.role]}</span>
      <span className="meta">Added {st.recorded} · {st.untimed ? 'typed or written' : mmss(st.durationSec)}{st.media ? ' · recording' : ''}</span>
      <span className="statement-stats">
        <span className="chip status status-done">Approved</span>
        <span>{claims.length} claims</span>
        <span>{leads.size} open conflict {leads.size === 1 ? 'lead' : 'leads'}</span>
      </span>
    </Link>
  )
}

const NEW = '__new__'

// Folder, rename and delete for one statement, under its card.
function StatementActions({ st }: { st: Statement }) {
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(st.label)
  const move = (value: string) => {
    if (value === NEW) {
      const folder = prompt('Name the new folder')?.trim()
      if (folder) void moveToFolder(st.id, folder)
      return
    }
    void moveToFolder(st.id, value || null)
  }
  const save = (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    void renameStatement(st.id, name)
    setRenaming(false)
  }
  const remove = () => {
    const { claims, leads } = deleteImpact(st.id)
    const takes = claims ? `\n\nThis also removes its ${claims} ${claims === 1 ? 'claim' : 'claims'} and ${leads.length} ${leads.length === 1 ? 'lead' : 'leads'} built on them, with any decisions on those leads.` : ''
    const file = st.media ? '\nThe original recording stays stored as evidence.' : ''
    if (confirm(`Delete ${st.label}?${takes}${file}\n\nThis can't be undone.`)) void deleteStatement(st.id)
  }
  if (renaming) {
    return (
      <form className="statement-actions" onSubmit={save}>
        <label className="sr-only" htmlFor={`name-${st.id}`}>New name for {st.label}</label>
        <input id={`name-${st.id}`} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus
          onKeyDown={(e) => e.key === 'Escape' && setRenaming(false)} />
        <button type="submit" className="btn" disabled={!name.trim()}>Save</button>
        <button type="button" className="btn quiet" onClick={() => (setRenaming(false), setName(st.label))}>Cancel</button>
      </form>
    )
  }
  return (
    <div className="statement-actions">
      <label>
        <span className="sr-only">Folder for {st.label}</span>
        <select value={st.folder && FOLDERS.includes(st.folder) ? st.folder : ''} onChange={(e) => move(e.target.value)} aria-label={`Folder for ${st.label}`}>
          <option value="">Not in a folder</option>
          {FOLDERS.map((f) => <option key={f} value={f}>{f}</option>)}
          <option value={NEW}>New folder…</option>
        </select>
      </label>
      <button type="button" className="btn quiet" onClick={() => (setName(st.label), setRenaming(true))} aria-label={`Rename ${st.label}`}>Rename</button>
      <button type="button" className="btn quiet danger" onClick={remove} aria-label={`Delete ${st.label}`}>Delete…</button>
    </div>
  )
}

function NewFolder() {
  const [name, setName] = useState('')
  const add = (e: React.FormEvent) => {
    e.preventDefault()
    void addFolder(name)
    setName('')
  }
  return (
    <form className="row new-folder" onSubmit={add}>
      <label className="sr-only" htmlFor="new-folder">Folder name</label>
      <input id="new-folder" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="New folder, e.g. Witnesses at the gas station" />
      <button type="submit" className="btn" disabled={!name.trim()}>Add folder</button>
    </form>
  )
}

function FolderHead({ folder, count }: { folder: string | null; count: number }) {
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(folder ?? '')
  const label = folder ?? 'Not in a folder'
  const save = (e: React.FormEvent) => {
    e.preventDefault()
    if (folder && name.trim()) void renameFolder(folder, name)
    setRenaming(false)
  }
  const remove = () => {
    if (folder && confirm(`Delete the folder “${folder}”?\n\nIts ${count} ${count === 1 ? 'statement stays' : 'statements stay'} in the case, just not in a folder.`)) void removeFolder(folder)
  }
  return (
    <div className="folder-head">
      {renaming && folder ? (
        <form className="row" onSubmit={save}>
          <label className="sr-only" htmlFor={`folder-${folder}`}>New name for the folder {folder}</label>
          <input id={`folder-${folder}`} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus
            onKeyDown={(e) => e.key === 'Escape' && setRenaming(false)} />
          <button type="submit" className="btn" disabled={!name.trim()}>Save</button>
          <button type="button" className="btn quiet" onClick={() => setRenaming(false)}>Cancel</button>
        </form>
      ) : (
        <h2><span className="icon icon-folder" aria-hidden="true" /> {label} <span className="meta">· {count}</span></h2>
      )}
      {folder && !renaming && (
        <div className="row">
          <button type="button" className="btn quiet" onClick={() => (setName(folder), setRenaming(true))} aria-label={`Rename the folder ${folder}`}>Rename folder</button>
          <button type="button" className="btn quiet danger" onClick={remove} aria-label={`Delete the folder ${folder}`}>Delete folder…</button>
        </div>
      )}
    </div>
  )
}

// Everyone involved. Claims are only compared when the person they name is on this list (spec §7: conservative matching).
function People() {
  const [name, setName] = useState('')
  const add = (e: React.FormEvent) => {
    e.preventDefault()
    void addPerson(name)
    setName('')
  }
  return (
    <section className="card people" aria-labelledby="people-title">
      <h2 id="people-title">People in this case</h2>
      <ul className="chips">{PEOPLE.map((p) => <li key={p.id} className="chip">{p.name}</li>)}</ul>
      {PEOPLE.length === 0 && <p className="meta">No one yet.</p>}
      <form className="row" onSubmit={add}>
        <label className="sr-only" htmlFor="person-name">Full name</label>
        <input id="person-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name, e.g. Dana Whitfield" />
        <button type="submit" className="btn" disabled={!name.trim()}>Add person</button>
      </form>
      <p className="meta">Add anyone statements mention. Claims about someone not on this list stay unresolved and aren't compared.</p>
    </section>
  )
}
