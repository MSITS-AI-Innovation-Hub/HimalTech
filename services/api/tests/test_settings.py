import os
import stat
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from trustory_api import settings
from trustory_api.app import app

PORTAL_MAC = '''export AWS_ACCESS_KEY_ID="ASIAEXAMPLEKEY"
export AWS_SECRET_ACCESS_KEY="abc/def+ghi="
export AWS_SESSION_TOKEN="IQoJb3JpZ2luX2VjEXAMPLE=="'''
PORTAL_WINDOWS = 'set AWS_ACCESS_KEY_ID=ASIAWIN\nset AWS_SECRET_ACCESS_KEY=s3cr3t\nset AWS_SESSION_TOKEN=tok'
PORTAL_POWERSHELL = '$Env:AWS_ACCESS_KEY_ID="ASIAPS"\n$Env:AWS_SECRET_ACCESS_KEY="s"\n$Env:AWS_SESSION_TOKEN="t"'
CREDS_FILE = '[123456789012_TruStory]\naws_access_key_id=ASIAFILE\naws_secret_access_key=s\naws_session_token=t'


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "ENV_FILE", tmp_path / ".env")
    monkeypatch.setattr(settings, "LEGACY_ENV_FILE", tmp_path / "no-old-copy.env")
    for k in settings.ALLOWED:
        monkeypatch.delenv(k, raising=False)


def test_keys_are_kept_per_user_not_per_copy_of_the_app(tmp_path, monkeypatch):
    # Every Claude Code session runs its own copy of the code; keys kept inside a copy made each new one ask again.
    code = Path(settings.__file__).resolve().parent.parent
    assert settings.USER_ENV_FILE == Path.home() / ".trustory" / ".env" and code not in settings.USER_ENV_FILE.parents
    old = tmp_path / "old-copy.env"
    old.write_text("AWS_BEARER_TOKEN_BEDROCK=ABSKold\n")
    monkeypatch.setattr(settings, "LEGACY_ENV_FILE", old)
    monkeypatch.setattr(settings, "ENV_FILE", tmp_path / "home" / ".trustory" / ".env")
    settings.load()  # first start after the move: the old copy's keys come along once
    assert os.environ["AWS_BEARER_TOKEN_BEDROCK"] == "ABSKold"
    assert settings.ENV_FILE.read_text() == "AWS_BEARER_TOKEN_BEDROCK=ABSKold\n"
    assert stat.S_IMODE(settings.ENV_FILE.stat().st_mode) == 0o600
    assert stat.S_IMODE(settings.ENV_FILE.parent.stat().st_mode) == 0o700
    old.write_text("AWS_BEARER_TOKEN_BEDROCK=ABSKstale\n")
    del os.environ["AWS_BEARER_TOKEN_BEDROCK"]
    settings.load()  # after that, the per-user file wins
    assert os.environ["AWS_BEARER_TOKEN_BEDROCK"] == "ABSKold"


@pytest.mark.parametrize("text,key_id", [(PORTAL_MAC, "ASIAEXAMPLEKEY"), (PORTAL_WINDOWS, "ASIAWIN"),
                                          (PORTAL_POWERSHELL, "ASIAPS"), (CREDS_FILE, "ASIAFILE")])
def test_every_portal_format_is_understood(text, key_id):
    got = settings.parse_pasted(text)
    assert got["AWS_ACCESS_KEY_ID"] == key_id and {"AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN"} <= set(got)


def test_saved_keys_are_owner_only_and_reloaded():
    settings.save(settings.parse_pasted(PORTAL_MAC))
    assert stat.S_IMODE(settings.ENV_FILE.stat().st_mode) == 0o600
    assert os.environ["AWS_SECRET_ACCESS_KEY"] == "abc/def+ghi="
    del os.environ["AWS_SECRET_ACCESS_KEY"]
    settings.load()  # what the service does at startup
    assert os.environ["AWS_SECRET_ACCESS_KEY"] == "abc/def+ghi="
    assert settings.save({"AWS_SESSION_TOKEN": ""})["AWS_SESSION_TOKEN"] is False  # empty clears


def test_bad_input_is_refused():
    with pytest.raises(ValueError):
        settings.save({"PATH": "/tmp"})
    with pytest.raises(ValueError):
        settings.save({"AWS_ACCESS_KEY_ID": "two words"})


def test_settings_api_never_returns_values_and_explains_transcription():
    client = TestClient(app)
    r = client.post("/api/v1/settings", json={"pasted": "export AWS_BEARER_TOKEN_BEDROCK=ABSKexample"})
    assert r.status_code == 200
    body = r.json()
    assert "ABSKexample" not in r.text and body["set"]["AWS_BEARER_TOKEN_BEDROCK"] is True
    assert body["health"]["auth"]["mode"] == "bedrock-api-key"
    assert body["health"]["speech"] == {"ready": True, "engine": "Voxtral on Amazon Bedrock"}  # the key alone transcribes
    assert client.post("/api/v1/settings", json={"pasted": "hello"}).status_code == 422
    assert "ABSKexample" not in client.get("/api/v1/settings").text
