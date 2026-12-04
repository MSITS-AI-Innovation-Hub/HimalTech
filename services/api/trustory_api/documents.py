"""Text from written statements: .txt, .docx, .pdf (a scanned PDF has no text layer and is refused)."""

import zipfile
from pathlib import Path

from .store import BadInput

MAX_UNPACKED = 50_000_000  # a written statement is never near this; a zip bomb is far beyond it
MAX_PDF_PAGES = 1000
MAX_TEXT = 5_000_000


def extract_text(path: Path, name: str) -> str:
    suffix = Path(name).suffix.lower()
    if suffix in (".txt", ".text", ".md"):
        raw = path.read_bytes()
        # Word and Notepad on Windows often save UTF-16 with a byte-order mark; everything else is UTF-8.
        text = raw.decode("utf-16") if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else raw.decode("utf-8-sig", errors="replace")
    elif suffix == ".docx":
        try:
            with zipfile.ZipFile(path) as z:  # declared sizes bound what reading can unpack
                unpacked = sum(i.file_size for i in z.infolist())
        except zipfile.BadZipFile as e:
            raise BadInput("This Word file couldn't be read. Save it again as .docx, or paste the text.") from e
        if unpacked > MAX_UNPACKED:
            raise BadInput("This Word file is too large once opened. Paste the statement's text instead.")
        from docx import Document

        try:  # each Word paragraph is its own paragraph of the statement (blank line between)
            text = "\n\n".join(p.text for p in Document(str(path)).paragraphs if p.text.strip())
        except Exception as e:  # any parser failure on an untrusted file is the file's problem, not a crash
            raise BadInput("This Word file couldn't be read. Save it again as .docx, or paste the text.") from e
    elif suffix == ".pdf":
        from pypdf import PdfReader

        try:
            reader = PdfReader(str(path))
            if len(reader.pages) > MAX_PDF_PAGES:
                raise BadInput(f"This PDF has more than {MAX_PDF_PAGES} pages. Add the statement in parts.")
            parts: list[str] = []
            for page in reader.pages:
                parts.append(page.extract_text() or "")
                if sum(map(len, parts)) > MAX_TEXT:
                    raise BadInput("This PDF holds too much text for one statement. Add it in parts.")
        except BadInput:
            raise
        except Exception as e:
            raise BadInput("This PDF couldn't be read. Save it again, or paste the text.") from e
        text = "\n".join(parts)
    else:
        raise BadInput("Use a .txt, .docx or .pdf file for written statements.")
    text = "\n".join(line.rstrip() for line in text.replace("\r\n", "\n").split("\n")).strip()
    if not text:
        raise BadInput("No text found in this file. If it is a scan, type or paste the statement instead.")
    return text
