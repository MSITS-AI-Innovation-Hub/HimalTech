# TruStory

Evidence-linked comparison of interview statements for investigators (Himal-Tech, USM · DPS/MBI proof of concept).
TruStory shows where accounts agree, differ or need review, always with the exact quotes. It does not judge truthfulness.

All case data in this repo is synthetic.

| Folder | What it is |
|---|---|
| [`apps/web`](apps/web) | Investigator and analyst interface (React + Vite): cases, adding statements, transcript check, leads, timeline, report. The synthetic demo case works without the backend. |
| [`services/api`](services/api) | FastAPI service: case storage and evidence files, document text, recording transcription (AWS Transcribe), claim extraction and pair verification (Claude Sonnet 4.5 on Amazon Bedrock). |

## Run
One server serves everyone: you at http://localhost:5174 and peers on the same network at http://<this-computer's-ip>:5174. Keys, cases and uploads are kept in `~/.trustory`, shared by every copy of the code.
```bash
cd apps/web && npm install && npm run dev -- --host --port 5174   # web app + case service on the network: http://<this-computer's-ip>:5174 (needs uv for the service)
```

## Test
```bash
cd apps/web && npm test                       # web checks
cd services/api && uv run pytest              # API, offline
TRUSTORY_LIVE=1 uv run pytest -m live -s      # API against real Bedrock (costs a few cents)
```
