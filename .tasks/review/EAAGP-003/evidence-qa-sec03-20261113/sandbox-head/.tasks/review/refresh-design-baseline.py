"""Refresh or verify the EAAGP four-domain design-evidence baseline.

This hashes design documents and DESIGN-E0 evidence only. It does not create a
Git commit, approve a design, or run production tests.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BASELINE_REL = ".tasks/approved/FOUR-DOMAIN-DESIGN-BASELINE.json"
BASELINE = ROOT / BASELINE_REL
FIXED_FILES = ("AGENTS.md", "README.md", "CONTRIBUTING.md", ".tasks/README.md")
SCOPED_DIRECTORIES = ("docs", ".tasks/approved", ".tasks/review")


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def scoped_files() -> list[Path]:
    paths = {ROOT / name for name in FIXED_FILES if (ROOT / name).is_file()}
    for directory in SCOPED_DIRECTORIES:
        for path in (ROOT / directory).rglob("*"):
            if not path.is_file():
                continue
            relative = path.relative_to(ROOT)
            if relative.as_posix() == BASELINE_REL:
                continue
            if path.name in {".gitkeep", ".DS_Store", ".env"}:
                continue
            if "__pycache__" in relative.parts or path.suffix in {".pyc", ".pyo"}:
                continue
            paths.add(path)
    return sorted(paths, key=lambda item: item.relative_to(ROOT).as_posix())


def current_entries() -> list[dict[str, object]]:
    return [
        {
            "path": path.relative_to(ROOT).as_posix(),
            "bytes": path.stat().st_size,
            "sha256": digest(path),
        }
        for path in scoped_files()
    ]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="verify scope and hashes without rewriting")
    args = parser.parse_args()

    previous = json.loads(BASELINE.read_text(encoding="utf-8"))
    old_entries = {item["path"]: item for item in previous["files"]}
    entries = current_entries()
    new_entries = {item["path"]: item for item in entries}
    added = sorted(set(new_entries) - set(old_entries))
    removed = sorted(set(old_entries) - set(new_entries))
    changed = sorted(
        path for path in set(new_entries) & set(old_entries)
        if new_entries[path]["sha256"] != old_entries[path]["sha256"]
    )

    if args.check:
        actual_entries = {item["path"]: item for item in current_entries()}
        registered = previous["files"]
        registered_paths = {item["path"] for item in registered}
        actual_paths = set(actual_entries)
        missing = sorted(registered_paths - actual_paths)
        unregistered = sorted(actual_paths - registered_paths)
        mismatched = sorted(
            item["path"] for item in registered
            if item["path"] in actual_entries
            and (
                item["sha256"] != actual_entries[item["path"]]["sha256"]
                or item["bytes"] != actual_entries[item["path"]]["bytes"]
            )
        )
        print(
            f"baselineFiles={len(registered)} actualFiles={len(actual_entries)} "
            f"missing={len(missing)} unregistered={len(unregistered)} mismatched={len(mismatched)}"
        )
        for label, paths in (("missing", missing), ("unregistered", unregistered), ("mismatched", mismatched)):
            for path in paths:
                print(f"{label}: {path}")
        return 1 if missing or unregistered or mismatched else 0

    payload = dict(previous)
    payload["capturedAt"] = datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds")
    payload["baseCommit"] = subprocess.check_output(
        ["git", "rev-parse", "HEAD"], cwd=ROOT, text=True
    ).strip()
    scope = list(previous.get("documentScope", []))
    for item in (
        "C-01～C-07 跨域联合评审报告、检查脚本、结构化结果与 19-wave 共享文件顺序",
        "四领域设计证据基线刷新与范围／哈希校验脚本",
        "SEC Action 注册表、返工响应、幂等草案向量及 2026-11-09 联合复审证据",
    ):
        if item not in scope:
            scope.append(item)
    payload["documentScope"] = scope
    outdated_notes = {
        "EAAGP-003 Manager 设计验收为 CHANGES_REQUIRED（P1 × 4、P2 × 4），任务保持 REVIEW；DESIGN-E0 15/15 PASS 不抵消跨对象契约缺陷，也不是 QA／Human ACCEPTED。",
        "C-01～C-07 联合评审为 CHANGES_REQUIRED：C-01～C-06 保持开放，C-07 仅共享文件顺序设计对齐；W00 不得退出，不授权生产实施。",
    }
    notes = [note for note in previous.get("notes", []) if note not in outdated_notes]
    current_notes = [
        "2026-11-09 SEC Manager 复审为 PASS（P1=0、P2=0）；三域 DESIGN-E0 为 46/46 PASS，仍不是生产测试、QA 或 Human ACCEPTED。",
        "2026-11-09 联合复审为 CHANGES_REQUIRED：C-01、C-02、C-04、C-05、C-06 开放，C-03、C-07 设计对齐；W00 不得退出，不授权生产实施。",
    ]
    for note in current_notes:
        if note not in notes:
            notes.append(note)
    payload["notes"] = notes
    payload["fileCount"] = len(entries)
    payload["files"] = entries
    BASELINE.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(
        f"previousFiles={len(old_entries)} baselineFiles={len(entries)} "
        f"added={len(added)} removed={len(removed)} changed={len(changed)}"
    )
    for label, paths in (("added", added), ("removed", removed), ("changed", changed)):
        for path in paths:
            print(f"{label}: {path}")
    print(f"baseline={BASELINE_REL}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
