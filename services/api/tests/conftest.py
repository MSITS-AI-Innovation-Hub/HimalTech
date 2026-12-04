"""Tests never touch the user's real ~/.trustory: cases and the AI answer cache go to a throwaway folder.
(Keys still come from ~/.trustory/.env, so `TRUSTORY_LIVE=1 uv run pytest -m live` can reach Bedrock.)"""

import os
import tempfile

_scratch = tempfile.mkdtemp(prefix="trustory-tests-")
os.environ["TRUSTORY_DATA"] = os.path.join(_scratch, "data")
os.environ["TRUSTORY_CACHE"] = os.path.join(_scratch, "cache")
