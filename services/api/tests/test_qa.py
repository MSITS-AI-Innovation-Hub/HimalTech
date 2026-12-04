"""QA pass 2026-12-03 (docs/qa/2026-12-03-qa-pass.md): each test reproduces one finding."""

import json

import pytest
from fastapi.testclient import TestClient

from trustory_api import store
from trustory_api.app import app, get_llm
from trustory_api.extract import ExtractRequest, extract


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "DATA", tmp_path)
    return TestClient(app)


def new_case(client, **kw):
    body = {"title": "Case", "date": "2026-03-14", "start": "19:00", "end": "23:30", **kw}
    return client.post("/api/v1/cases", json=body)


def test_A1_a_new_case_never_replaces_an_existing_one(client, monkeypatch):
    ids = iter(["AAAA", "AAAA", "BBBB"])  # the first two draws collide
    monkeypatch.setattr(store.secrets, "token_hex", lambda n: next(ids))
    a = new_case(client, title="First").json()
    b = new_case(client, title="Second").json()
    assert a["id"] != b["id"]
    assert client.get(f"/api/v1/cases/{a['id']}").json()["title"] == "First"


def test_A2_a_malformed_save_is_refused_and_cannot_break_the_list(client):
    c = new_case(client).json()
    assert client.put(f"/api/v1/cases/{c['id']}", json={"version": 1, "doc": {}}).status_code == 422
    bad = {**c, "incident": "tonight"}
    assert client.put(f"/api/v1/cases/{c['id']}", json={"version": 1, "doc": bad}).status_code == 422
    (store.DATA / "cases" / "TS-BROKEN-0000.json").write_text("{}")  # a file damaged some other way
    r = client.get("/api/v1/cases")
    assert r.status_code == 200 and [x["id"] for x in r.json()] == [c["id"]]


def test_A3_unencodable_text_is_refused_cleanly(client):
    r = client.post("/api/v1/cases", content=b'{"title":"\\ud800","date":"2026-03-14","start":"19:00","end":"23:30"}',
                    headers={"content-type": "application/json"})
    assert r.status_code == 422
    assert not list((store.DATA / "cases").glob("*.tmp")) if (store.DATA / "cases").exists() else True


def test_A4_re_uploading_the_same_bytes_answers_with_what_is_stored(client):
    first = client.post("/api/v1/files", files={"file": ("statement.txt", b"hello there")}).json()
    again = client.post("/api/v1/files", files={"file": ("other.pdf", b"hello there")}).json()
    assert again["name"] == first["name"] == "statement.txt"


def test_A8_impossible_dates_and_times_are_refused(client):
    assert new_case(client, date="2026-13-45").status_code == 422
    assert new_case(client, start="99:99").status_code == 422


def test_A8b_incident_windows_may_cross_midnight(client):
    assert new_case(client, start="22:00", end="02:00").status_code == 201


def test_U1_people_are_unique_whatever_their_capitals(client):
    c = new_case(client, people=["Dana Whitfield", "dana whitfield", " DANA WHITFIELD "]).json()
    assert [p["name"] for p in c["people"]] == ["Dana Whitfield"]


def test_A9_validation_errors_are_problem_json_without_echoing_input(client):
    r = client.post("/api/v1/cases", json={"title": "x" * 5000, "date": 5})
    assert r.status_code == 422 and r.json()["code"] == "bad_input" and "x" * 100 not in r.text
    deep = b"[" * 100_000 + b"]" * 100_000
    assert client.post("/api/v1/cases", content=deep, headers={"content-type": "application/json"}).status_code == 422


def test_A10_save_version_must_be_a_whole_number(client):
    c = new_case(client).json()
    assert client.put(f"/api/v1/cases/{c['id']}", json={"version": "1", "doc": c}).status_code == 422


class OneCall:
    calls = 0

    def json(self, system, user, schema):
        OneCall.calls += 1
        return schema.model_validate({"claims": []})


def request(**kw):
    base = {"statement_id": "st1", "statement_label": "Interview 1", "interviewee": {"id": "lena", "name": "Lena Ortiz"},
            "roster": [{"id": "lena", "name": "Lena Ortiz"}], "incident_start": "19:00", "incident_end": "23:30",
            "segments": [{"id": "s1", "role": "WITNESS", "t": 0, "text": "I saw her around eleven."}]}
    return {**base, **kw}


def test_A6_bad_extract_input_is_refused_before_any_paid_call(client):
    app.dependency_overrides[get_llm] = OneCall
    OneCall.calls = 0
    try:
        assert client.post("/api/v1/ai/extract", json=request(incident_start="7pm")).status_code == 422
        assert client.post("/api/v1/ai/extract", json=request(roster=[{"id": "x", "name": "  "}])).status_code == 422
        assert OneCall.calls == 0
    finally:
        app.dependency_overrides.clear()


def test_A7_vague_times_are_placed_in_a_window_that_crosses_midnight():
    from trustory_api.extract import TimeW, window
    t = TimeW.model_validate({"phrase": "around eleven", "kind": "CLOCK_TIME", "start_clock": "11", "end_clock": "", "approximator": "APPROX", "meridiem": "UNSPECIFIED"})
    assert window(t, (22 * 60, 2 * 60 + 1440))["envelope"] == ["22:50", "23:10"]  # 22:00–02:00 the next day
    half_past_twelve = t.model_copy(update={"start_clock": "12:30"})
    assert window(half_past_twelve, (22 * 60, 2 * 60 + 1440))["envelope"] == ["24:20", "24:40"]  # after midnight


def test_A10_text_files_saved_as_utf16_read_correctly(tmp_path):
    from trustory_api.documents import extract_text
    f = tmp_path / "s.txt"
    f.write_bytes("Café at eight".encode("utf-16"))
    assert extract_text(f, "s.txt") == "Café at eight"


def test_A10_downloads_are_never_sniffed_into_pages(client):
    sha = client.post("/api/v1/files", files={"file": ("x.html", b"<script>1</script>", "text/html")}).json()["sha256"]
    assert client.get(f"/api/v1/files/{sha}").headers["x-content-type-options"] == "nosniff"
