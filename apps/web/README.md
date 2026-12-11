# TruStory web (apps/web)

Investigator interface for TruStory (spec §12). It runs mock-first on one synthetic case, so no backend, GPU or AWS is needed.

```bash
npm install
npm run dev -- --host --port 5174   # web app + case service (services/api), for this computer and peers on the network; Ctrl+C stops both
npm test         # provenance (P2), dashboard buckets (§4.3), banned-language lint (P8)
npm run build    # type-check + production build
```

## Working with your own cases
Run `npm run dev -- --host --port 5174` (it starts the case service too), open http://localhost:5174 (peers: http://<this-computer's-ip>:5174) and use **Start a new case**: a name, the incident date and time window, and optionally the people involved. Then **Add a statement** in one of four ways:
- **Type or paste.** Lines starting with `Name:` are read as interview turns; plain paragraphs as a written statement.
- **Upload a document** (.docx, .pdf, .txt). The original file is kept unchanged; its text opens for you to check.
- **Upload a recording** (audio or video: MP4, MOV, WebM, MP3, WAV, M4A…) or **Record now.** Transcribed on Amazon Bedrock with speakers separated; words two independent transcriptions disagree on come up as words to check.

**Approve all** (Statements tab) approves every waiting statement as it stands and runs the analysis for each.

Every statement then goes through the transcript check (who is speaking, words to check, approve). Approving sends it to Claude on Bedrock to read claims and compare them with the rest of the case. Cases, decisions and files are saved by the case service; a recording plays in sync with its transcript.

## What's here
- **Overview**: how many leads are waiting, a one-click "Start reviewing", the claim breakdown (click to list), and What changed.
- **Leads**: split-pane review. The quotes come first, then "why flagged", the AI second opinion and versions. Keys: `j/k`, `o/p`, `1–4`, `?`. Decisions unlock once both quotes are opened; dismissing needs a reason. After each decision the next open lead opens.
- **Check transcript** (analyst): Interview 7 arrives unapproved. Confirm who is speaking, settle 3 uncertain words (a time, a "not", a name) or edit any line, review the diff, approve. It then joins the case: new claims, a new lead and an updated What changed. A claim whose quote isn't in the approved text is left out (P2), so keeping the misheard "eight fifty" loses the 8:15 sighting. The draft survives a reload.
- **Statements**: transcript with claims underlined by bucket. Playback steps through the transcript timing because the synthetic case has no audio.
- **Timeline**: one lane per person or thing. A thin rule with end marks = the range the wording allows, ink bar = stated firmly, orange square = a single moment; vermillion with ≠ = in an open conflict, tinted column = where the accounts overlap. Select a mark to read the exact words below the chart.
- **Map**: the whole case in one picture: who gave a statement → who or what it is about → where, with ≠ / ? / = counts on each person, thing and place. Select anything (click, Enter, Esc to clear) to light its lines in evidence colours and read the exact words below; the selection is in the URL (`?node=`). Built per case from the same data, no extra entry (`src/lib/casemap.ts`).
- **Report**: printable, with a SHA-256 over its contents.

## AI analysis on Amazon Bedrock
`npm run dev` also starts `services/api` (see its README for the AWS login); `npm run api` starts it alone. When it's running with a working login, approving Interview 7 sends the approved transcript to Claude Sonnet 4.5 for claim extraction, then checks up to 6 candidate pairs with it. Quotes, people and times are still checked in code. Without the service, approval uses the demo's pre-written claims and says so.

## Where the real API plugs in
`src/api.ts` reads `src/data/case.ts` synchronously. Replace those functions with fetch + TanStack Query hooks against `/api/v1` (§11.3). `src/store.ts` (review decisions, the transcript approval and its draft, in localStorage; "Reset demo" clears them) becomes `POST /findings/{id}/reviews`.
