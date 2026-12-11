"""Check local Markdown links in the EAAGP task-design directories.

Evidence sandbox / temp-tree copies (e.g. `evidence-*`, `sandbox-*`, `tmp-tree`)
are snapshots of a historical tree, not the current design-doc set. Links inside
them resolve against the snapshot, so scanning them produces thousands of
irrelevant "broken" links. Skip those directories (X4 tool card A).
"""
from __future__ import annotations

import re
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
LINK = re.compile(r"(?<!!)\[[^\]]*\]\(([^)]+)\)")
EXCLUDE_DIR_MARKERS = ("evidence", "sandbox", "tmp-tree", ".tmp")
checked = 0
broken: list[tuple[str, int, str]] = []

for directory in (ROOT / ".tasks/approved", ROOT / ".tasks/review"):
    for document in sorted(directory.rglob("*.md")):
        relative = document.relative_to(ROOT).as_posix()
        if any(marker in relative for marker in EXCLUDE_DIR_MARKERS):
            continue
        for line_number, line in enumerate(document.read_text(encoding="utf-8").splitlines(), 1):
            for match in LINK.finditer(line):
                raw = match.group(1).strip()
                if raw.startswith("<") and ">" in raw:
                    target = raw[1:raw.index(">")]
                else:
                    target = raw.split(maxsplit=1)[0]
                if not target or target.startswith("#") or "://" in target or target.startswith("mailto:"):
                    continue
                target = unquote(target.split("#", 1)[0])
                if not target:
                    continue
                resolved = Path(target) if Path(target).is_absolute() else document.parent / target
                checked += 1
                if not resolved.exists():
                    broken.append((relative, line_number, raw))

print(f"checkedLinks={checked} broken={len(broken)}")
for document, line_number, target in broken:
    print(f"BROKEN {document}:{line_number}: {target}")
raise SystemExit(1 if broken else 0)
