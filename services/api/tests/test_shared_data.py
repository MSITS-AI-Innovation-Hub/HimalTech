"""Cases are kept per user, not per copy of the code: every copy (and every Claude Code worktree) sees the same cases."""

import json
from pathlib import Path

from trustory_api import bedrock, store


def test_cases_and_ai_cache_live_in_one_place_for_every_copy():
    code = Path(store.__file__).resolve().parent.parent
    assert store.USER_DATA == Path.home() / ".trustory" / "data" and code not in store.USER_DATA.parents
    assert code not in bedrock.CACHE_DIR.parents  # a copy never pays again for an answer another copy already got


def test_a_copys_own_cases_are_brought_in_without_overwriting_anything(tmp_path, monkeypatch):
    shared, old = tmp_path / "shared", tmp_path / "old-copy-var"
    (old / "cases").mkdir(parents=True)
    (old / "files").mkdir()
    (old / "cases" / "TS-A.json").write_text(json.dumps({"id": "TS-A", "title": "old copy"}))
    (old / "cases" / "TS-B.json").write_text(json.dumps({"id": "TS-B", "title": "stale"}))
    (old / "files" / "abc").write_bytes(b"evidence")
    (shared / "cases").mkdir(parents=True)
    (shared / "cases" / "TS-B.json").write_text(json.dumps({"id": "TS-B", "title": "newer, shared"}))
    monkeypatch.setattr(store, "DATA", shared)
    monkeypatch.setattr(store, "LEGACY_DATA", old)
    assert store.bring_in_legacy() == 2  # TS-A and the file; TS-B already exists
    assert json.loads((shared / "cases" / "TS-A.json").read_text())["title"] == "old copy"
    assert json.loads((shared / "cases" / "TS-B.json").read_text())["title"] == "newer, shared"
    assert (shared / "files" / "abc").read_bytes() == b"evidence"
    assert (old / "cases" / "TS-A.json").exists()  # copied, never moved: the old copy keeps its files
    assert store.bring_in_legacy() == 0  # nothing new the second time
