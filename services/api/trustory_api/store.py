"""Case storage: one JSON document per case, plus write-once evidence files named by SHA-256 (P11).
shortcut: JSON files on local disk for the PoC; move to Postgres + S3 (spec §4, §5.1) for shared deployments."""

import hashlib
import json
import os
import re
import secrets
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

# Per user, not per copy of the code: every copy (each Claude Code worktree too) sees the same cases.
USER_DATA = Path.home() / ".trustory" / "data"
DATA = Path(os.environ.get("TRUSTORY_DATA", USER_DATA))
LEGACY_DATA = Path(__file__).resolve().parent.parent / "var"  # where older versions kept this copy's cases
MAX_UPLOAD_BYTES = int(os.environ.get("TRUSTORY_MAX_UPLOAD_BYTES", str(200 * 1024 * 1024)))
_lock = threading.Lock()


class NotFound(Exception):
    pass


class Conflict(Exception):
    pass


class BadInput(Exception):
    pass


def bring_in_legacy() -> int:
    """Copies cases and files an older version kept inside this copy (services/api/var) into the shared folder.
    Never overwrites: anything already shared is newer or the same. The old files stay where they are."""
    copied = 0
    for sub in ("cases", "files"):
        src = LEGACY_DATA / sub
        if not src.is_dir() or src.resolve() == (DATA / sub).resolve():
            continue
        (DATA / sub).mkdir(parents=True, exist_ok=True)
        for f in src.iterdir():
            dest = DATA / sub / f.name
            if f.is_file() and not f.name.endswith(".tmp") and not dest.exists():
                _atomic(dest, f.read_bytes())
                copied += 1
    return copied


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _case_file(case_id: str) -> Path:
    if not re.fullmatch(r"[A-Za-z0-9-]{1,64}", case_id):  # ids become file names: no path tricks
        raise NotFound(case_id)
    return DATA / "cases" / f"{case_id}.json"


def _encode(doc: Any) -> bytes:
    """Strict JSON in UTF-8: text that can't be stored (a lone surrogate, NaN) is refused, not half-written."""
    try:
        return json.dumps(doc, ensure_ascii=False, indent=1, allow_nan=False).encode("utf-8")
    except (UnicodeEncodeError, ValueError) as e:
        raise BadInput("Some text can't be stored (an invalid character or number).") from e


def _atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(data)
    tmp.replace(path)  # atomic: a crash never leaves a half-written file


def _write(path: Path, doc: dict[str, Any]) -> None:
    _atomic(path, _encode(doc))


def _read(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


def _summary(d: dict[str, Any]) -> dict[str, Any]:
    return {"id": d["id"], "title": d["title"], "incident": d["incident"], "updated": d["updated"],
            "statements": len(d.get("statements", [])), "pending": len(d.get("pending", [])),
            "leads": len(d.get("findings", []))}


def list_cases() -> list[dict[str, Any]]:
    out = []
    for p in sorted((DATA / "cases").glob("*.json")):
        try:
            out.append(_summary(_read(p)))
        except Exception:  # one damaged file must not hide every other case
            continue
    return sorted(out, key=lambda c: c["updated"], reverse=True)


def _valid_date(date: str) -> bool:
    try:
        return bool(re.fullmatch(r"\d{4}-\d{2}-\d{2}", date, re.ASCII)) and bool(datetime.strptime(date, "%Y-%m-%d"))
    except ValueError:
        return False


def _valid_time(t: str) -> bool:
    try:
        return bool(re.fullmatch(r"\d{2}:\d{2}", t, re.ASCII)) and bool(datetime.strptime(t, "%H:%M"))
    except ValueError:
        return False


def check_doc(doc: dict[str, Any]) -> None:
    """The shape every screen and the case list rely on; anything else is refused before it is saved."""
    inc = doc.get("incident")
    ok = (isinstance(doc.get("title"), str) and doc["title"].strip() and isinstance(inc, dict)
          and _valid_date(str(inc.get("date", ""))) and all(_valid_time(str(inc.get(k, ""))) for k in ("start", "end"))
          and all(isinstance(doc.get(k), list) for k in ("people", "statements", "pending", "claims", "findings"))
          and isinstance(doc.get("reviews", {}), dict))
    if not ok:
        raise BadInput("This case document is incomplete or damaged, so it wasn't saved.")


def create_case(title: str, date: str, start: str, end: str, people: list[str] | None = None) -> dict[str, Any]:
    title = title.strip()
    if not title:
        raise BadInput("Give the case a name.")
    if not _valid_date(date) or not all(_valid_time(t) for t in (start, end)):
        raise BadInput("Give a real incident date and times (YYYY-MM-DD, HH:MM).")
    # unique whatever the capitals, in the order given: two entries for one person stop names resolving
    names = list({" ".join(n.split()).casefold(): " ".join(n.split()) for n in reversed(people or []) if n.strip()}.values())[::-1]
    roster = [{"id": f"{re.sub(r'[^a-z0-9]+', '-', n.lower()).strip('-')}-{i + 1}", "name": n} for i, n in enumerate(names)]
    doc = {"id": "", "title": title, "incident": {"date": date, "start": start, "end": end},
           "people": roster, "statements": [], "pending": [], "claims": [], "findings": [], "reviews": {},
           "latestRun": None, "version": 1, "created": _now(), "updated": _now()}
    with _lock:
        while True:  # never replace an existing case
            case_id = f"TS-{date.replace('-', '')}-{secrets.token_hex(4).upper()}"
            if not _case_file(case_id).exists():
                break
        doc["id"] = case_id
        _write(_case_file(case_id), doc)
    return doc


def get_case(case_id: str) -> dict[str, Any]:
    p = _case_file(case_id)
    if not p.exists():
        raise NotFound(case_id)
    return _read(p)


def put_case(case_id: str, doc: dict[str, Any], version: int) -> dict[str, Any]:
    """Optimistic concurrency (§11.1): a save based on an older version is refused, never silently merged."""
    check_doc(doc)
    with _lock:
        current = get_case(case_id)
        if current["version"] != version:
            raise Conflict(f"Case changed since you opened it (now version {current['version']}).")
        doc = {**doc, "id": case_id, "version": version + 1, "created": current["created"], "updated": _now()}
        _write(_case_file(case_id), doc)
    return doc


def save_file(data: bytes, name: str, media_type: str) -> dict[str, Any]:
    if len(data) > MAX_UPLOAD_BYTES:
        raise BadInput(f"File is larger than {limit_text()}.")
    if not data:
        raise BadInput("File is empty.")
    sha = hashlib.sha256(data).hexdigest()
    folder = DATA / "files"
    folder.mkdir(parents=True, exist_ok=True)
    clean = Path(name.replace("\\", "/")).name.strip()[:255]
    meta = {"sha256": sha, "name": clean if clean not in ("", ".", "..") else "file",
            "type": media_type or "application/octet-stream", "size": len(data)}
    with _lock:
        if (folder / f"{sha}.json").exists() and (folder / sha).exists():  # write-once: the first record stands
            return {k: v for k, v in _read(folder / f"{sha}.json").items() if k != "uploaded"}
        _atomic(folder / f"{sha}.json", _encode({**meta, "uploaded": _now()}))  # meta first, then the bytes
        _atomic(folder / sha, data)
    return meta


def limit_text() -> str:
    mb = MAX_UPLOAD_BYTES / 1_000_000
    return f"{mb:.0f} MB" if mb >= 1 else f"{MAX_UPLOAD_BYTES:,} bytes"


def file_meta(sha: str) -> tuple[Path, dict[str, Any]]:
    if not re.fullmatch(r"[0-9a-f]{64}", sha):
        raise NotFound(sha)
    path = DATA / "files" / sha
    if not path.exists():
        raise NotFound(sha)
    return path, _read(DATA / "files" / f"{sha}.json")
