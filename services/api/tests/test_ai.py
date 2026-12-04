import os

import pytest
from botocore.exceptions import ClientError
from fastapi.testclient import TestClient

from trustory_api.app import app, get_llm
from trustory_api.bedrock import Bedrock, LLMError
from trustory_api.extract import ExtractionW, ExtractRequest, TimeW, extract, window
from trustory_api.verify import WITHHELD, VerifyRequest, VerifyW, verify

# Interview 7 of the web demo, as approved by the analyst (time, negation and name corrected).
INTERVIEW_7 = {
    "statement_id": "st7", "statement_label": "Interview 7",
    "interviewee": {"id": "lena", "name": "Lena Ortiz"},
    "roster": [{"id": i, "name": n} for i, n in [("dana", "Dana Whitfield"), ("marcus", "Marcus Hale"),
               ("mike", "Mike Torres"), ("jordan", "Jordan Price"), ("rosa", "Rosa Alvarez"),
               ("tom", "Tom Becker"), ("lena", "Lena Ortiz")]],
    "segments": [
        {"id": "s7-1", "role": "INVESTIGATOR", "t": 5, "text": "Ms. Ortiz, you run the night shift at Rapid Fuel?"},
        {"id": "s7-2", "role": "WITNESS", "t": 11, "text": "Yes. I was in the back office most of the evening."},
        {"id": "s7-3", "role": "INVESTIGATOR", "t": 40, "text": "Did you see Dana Whitfield that night?"},
        {"id": "s7-4", "role": "WITNESS", "t": 46, "text": "I saw her at pump four around eight fifteen. She paid cash."},
        {"id": "s7-5", "role": "INVESTIGATOR", "t": 95, "text": "Was anyone with her?"},
        {"id": "s7-6", "role": "WITNESS", "t": 101, "text": "No, she was alone. I didn't see anybody else in the car."},
        {"id": "s7-7", "role": "INVESTIGATOR", "t": 150, "text": "Did you see Marcus Hale?"},
        {"id": "s7-8", "role": "WITNESS", "t": 156, "text": "Marcus? No, I don't know him."},
    ],
}


class FakeConverse:
    def __init__(self, reply=None, error=None):
        self.reply, self.error, self.requests = reply, error, []

    def converse(self, **kw):
        self.requests.append(kw)
        if self.error:
            raise self.error
        return {"stopReason": "tool_use", "usage": {"inputTokens": 1000, "outputTokens": 200},
                "output": {"message": {"content": [{"toolUse": {"name": "submit", "input": self.reply}}]}}}


class FakeLLM:
    model = "fake"

    def __init__(self, reply):
        self.reply = reply

    def json(self, system, user, schema):
        return schema.model_validate(self.reply)


def mention(text, kind, hint=""):
    return {"text": text, "mention_type": kind, "resolved_name_hint": hint}


def time(phrase, start="", end="", kind="CLOCK_TIME", approx="APPROX", mer="UNSPECIFIED"):
    return {"phrase": phrase, "kind": kind, "approximator": approx, "start_clock": start, "end_clock": end, "meridiem": mer}


def claim(seg, quote, subject, times=(), predicate="PRESENT_AT", location=""):
    return {"predicate": predicate, "polarity": "AFFIRMED", "certainty": "HEDGED", "epistemic_basis": "FIRST_HAND",
            "subject": subject, "location": location, "times": list(times),
            "evidence": [{"segment": seg, "quote": quote}], "paraphrase": "p"}


def test_converse_request_is_forced_json_and_cached(tmp_path):
    fake = FakeConverse(reply={"claims": []})
    llm = Bedrock(model="m", client=fake, cache_dir=tmp_path, max_calls=5)
    assert llm.json("sys", "user", ExtractionW).claims == []
    assert llm.json("sys", "user", ExtractionW).claims == []  # second time from cache: no new call, no cost
    assert len(fake.requests) == 1
    req = fake.requests[0]
    assert req["toolConfig"]["toolChoice"] == {"tool": {"name": "submit"}}
    assert req["inferenceConfig"]["temperature"] == 0
    assert "$ref" not in str(req["toolConfig"]["tools"][0]["toolSpec"]["inputSchema"])
    assert llm.spend()["calls"] == 1 and llm.spend()["est_usd"] == 0.006


def test_call_cap_stops_spending(tmp_path):
    llm = Bedrock(model="m", client=FakeConverse(reply={"claims": []}), cache_dir=tmp_path, max_calls=1)
    llm.json("sys", "one", ExtractionW)
    with pytest.raises(LLMError) as e:
        llm.json("sys", "two", ExtractionW)
    assert e.value.code == "call_cap"


def test_aws_errors_keep_their_code(tmp_path):
    denied = ClientError({"Error": {"Code": "AccessDeniedException", "Message": "not available"}}, "Converse")
    llm = Bedrock(model="m", client=FakeConverse(error=denied), cache_dir=tmp_path)
    with pytest.raises(LLMError) as e:
        llm.json("sys", "user", ExtractionW)
    assert e.value.code == "AccessDeniedException"
    assert "Check model access" in e.value.detail and "(AWS: not available)" in e.value.detail  # plain hint + AWS's own words


def test_extract_grounds_quotes_and_resolves_people_in_code():
    reply = {"claims": [
        claim("S4", "I saw her at pump four around eight fifteen", mention("her", "PRONOUN", "Dana Whitfield"),
              [time("around eight fifteen", "8:15")], location="Rapid Fuel"),
        claim("S2", "I was in the back office most of the evening", mention("I", "FIRST_PERSON"),
              [time("most of the evening", kind="VAGUE", approx="NONE")]),
        claim("S6", "she was by herself", mention("she", "PRONOUN", "Dana Whitfield")),  # paraphrased quote
        claim("S1", "you run the night shift at Rapid Fuel", mention("you", "PRONOUN", "Lena Ortiz")),  # investigator
        claim("S8", "I don't know him", mention("I", "FIRST_PERSON")),
        claim("S6", "she was alone", mention("she", "PRONOUN", "Dana")),
        claim("S8", "No", mention("I", "FIRST_PERSON")),  # a one-word answer can't stand alone as a claim
    ]}
    out = extract(ExtractRequest(**INTERVIEW_7), FakeLLM(reply))
    by_quote = {c["quote"]: c for c in out["claims"]}
    sighting = by_quote["I saw her at pump four around eight fifteen"]
    assert sighting["subject"] == "dana" and sighting["segmentId"] == "s7-4"
    assert sighting["time"] == {"phrase": "around eight fifteen", "envelope": ["20:05", "20:25"]}
    assert sighting["flags"] == ["PM inferred"]
    assert by_quote["I was in the back office most of the evening"]["subject"] == "lena"  # "I" from the mapping
    assert by_quote["I was in the back office most of the evening"]["time"]["relative"] is True
    assert by_quote["she was alone"]["subject"] == "dana"  # first name matches one roster person
    assert sorted(d["reason"] for d in out["dropped"]) == ["quote not found verbatim", "quote too short to stand alone", "spoken by the investigator"]


def test_time_windows_follow_the_incident_window():
    inc = (19 * 60, 23 * 60 + 30)
    assert window(TimeW(**time("from around 8 until 9", "8:00", "9:00", "CLOCK_RANGE")), inc) == {
        "envelope": ["19:50", "21:10"], "core": ["20:10", "20:50"], "flags": ["PM inferred"]}
    assert window(TimeW(**time("at 8:40", "8:40", approx="EXACT")), inc)["envelope"] == ["20:39", "20:41"]
    assert window(TimeW(**time("at 3", "3:00")), inc) is None  # neither 3 AM nor 3 PM is near the incident
    assert window(TimeW(**time("at 9 in the morning", "9:00", mer="AM")), inc)["envelope"] == ["08:50", "09:10"]


def test_verify_withholds_judgement_language():
    view = {"statement": "Interview 5", "speaker": "Witness", "quote": "q", "paraphrase": "p", "time": "", "place": "", "context": []}
    reply = {"relation": "CONTRADICTS", "conflict_type": "TEMPORAL", "confidence": "MEDIUM",
             "rationale": "One witness is clearly lying about the time.", "alternative_reconciliation": "Different evenings."}
    out = verify(VerifyRequest(a=view, b=view), FakeLLM(reply))
    assert out["rationale"] == WITHHELD and out["alternative_reconciliation"] == "Different evenings."
    VerifyW.model_validate({k: v for k, v in out.items() if k != "model"})


def test_http_routes_and_error_shape():
    client = TestClient(app)
    app.dependency_overrides[get_llm] = lambda: FakeLLM({"claims": []})
    try:
        assert client.post("/api/v1/ai/extract", json=INTERVIEW_7).json() == {"claims": [], "dropped": [], "model": "fake"}

        class Down:
            model = "m"

            def json(self, *a):
                raise LLMError("AccessDeniedException", "not available")

        app.dependency_overrides[get_llm] = lambda: Down()
        r = client.post("/api/v1/ai/extract", json=INTERVIEW_7)
        assert r.status_code == 502 and r.json() == {"code": "AccessDeniedException", "detail": "not available"}
    finally:
        app.dependency_overrides.clear()
    assert set(client.get("/api/v1/ai/health").json()) == {"model", "region", "auth", "speech", "spend"}


# ── Live: real Amazon Bedrock. Costs money (about $0.02–0.05 for both). Run with TRUSTORY_LIVE=1. ─────────
live = pytest.mark.skipif(os.environ.get("TRUSTORY_LIVE") != "1", reason="set TRUSTORY_LIVE=1 to call AWS Bedrock")


@pytest.fixture(scope="module")
def bedrock(tmp_path_factory):
    llm = Bedrock(cache_dir=tmp_path_factory.mktemp("live-cache"), max_calls=2)  # fresh cache: really calls AWS
    yield llm
    print(f"\nlive spend: {llm.spend()}")


@pytest.mark.live
@live
def test_live_extract_interview_7(bedrock):
    out = extract(ExtractRequest(**INTERVIEW_7), bedrock)
    segs = {s["id"]: s["text"] for s in INTERVIEW_7["segments"]}
    assert out["claims"], out
    assert all(c["quote"] in segs[c["segmentId"]] for c in out["claims"])  # P2 holds on real output
    sightings = [c for c in out["claims"] if c["subject"] == "dana" and c.get("time", {}).get("envelope")]
    assert any(c["time"]["envelope"][0] <= "20:15" <= c["time"]["envelope"][1] for c in sightings), out


@pytest.mark.live
@live
def test_live_verify_two_gas_station_sightings(bedrock):
    a = {"statement": "Interview 5", "speaker": "Witness (Rosa Alvarez)", "quote": "I saw her at the gas station about eight twenty",
         "paraphrase": "Dana Whitfield was at the Rapid Fuel gas station around 8:20 PM.", "time": "about eight twenty (8:10-8:30 PM)",
         "place": "Rapid Fuel", "context": ["Investigator: Did you see Dana Whitfield? This is her photo."]}
    b = {"statement": "Interview 7", "speaker": "Witness (Lena Ortiz)", "quote": "I saw her at pump four around eight fifteen",
         "paraphrase": "Dana Whitfield was at the Rapid Fuel pumps around 8:15 PM.", "time": "around eight fifteen (8:05-8:25 PM)",
         "place": "Rapid Fuel", "context": ["Investigator: Did you see Dana Whitfield that night?"]}
    out = verify(VerifyRequest(a=a, b=b), bedrock)
    assert out["relation"] in ("CORROBORATES", "COMPATIBLE"), out


def test_claims_about_things_keep_what_they_are_about():
    req = {**INTERVIEW_7, "segments": [{"id": "x1", "role": "WITNESS", "t": 0, "text": "At eight ten p.m., I saw a red delivery van outside Cypress Market."}]}
    reply = {"claims": [claim("S1", "I saw a red delivery van outside Cypress Market", mention("delivery van", "DESCRIPTION"),
                              [time("At eight ten p.m.", "8:10", approx="EXACT", mer="PM")], predicate="OBSERVED_ATTRIBUTE", location="Cypress Market")]}
    c = extract(ExtractRequest(**req), FakeLLM(reply))["claims"][0]
    assert c["about"] == "delivery van" and c["subject"] is None and "unresolved" not in c
    assert c["time"]["envelope"] == ["20:09", "20:11"]
