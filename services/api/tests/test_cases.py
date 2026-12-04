import io

import pytest
from docx import Document
from fastapi.testclient import TestClient

from trustory_api import store
from trustory_api.app import app
from trustory_api.transcribe import parse, risk_kind, transcribe
from trustory_api.bedrock import LLMError


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "DATA", tmp_path)
    return TestClient(app)


def test_create_list_save_and_refuse_stale_saves(client):
    r = client.post("/api/v1/cases", json={"title": "Hardy Street", "date": "2026-03-14", "start": "19:00", "end": "23:30",
                                           "people": ["Dana Whitfield", " ", "Dana Whitfield", "Mike Torres"]})
    assert r.status_code == 201
    case = r.json()
    assert case["version"] == 1 and case["statements"] == []
    assert [p["name"] for p in case["people"]] == ["Dana Whitfield", "Mike Torres"]
    assert [c["id"] for c in client.get("/api/v1/cases").json()] == [case["id"]]

    saved = client.put(f"/api/v1/cases/{case['id']}", json={"version": 1, "doc": {**case, "title": "Renamed"}}).json()
    assert saved["version"] == 2 and saved["title"] == "Renamed"
    stale = client.put(f"/api/v1/cases/{case['id']}", json={"version": 1, "doc": case})
    assert stale.status_code == 409 and stale.json()["code"] == "VERSION_CONFLICT"
    assert client.get(f"/api/v1/cases/{case['id']}").json()["title"] == "Renamed"


def test_bad_input_and_unknown_ids(client):
    assert client.post("/api/v1/cases", json={"title": " ", "date": "2026-03-14", "start": "19:00", "end": "23:30"}).status_code == 422
    assert client.get("/api/v1/cases/..%2Fsecrets").status_code == 404
    assert client.get("/api/v1/files/" + "0" * 64).status_code == 404


def test_files_are_write_once_and_text_is_read(client):
    doc = Document()
    doc.add_paragraph("Witness statement of Tom Becker.")
    doc.add_paragraph("I saw Dana pull out of the driveway around ten after eight.")
    buf = io.BytesIO()
    doc.save(buf)
    up = client.post("/api/v1/files", files={"file": ("tom.docx", buf.getvalue(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")})
    assert up.status_code == 201
    meta = up.json()
    again = client.post("/api/v1/files", files={"file": ("copy.docx", buf.getvalue(), "x/y")}).json()
    assert again["sha256"] == meta["sha256"]
    assert client.get(f"/api/v1/files/{meta['sha256']}").content == buf.getvalue()  # original bytes, unchanged
    text = client.post(f"/api/v1/files/{meta['sha256']}/text").json()["text"]
    assert text == "Witness statement of Tom Becker.\n\nI saw Dana pull out of the driveway around ten after eight."

    img = client.post("/api/v1/files", files={"file": ("photo.jpg", b"\xff\xd8\xff", "image/jpeg")}).json()
    r = client.post(f"/api/v1/files/{img['sha256']}/text")
    assert r.status_code == 422 and ".docx" in r.json()["detail"]


def test_transcribe_output_becomes_turns_and_risk_words():
    def word(w, conf=0.99, spk="spk_0", t="1.0"):
        return {"type": "pronunciation", "start_time": t, "speaker_label": spk, "alternatives": [{"content": w, "confidence": str(conf)}]}

    def punct(p):
        return {"type": "punctuation", "alternatives": [{"content": p}]}

    result = {"results": {"items": [
        word("Did"), word("you"), word("see"), word("Dana", 0.5), punct("?"),
        word("I", spk="spk_1", t="5.2"), word("saw", spk="spk_1"), word("her", spk="spk_1"), word("around", spk="spk_1"),
        word("eight", 0.4, "spk_1"), word("fifty", 0.38, "spk_1"), punct("."), word("I", spk="spk_1"), word("did", 0.52, "spk_1"),
        word("not", 0.9, "spk_1"), word("stay", 0.3, "spk_1"), punct("."),
    ]}}
    out = parse(result)
    assert [(s["speaker"], s["t"], s["text"]) for s in out["segments"]] == [
        ("spk_0", 1, "Did you see Dana?"), ("spk_1", 5, "I saw her around eight fifty. I did not stay.")]
    assert [(t["heard"], t["kind"], t["segment"]) for t in out["tokens"]] == [
        ("Dana", "Name", 0), ("eight", "Time", 1), ("fifty", "Time", 1)]  # "stay" is uncertain but not a risk word
    assert risk_kind("didn't", False) == "Negation" and risk_kind("Then", True) is None


def test_transcribe_job_round_trip(tmp_path, monkeypatch):
    monkeypatch.setenv("TRUSTORY_TRANSCRIBE_BUCKET", "bucket")
    audio = tmp_path / "a"
    audio.write_bytes(b"x")

    class S3:
        def upload_file(self, path, bucket, key):
            self.args = (bucket, key)

    class Tr:
        calls = 0

        def start_transcription_job(self, **kw):
            self.kw = kw

        def get_transcription_job(self, TranscriptionJobName):
            self.calls += 1
            status = "COMPLETED" if self.calls > 1 else "IN_PROGRESS"
            return {"TranscriptionJob": {"TranscriptionJobStatus": status, "Transcript": {"TranscriptFileUri": "https://x"}}}

    s3, tr = S3(), Tr()
    out = transcribe(audio, "a" * 64, "rec.webm", s3=s3, client=tr, poll_s=0,
                     fetch=lambda url: {"results": {"items": [{"type": "pronunciation", "start_time": "0.5", "alternatives": [{"content": "Hello", "confidence": "0.99"}]}]}})
    assert s3.args == ("bucket", "trustory/" + "a" * 64 + ".webm")
    assert tr.kw["Settings"]["ShowSpeakerLabels"] is True and tr.kw["MediaFormat"] == "webm"
    assert out["segments"][0]["text"] == "Hello"


def test_transcribe_needs_a_bucket(tmp_path, monkeypatch):
    monkeypatch.delenv("TRUSTORY_TRANSCRIBE_BUCKET", raising=False)
    with pytest.raises(LLMError) as e:
        transcribe(tmp_path, "a" * 64, "rec.webm")
    assert e.value.code == "transcribe_not_configured"
