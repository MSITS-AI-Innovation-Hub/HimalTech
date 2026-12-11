"""TruStory API. Run: `uv run uvicorn trustory_api.app:app --port 8000` (the web app proxies /api to it)."""

from typing import Any

import os

import boto3
from fastapi import Depends, FastAPI, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from starlette.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, Field, StrictInt

from . import settings, store

settings.load()  # ~/.trustory/.env, before anything reads the environment
store.bring_in_legacy()  # this copy's older cases join ~/.trustory/data (copied, never overwritten)

from .bedrock import LLM, Bedrock, LLMError  # noqa: E402
from .documents import extract_text  # noqa: E402
from .extract import ExtractRequest, extract  # noqa: E402
from . import speech  # noqa: E402
from .transcribe import transcribe  # noqa: E402
from .verify import VerifyRequest, verify  # noqa: E402

app = FastAPI(title="TruStory API", version="0.1.0")
_bedrock = Bedrock()
_bedrock.reconfigure()


def get_llm() -> LLM:
    return _bedrock


@app.exception_handler(LLMError)
async def llm_error(_: Request, e: LLMError) -> JSONResponse:
    return JSONResponse({"code": e.code, "detail": e.detail}, status_code=502, media_type="application/problem+json")


def problem(status: int, code: str, detail: str) -> JSONResponse:
    return JSONResponse({"code": code, "detail": detail}, status_code=status, media_type="application/problem+json")


# Only this computer's own names: a website that re-points its name at 127.0.0.1 (DNS rebinding) is refused.
# The Vite proxy rewrites Host to 127.0.0.1:8000, so the web app passes; "testserver" is FastAPI's TestClient.
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver"])
WRITES = {"POST", "PUT", "PATCH", "DELETE"}


@app.middleware("http")
async def guard_writes(request: Request, call_next):  # type: ignore[no-untyped-def]
    if request.method in WRITES:
        # A form posted from another website needs no CORS preflight; browsers label it, so refuse it here.
        if request.headers.get("sec-fetch-site") in ("cross-site", "same-site"):
            return problem(403, "cross_site", "Requests from other websites are not accepted.")
        # Refuse oversized bodies before they're read or spooled to disk; a size we can't see can't be checked.
        if "chunked" in request.headers.get("transfer-encoding", "").lower():
            return problem(411, "length_required", "Send the request with its size (chunked uploads aren't accepted).")
        size = request.headers.get("content-length", "0")
        if not size.isdigit() or int(size) > store.MAX_UPLOAD_BYTES + 1_000_000:
            return problem(413, "too_large", f"The request is larger than {store.limit_text()}.")
    return await call_next(request)


@app.exception_handler(store.NotFound)
async def not_found(_: Request, e: store.NotFound) -> JSONResponse:
    return problem(404, "not_found", f"Not found: {e}")


@app.exception_handler(store.Conflict)
async def conflict(_: Request, e: store.Conflict) -> JSONResponse:
    return problem(409, "VERSION_CONFLICT", str(e))


@app.exception_handler(store.BadInput)
async def bad_input(_: Request, e: store.BadInput) -> JSONResponse:
    return problem(422, "bad_input", str(e))


@app.exception_handler(RequestValidationError)
async def invalid_request(_: Request, e: RequestValidationError) -> JSONResponse:
    # One error shape everywhere, naming the fields without echoing what was sent (which may be huge or deep).
    fields = sorted({".".join(str(x) for x in err.get("loc", ())[1:]) or "body" for err in e.errors()})
    return problem(422, "bad_input", f"Check these fields: {', '.join(fields)[:300]}.")


class NewCase(BaseModel):
    title: str = Field(max_length=500)
    date: str
    start: str
    end: str
    people: list[str] = []


class SaveCase(BaseModel):
    version: StrictInt
    doc: dict[str, Any]


@app.get("/api/v1/cases")
def cases() -> list[dict]:
    return store.list_cases()


@app.post("/api/v1/cases", status_code=201)
def create_case(body: NewCase) -> dict:
    return store.create_case(body.title, body.date, body.start, body.end, body.people)


@app.get("/api/v1/cases/{case_id}")
def get_case(case_id: str) -> dict:
    return store.get_case(case_id)


@app.put("/api/v1/cases/{case_id}")
def save_case(case_id: str, body: SaveCase) -> dict:
    return store.put_case(case_id, body.doc, body.version)


@app.post("/api/v1/files", status_code=201)
async def upload(file: UploadFile) -> dict:
    data = await file.read(store.MAX_UPLOAD_BYTES + 1)
    return store.save_file(data, file.filename or "file", file.content_type or "")


@app.get("/api/v1/files/{sha}")
def download(sha: str) -> FileResponse:
    path, meta = store.file_meta(sha)
    # nosniff: an uploaded .html or .svg is only ever a download, never opened as a page of this app
    return FileResponse(path, media_type=meta["type"], filename=meta["name"], headers={"X-Content-Type-Options": "nosniff"})


@app.post("/api/v1/files/{sha}/text")
def file_text(sha: str) -> dict:
    path, meta = store.file_meta(sha)
    return {"text": extract_text(path, meta["name"])}


@app.post("/api/v1/files/{sha}/transcribe")
def file_transcribe(sha: str, llm: LLM = Depends(get_llm)) -> dict:
    path, meta = store.file_meta(sha)
    ready = speech_status()
    if not ready["ready"]:
        raise LLMError("transcribe_not_connected", f"Transcription isn't connected: {ready['reason']}. Open Connect AWS on the Cases page.")
    if ready["engine"] == "AWS Transcribe":
        return transcribe(path, sha, meta["name"])
    return speech.transcribe(path, _bedrock.client, llm, cache=path.with_name(f"{sha}.transcript.json"))


def speech_status() -> dict:
    """Default: Voxtral on Bedrock, which works with the same login as analysis (a Bedrock API key is enough).
    TRUSTORY_SPEECH=transcribe switches to AWS Transcribe, which needs AWS access keys and an S3 bucket."""
    if os.environ.get("TRUSTORY_SPEECH", "bedrock") != "transcribe":
        auth = _bedrock.auth()
        return {"ready": True, "engine": "Voxtral on Amazon Bedrock"} if auth["ready"] else {"ready": False, "reason": auth.get("reason", "No AWS login")}
    if not os.environ.get("TRUSTORY_TRANSCRIBE_BUCKET"):
        return {"ready": False, "reason": "No S3 bucket set for AWS Transcribe"}
    try:
        creds = boto3.Session().get_credentials()
    except Exception as e:  # e.g. expired SSO token
        return {"ready": False, "reason": type(e).__name__}
    if creds is None:
        return {"ready": False, "reason": "Transcription needs AWS access keys or an SSO login; a Bedrock API key covers Bedrock only"}
    return {"ready": True, "engine": "AWS Transcribe", "bucket": os.environ["TRUSTORY_TRANSCRIBE_BUCKET"]}


@app.get("/api/v1/ai/health")
def health() -> dict:
    return {"model": _bedrock.model, "region": _bedrock.region, "auth": _bedrock.auth(),
            "speech": speech_status(), "spend": _bedrock.spend()}


def local_only(request: Request) -> None:
    # Keys can only be set from this computer, never from another machine on the network.
    # Behind the Vite proxy, uvicorn takes the caller from X-Forwarded-For (vite.config.ts sets xfwd), so a
    # machine on the network shows up as itself here, not as the proxy's 127.0.0.1.
    if request.client is None or request.client.host not in {"127.0.0.1", "::1", "::ffff:127.0.0.1", "localhost", "testclient"}:
        raise HTTPException(403, "Settings can only be changed on this computer.")


class SettingsIn(BaseModel):
    pasted: str = ""
    values: dict[str, str] = {}


@app.get("/api/v1/settings", dependencies=[Depends(local_only)])
def get_settings() -> dict:
    return {"set": settings.status(), "labels": settings.ALLOWED}


@app.post("/api/v1/settings", dependencies=[Depends(local_only)])
def put_settings(body: SettingsIn) -> dict:
    values = {**settings.parse_pasted(body.pasted), **body.values}
    if not values:
        raise store.BadInput("Nothing recognised. Paste the block from the AWS access portal, or fill in a field.")
    try:
        state = settings.save(values)
    except ValueError as e:
        raise store.BadInput(str(e)) from e
    _bedrock.reconfigure()
    return {"set": state, "saved": sorted(values), "health": health()}


@app.post("/api/v1/settings/test", dependencies=[Depends(local_only)])
def test_connection() -> dict:
    """Checks each piece separately so the answer says exactly what works: who AWS thinks you are (free),
    the transcription bucket (free) and one tiny Bedrock request (well under a cent)."""
    out: dict[str, Any] = {}
    try:
        has_keys = boto3.Session().get_credentials() is not None
    except Exception:
        has_keys = False
    if not has_keys and os.environ.get("AWS_BEARER_TOKEN_BEDROCK"):
        # A Bedrock API key signs in to Bedrock directly; full AWS access is only needed for transcription.
        out["identity"] = {"ok": None, "note": "api-key-only"}
    else:
        try:
            ident = boto3.client("sts", region_name=_bedrock.region).get_caller_identity()
            out["identity"] = {"ok": True, "account": ident["Account"], "arn": ident["Arn"]}
        except Exception as e:
            out["identity"] = {"ok": False, "error": aws_error(e)}
    bucket = os.environ.get("TRUSTORY_TRANSCRIBE_BUCKET")
    if bucket and not has_keys:
        out["bucket"] = {"ok": None, "name": bucket, "note": "needs-aws-keys"}
    elif bucket:
        try:
            boto3.client("s3", region_name=_bedrock.region).head_bucket(Bucket=bucket)
            out["bucket"] = {"ok": True, "name": bucket}
        except Exception as e:
            out["bucket"] = {"ok": False, "name": bucket, "error": aws_error(e)}
    try:
        resp = _bedrock.client.converse(
            modelId=_bedrock.model, messages=[{"role": "user", "content": [{"text": "Reply with the word ready."}]}],
            inferenceConfig={"maxTokens": 5, "temperature": 0})
        u = resp.get("usage", {})
        _bedrock.input_tokens += u.get("inputTokens", 0)
        _bedrock.output_tokens += u.get("outputTokens", 0)
        out["bedrock"] = {"ok": True, "model": _bedrock.model}
    except Exception as e:
        out["bedrock"] = {"ok": False, "model": _bedrock.model, "error": aws_error(e)}
    return out


def aws_error(e: Exception) -> str:
    err = getattr(e, "response", {}).get("Error", {}) if hasattr(e, "response") else {}
    return f"{err.get('Code') or type(e).__name__}: {err.get('Message') or e}"


@app.post("/api/v1/ai/extract")
def extract_claims(req: ExtractRequest, llm: LLM = Depends(get_llm)) -> dict:
    return extract(req, llm)


@app.post("/api/v1/ai/verify")
def verify_pair(req: VerifyRequest, llm: LLM = Depends(get_llm)) -> dict:
    return verify(req, llm)
