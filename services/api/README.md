# TruStory API (services/api)

FastAPI service that calls Amazon Bedrock (Converse API) for the model steps in the spec:
transcription of recordings and video (Voxtral), claim extraction (§6, Appendix B.1) and pair verification (§8.5, B.2), all with one Bedrock login. The web app proxies `/api` here,
so AWS credentials stay on the server.

## Log in to AWS (one of these)
- **Bedrock API key:** `export AWS_BEARER_TOKEN_BEDROCK=<your key>`
- **SSO profile** (MSAI Hub account): `aws sso login --profile <profile>` then `export AWS_PROFILE=<profile>`

Or paste the keys once under **Connect AWS** on the Cases page. They are saved for your user account in `~/.trustory/.env` (owner-only; `TRUSTORY_ENV_FILE` moves it), so every copy of the app on this computer finds them. Keys an older version saved in `services/api/.env` move there on the next start.

Region defaults to `us-east-1`; model to `us.anthropic.claude-sonnet-4-5-20250929-v1:0` (`TRUSTORY_MODEL` to change).

## Recordings and video
Transcribed on Bedrock with Mistral Voxtral, so the Bedrock API key is enough. The bundled ffmpeg (imageio-ffmpeg) pulls the audio
from any audio/video file and cuts it at pauses; Voxtral Small transcribes, Voxtral Mini reads it again, and words the two
disagree on become the analyst's words to check. Claude labels speaker turns. Transcripts are cached next to the file.
AWS Transcribe is still available with `TRUSTORY_SPEECH=transcribe` (needs AWS access keys and `TRUSTORY_TRANSCRIBE_BUCKET`).

## Storage
Cases are JSON documents in `~/.trustory/data/cases/`; uploaded files are stored once, by SHA-256, in `~/.trustory/data/files/` and never overwritten
(`TRUSTORY_DATA` moves the folder). Every copy of the code shares them; cases an older version kept in this copy's `var/` are copied in at startup,
never overwriting. AI answers are cached in `~/.trustory/cache/` (`TRUSTORY_CACHE`). Saves carry a version number, so a stale save is refused instead of overwriting newer work.

## Run
```bash
uv run uvicorn trustory_api.app:app --port 8000   # or, from apps/web: npm run api
```

## Test
```bash
uv run pytest                          # offline, free (stand-ins for Bedrock and Transcribe)
TRUSTORY_LIVE=1 uv run pytest -m live -s   # 2 real Bedrock calls, about $0.02–0.05
```

## Cost guards
- Answers are cached by content hash in `~/.trustory/cache/llm/`, so repeating the same request is free.
- `TRUSTORY_MAX_CALLS` (default 25) stops paid calls per server process; `/api/v1/ai/health` shows calls, tokens and an estimated spend.
- One approval in the web app = 1 extraction call + up to 6 pair checks.
