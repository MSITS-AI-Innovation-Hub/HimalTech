"""Recording -> speaker-labelled transcript with AWS Transcribe (spec §5.2-5.5).

Needs an AWS login that can use S3 and Transcribe (an SSO profile; a Bedrock API key only covers Bedrock)
and TRUSTORY_TRANSCRIBE_BUCKET, an existing bucket in the same region.
"""

import json
import os
import re
import time
import urllib.request
from pathlib import Path
from typing import Any, Callable

import boto3

from .bedrock import LLMError, aws_failure

REGION = os.environ.get("AWS_REGION", "us-east-1")
FORMATS = {"mp3": "mp3", "mp4": "mp4", "m4a": "m4a", "wav": "wav", "flac": "flac", "ogg": "ogg", "webm": "webm", "amr": "amr"}
RISK_CONFIDENCE = 0.75  # below this, a risk word goes to the analyst's check list

NUMBER_WORDS = r"(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|" \
               r"sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|hundred|thousand|o'clock|a\.?m\.?|p\.?m\.?|noon|midnight)"
NEGATION = r"(no|not|never|nothing|nobody|none|neither|nor|\w+n't)"


def risk_kind(word: str, sentence_start: bool) -> str | None:
    """§5.5: times/numbers, negations and names change what a claim means, so uncertain ones get human eyes."""
    w = word.lower().strip(".,?!")
    if re.fullmatch(r"\d[\d:.,]*", w) or re.fullmatch(NUMBER_WORDS, w):
        return "Time"
    if re.fullmatch(NEGATION, w):
        return "Negation"
    if word[:1].isupper() and not sentence_start and w != "i":
        return "Name"
    return None


def parse(result: dict[str, Any]) -> dict[str, Any]:
    """Transcribe JSON -> segments (one per speaker turn) and risk tokens tied to their segment."""
    segments: list[dict[str, Any]] = []
    tokens: list[dict[str, Any]] = []
    sentence_start = True
    for item in result["results"]["items"]:
        alt = item["alternatives"][0]
        word = alt["content"]
        if item["type"] == "punctuation":
            if segments:
                segments[-1]["text"] += word
            sentence_start = word in ".?!"
            continue
        speaker = item.get("speaker_label", "spk_0")
        if not segments or segments[-1]["speaker"] != speaker:
            segments.append({"speaker": speaker, "t": int(float(item.get("start_time", 0))), "text": word})
        else:
            segments[-1]["text"] += " " + word
        kind = risk_kind(word, sentence_start)
        if kind and float(alt.get("confidence", 1)) < RISK_CONFIDENCE:
            tokens.append({"segment": len(segments) - 1, "heard": word, "kind": kind, "confidence": float(alt["confidence"])})
        sentence_start = False
    ends = [float(i["end_time"]) for i in result["results"]["items"] if i.get("end_time")]
    # The web app's player stops at this length; without it, it guessed "last turn + 10 s" and cut long answers.
    return {"segments": segments, "tokens": tokens, **({"duration": round(max(ends))} if ends else {})}


def transcribe(path: Path, sha: str, name: str, *, s3: Any = None, client: Any = None,
               fetch: Callable[[str], dict[str, Any]] | None = None, poll_s: float = 3, timeout_s: float = 900) -> dict[str, Any]:
    bucket = os.environ.get("TRUSTORY_TRANSCRIBE_BUCKET")
    if not bucket:
        raise LLMError("transcribe_not_configured", "Transcription isn't connected: add the S3 bucket for AWS Transcribe in Connect AWS on the Cases page.")
    ext = Path(name).suffix.lower().lstrip(".")
    if ext not in FORMATS:
        raise LLMError("unsupported_audio", f"Transcribe accepts {', '.join(sorted(FORMATS))} recordings.")
    s3 = s3 or boto3.client("s3", region_name=REGION)
    client = client or boto3.client("transcribe", region_name=REGION)
    fetch = fetch or (lambda url: json.loads(urllib.request.urlopen(url, timeout=60).read()))
    key = f"trustory/{sha}.{ext}"
    try:
        s3.upload_file(str(path), bucket, key)
        job = f"trustory-{sha[:20]}-{int(time.time())}"
        client.start_transcription_job(
            TranscriptionJobName=job, LanguageCode="en-US", MediaFormat=FORMATS[ext],
            Media={"MediaFileUri": f"s3://{bucket}/{key}"},
            Settings={"ShowSpeakerLabels": True, "MaxSpeakerLabels": 4},
        )
        # shortcut: the request waits for the job (a few minutes at most for interview-length audio);
        # move to a background job + progress events (spec §11.3 SSE) for long recordings.
        deadline = time.monotonic() + timeout_s
        while True:
            info = client.get_transcription_job(TranscriptionJobName=job)["TranscriptionJob"]
            if info["TranscriptionJobStatus"] == "COMPLETED":
                return parse(fetch(info["Transcript"]["TranscriptFileUri"]))
            if info["TranscriptionJobStatus"] == "FAILED":
                raise LLMError("transcribe_failed", info.get("FailureReason", "Transcribe failed."))
            if time.monotonic() > deadline:
                raise LLMError("transcribe_timeout", f"Transcription is still running ({job}). Try again later.")
            time.sleep(poll_s)
    except LLMError:
        raise
    except Exception as e:  # boto3 auth/network/service errors: report the type, never credentials
        code = getattr(e, "response", {}).get("Error", {}).get("Code") or type(e).__name__
        raise aws_failure(code, str(e)) from e
