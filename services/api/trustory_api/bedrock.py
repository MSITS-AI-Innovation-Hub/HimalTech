"""Amazon Bedrock Converse client (spec §3.3, §8.5): schema-constrained JSON, content-addressed cache, call cap.

Login: boto3 picks up either an AWS SSO profile (AWS_PROFILE, e.g. after `aws sso login`) or a
Bedrock API key (AWS_BEARER_TOKEN_BEDROCK). Nothing here reads or stores credentials itself.
"""

import hashlib
import json
import os
import threading
from pathlib import Path
from typing import Any, Protocol, TypeVar

import boto3
from botocore.exceptions import BotoCoreError, ClientError
from pydantic import BaseModel, ValidationError

T = TypeVar("T", bound=BaseModel)

MODEL = os.environ.get("TRUSTORY_MODEL", "us.anthropic.claude-sonnet-4-5-20250929-v1:0")
REGION = os.environ.get("AWS_REGION", "us-east-1")
# shortcut: Sonnet 4.5 list price per million tokens (input, output); only used for the spend estimate.
PRICE_PER_M = (3.0, 15.0)
CACHE_DIR = Path(os.environ.get("TRUSTORY_CACHE", Path.home() / ".trustory" / "cache" / "llm"))  # shared by every copy


class LLMError(Exception):
    def __init__(self, code: str, detail: str):
        super().__init__(detail)
        self.code, self.detail = code, detail


# The AWS failures people actually hit, said plainly with what to do (the AWS code is kept for support).
HINTS = {
    "ExpiredToken": "Your AWS keys have expired. Paste fresh ones from the AWS access portal in Connect AWS.",
    "ExpiredTokenException": "Your AWS keys have expired. Paste fresh ones from the AWS access portal in Connect AWS.",
    "UnrecognizedClientException": "AWS didn't recognise these keys. Paste them again from the AWS access portal in Connect AWS.",
    "InvalidClientTokenId": "AWS didn't recognise these keys. Paste them again from the AWS access portal in Connect AWS.",
    "NoCredentialsError": "No AWS login yet. Open Connect AWS on the Cases page.",
    "AccessDeniedException": "AWS refused: this login can't use that model or service. Check model access in Bedrock, or choose another model in Connect AWS.",
}


def aws_failure(code: str, message: str) -> "LLMError":
    hint = HINTS.get(code)
    return LLMError(code, f"{hint} (AWS: {message})" if hint else message)


class LLM(Protocol):
    model: str

    def json(self, system: str, user: str, schema: type[T]) -> T: ...


def inline_schema(model: type[BaseModel]) -> dict[str, Any]:
    """Pydantic emits $defs/$ref; resolve them so the tool schema is one plain object."""
    root = model.model_json_schema()
    defs = root.pop("$defs", {})

    def walk(node: Any) -> Any:
        if isinstance(node, dict):
            if "$ref" in node:
                return walk(defs[node["$ref"].split("/")[-1]])
            return {k: walk(v) for k, v in node.items() if k != "title"}
        if isinstance(node, list):
            return [walk(x) for x in node]
        return node

    return walk(root)


class CachedLLM:
    """Shared behaviour for every text provider: content-addressed cache (P10), a hard call cap,
    schema validation of the model's JSON, and a running spend estimate."""

    model = ""
    provider = ""

    def __init__(self, max_calls: int | None, cache_dir: Path):
        self.cache_dir = cache_dir
        self.max_calls = max_calls if max_calls is not None else int(os.environ.get("TRUSTORY_MAX_CALLS", "60"))
        self.calls = self.input_tokens = self.output_tokens = 0
        self._lock = threading.Lock()

    def _send(self, system: str, user: str, tool_schema: dict[str, Any]) -> tuple[Any, int, int]:
        """One paid request: returns (json data, input tokens, output tokens)."""
        raise NotImplementedError

    def spend(self) -> dict[str, Any]:
        usd = (self.input_tokens * PRICE_PER_M[0] + self.output_tokens * PRICE_PER_M[1]) / 1e6
        return {"calls": self.calls, "max_calls": self.max_calls, "input_tokens": self.input_tokens,
                "output_tokens": self.output_tokens, "est_usd": round(usd, 4)}

    def json(self, system: str, user: str, schema: type[T]) -> T:
        tool_schema = inline_schema(schema)
        key = hashlib.sha256(json.dumps([self.model, system, user, tool_schema], sort_keys=True).encode()).hexdigest()
        cached = self.cache_dir / f"{key}.json"
        if cached.exists():  # identical inputs replay the stored answer instead of paying again
            return schema.model_validate_json(cached.read_text())
        with self._lock:
            if self.calls >= self.max_calls:
                raise LLMError("call_cap", f"Stopped at the limit of {self.max_calls} model calls (TRUSTORY_MAX_CALLS).")
            self.calls += 1
        data, tokens_in, tokens_out = self._send(system, user, tool_schema)
        with self._lock:
            self.input_tokens += tokens_in
            self.output_tokens += tokens_out
        try:
            result = schema.model_validate(data)
        except ValidationError as e:
            raise LLMError("bad_output", f"Model JSON did not match the schema: {e.error_count()} problem(s).") from e
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        cached.write_text(result.model_dump_json())
        return result


class Bedrock(CachedLLM):
    provider = "Amazon Bedrock"

    def __init__(self, model: str = MODEL, region: str = REGION, client: Any = None,
                 max_calls: int | None = None, cache_dir: Path = CACHE_DIR):
        super().__init__(max_calls, cache_dir)
        self.model, self.region, self._client = model, region, client

    @property
    def client(self) -> Any:
        if self._client is None:
            self._client = boto3.client("bedrock-runtime", region_name=self.region)
        return self._client

    def reconfigure(self) -> None:
        """Pick up changed settings (new keys, region or model) without restarting the service."""
        self.model = os.environ.get("TRUSTORY_MODEL") or MODEL
        self.region = os.environ.get("AWS_REGION") or REGION
        self._client = None

    def auth(self) -> dict[str, Any]:
        """Which login is in use and whether credentials resolve. Never returns the credentials."""
        if os.environ.get("AWS_BEARER_TOKEN_BEDROCK"):
            return {"mode": "bedrock-api-key", "ready": True}
        mode = f"aws-profile:{os.environ['AWS_PROFILE']}" if os.environ.get("AWS_PROFILE") else "default-chain"
        try:
            ready = boto3.Session().get_credentials() is not None
            return {"mode": mode, "ready": ready, **({} if ready else {"reason": "No AWS credentials found"})}
        except BotoCoreError as e:  # e.g. expired SSO token
            return {"mode": mode, "ready": False, "reason": type(e).__name__}

    def _send(self, system: str, user: str, tool_schema: dict[str, Any]) -> tuple[Any, int, int]:
        try:
            resp = self.client.converse(
                modelId=self.model,
                system=[{"text": system}],
                messages=[{"role": "user", "content": [{"text": user}]}],
                inferenceConfig={"temperature": 0, "maxTokens": 8000},  # room for a long interview's claims
                toolConfig={
                    "tools": [{"toolSpec": {"name": "submit", "description": "Return the result.",
                                            "inputSchema": {"json": tool_schema}}}],
                    "toolChoice": {"tool": {"name": "submit"}},
                },
            )
        except ClientError as e:
            err = e.response.get("Error", {})
            raise aws_failure(err.get("Code", "aws_error"), err.get("Message", str(e))) from e
        except BotoCoreError as e:
            raise aws_failure(type(e).__name__, str(e)) from e
        usage = resp.get("usage", {})
        blocks = resp.get("output", {}).get("message", {}).get("content", [])
        data = next((b["toolUse"]["input"] for b in blocks if "toolUse" in b), None)
        if data is None:
            raise LLMError("no_structured_output", f"Model stopped with {resp.get('stopReason')} and no JSON.")
        return data, usage.get("inputTokens", 0), usage.get("outputTokens", 0)
