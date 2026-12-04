"""Bug fixes from the 2026-12-03 review: each test reproduces one finding."""

from trustory_api.transcribe import parse


def word(text: str, start: float, end: float) -> dict:
    return {"type": "pronunciation", "start_time": str(start), "end_time": str(end), "alternatives": [{"content": text, "confidence": "0.99"}]}


def test_aws_transcribe_reports_the_recording_length_so_playback_reaches_the_end():
    out = parse({"results": {"items": [word("Hello", 0.5, 1.0), word("goodbye", 95.0, 128.4)]}})
    assert out["duration"] == 128  # was missing, so playback stopped at the last turn's start + 10 s
