"""Provider keys and options, kept in ~/.trustory/.env for this user (owner-only), shared by every copy of the app.

The web app can set them through POST /api/v1/settings so nobody has to edit shell files. Values are
never returned or logged: the API only reports whether each one is set.
"""

import os
import re
import stat
from pathlib import Path

# Per user, not per copy of the code: each Claude Code worktree is its own copy, and keys kept inside one
# made every new copy ask for them again.
USER_ENV_FILE = Path.home() / ".trustory" / ".env"
ENV_FILE = Path(os.environ.get("TRUSTORY_ENV_FILE", USER_ENV_FILE))
LEGACY_ENV_FILE = Path(__file__).resolve().parent.parent / ".env"  # where older versions kept them (services/api/.env)

# The only settings the web app may write. AWS only: the temporary keys from the AWS access portal
# (IAM Identity Center "Access keys") cover Bedrock, Transcribe and S3; a Bedrock API key covers Bedrock only.
ALLOWED = {
    "AWS_ACCESS_KEY_ID": "AWS access key ID",
    "AWS_SECRET_ACCESS_KEY": "AWS secret access key",
    "AWS_SESSION_TOKEN": "AWS session token",
    "AWS_BEARER_TOKEN_BEDROCK": "Amazon Bedrock API key",
    "AWS_PROFILE": "AWS SSO profile name",
    "AWS_REGION": "AWS region",
    "TRUSTORY_TRANSCRIBE_BUCKET": "S3 bucket for AWS Transcribe",
    "TRUSTORY_MODEL": "Bedrock model ID",
}
SECRET = {"AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_BEARER_TOKEN_BEDROCK"}


def parse_pasted(text: str) -> dict[str, str]:
    """Credentials copied from the AWS access portal, in any of its formats:
    `export AWS_ACCESS_KEY_ID="…"` (macOS/Linux), `set AWS_ACCESS_KEY_ID=…` (Windows) or
    `$Env:AWS_ACCESS_KEY_ID="…"` (PowerShell), or a credentials-file block (`aws_access_key_id = …`)."""
    out = {}
    for line in text.splitlines():
        m = re.match(r"\s*(?:export\s+|set\s+|\$Env:)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?)\s*$", line)
        if m:
            name = m[1].upper()
            if name in ALLOWED:
                out[name] = m[2].strip().strip("'\"")
    return out


def _parse(text: str) -> dict[str, str]:
    out = {}
    for line in text.splitlines():
        m = re.match(r"\s*(?:export\s+)?([A-Z][A-Z0-9_]*)\s*=\s*(.*)\s*$", line)
        if m and not line.lstrip().startswith("#"):
            out[m[1]] = m[2].strip().strip("'\"")
    return out


def _write(values: dict[str, str]) -> None:
    ENV_FILE.parent.mkdir(mode=stat.S_IRWXU, parents=True, exist_ok=True)
    ENV_FILE.write_text("".join(f"{k}={v}\n" for k, v in values.items()))
    ENV_FILE.chmod(stat.S_IRUSR | stat.S_IWUSR)  # 600: only this user can read the keys


def load() -> None:
    """Read the keys into the environment at startup. Variables already set in the shell win.
    Keys an older version saved in this copy's services/api/.env move to the per-user file once."""
    if not ENV_FILE.exists() and LEGACY_ENV_FILE.exists():
        _write(_parse(LEGACY_ENV_FILE.read_text()))
    if ENV_FILE.exists():
        for k, v in _parse(ENV_FILE.read_text()).items():
            os.environ.setdefault(k, v)


def status() -> dict[str, bool]:
    return {k: bool(os.environ.get(k, "").strip()) for k in ALLOWED}


def save(values: dict[str, str]) -> dict[str, bool]:
    """Set (non-empty) or clear (empty string) allowed settings, in the process and in the per-user file."""
    unknown = set(values) - set(ALLOWED)
    if unknown:
        raise ValueError(f"Unknown setting: {', '.join(sorted(unknown))}")
    for k, v in values.items():
        v = v.strip()
        if k == "AWS_REGION" and v and not re.fullmatch(r"[a-z]{2}(-[a-z]+)+-\d", v):
            raise ValueError("That isn't an AWS region (for example us-east-1).")
        if re.search(r"[\s'\"\\]", v):  # keys and names never contain these; refuse rather than mangle
            raise ValueError(f"{ALLOWED[k]} contains spaces or quotes; paste just the value.")
    current = _parse(ENV_FILE.read_text()) if ENV_FILE.exists() else {}
    for k, v in values.items():
        v = v.strip()
        if v:
            current[k] = v
            os.environ[k] = v
        else:
            current.pop(k, None)
            os.environ.pop(k, None)
    _write(current)
    return status()
