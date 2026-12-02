#!/usr/bin/env python3
"""Read-only scanner for recent unmerged remote branches and cross-author overlaps.

Designed for multi-developer parallel Git workflows using `wip/` draft branches
and `feat/` delivery branches. Performs strictly read-only git queries (`for-each-ref`
and `diff --name-only`) without modifying working tree, index, or remote refs.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import time
from pathlib import Path


DEFAULT_MIGRATION_PATTERN = r"(?:^|/)migrations?(?:[/_.-]|$)|schema.*migrat"


def run_git(repo: Path, args: list[str]) -> str:
    return subprocess.check_output(
        ["git", "-C", str(repo), *args],
        stderr=subprocess.PIPE,
        text=True,
    )


def scan_branches(
    repo: Path,
    base_ref: str,
    days: int,
    migration_re: re.Pattern[str],
    remote_prefix: str = "refs/remotes/origin/",
) -> dict:
    cutoff = int(time.time()) - max(days, 1) * 86400
    raw = run_git(
        repo,
        [
            "for-each-ref",
            f"--no-merged={base_ref}",
            "--sort=-committerdate",
            "--format=%(committerdate:unix)\t%(committerdate:short)\t%(authorname)\t%(refname:short)\t%(subject)",
            remote_prefix,
        ],
    )

    remote_name = remote_prefix.rstrip("/").split("/")[-1]
    skip_refs = {f"{remote_name}/HEAD", base_ref}

    branches: list[dict] = []
    file_owners: dict[str, set[tuple[str, str]]] = {}

    for line in raw.splitlines():
        if not line.strip():
            continue
        parts = line.split("\t", 4)
        if len(parts) < 5:
            continue
        ts_str, date_str, author, ref, subject = parts
        try:
            ts = int(ts_str)
        except ValueError:
            continue
        if ref in skip_refs or ts < cutoff:
            continue

        diff_out = run_git(repo, ["diff", "--name-only", f"{base_ref}...{ref}"])
        files = [f for f in diff_out.splitlines() if f.strip()]
        migrations = [f for f in files if migration_re.search(f)]
        short_name = ref[len(remote_name) + 1 :] if ref.startswith(f"{remote_name}/") else ref
        kind = "wip" if short_name.startswith("wip/") else "branch"

        branches.append(
            {
                "date": date_str,
                "author": author,
                "ref": ref,
                "branch": short_name,
                "kind": kind,
                "fileCount": len(files),
                "migrationFiles": migrations,
                "subject": subject,
            }
        )
        for path in files:
            file_owners.setdefault(path, set()).add((author, short_name))

    overlaps = []
    for path, owners in sorted(file_owners.items()):
        authors = {author for author, _ in owners}
        if len(authors) > 1:
            overlaps.append(
                {
                    "file": path,
                    "isMigration": bool(migration_re.search(path)),
                    "touchedBy": [
                        {"author": author, "branch": branch}
                        for author, branch in sorted(owners)
                    ],
                }
            )

    migration_branches = [b for b in branches if b["migrationFiles"]]
    return {
        "baseRef": base_ref,
        "days": days,
        "branchCount": len(branches),
        "branches": branches,
        "migrationBranches": [
            {
                "author": b["author"],
                "branch": b["branch"],
                "files": b["migrationFiles"],
            }
            for b in migration_branches
        ],
        "crossAuthorOverlaps": overlaps,
    }


def print_human(report: dict) -> None:
    branches = report["branches"]
    print(f"Recent ({report['days']}d) unmerged remote branches vs {report['baseRef']}: {len(branches)}")
    for b in branches:
        tags = []
        if b["kind"] == "wip":
            tags.append("WIP")
        if b["migrationFiles"]:
            tags.append(f"migrations:{len(b['migrationFiles'])}")
        tag_str = f" [{' | '.join(tags)}]" if tags else ""
        print(
            f"  {b['date']} | {b['author']} | {b['branch']} | "
            f"{b['fileCount']} files{tag_str} | {b['subject'][:60]}"
        )

    mig_branches = report["migrationBranches"]
    if mig_branches:
        print(f"\nBranches touching migrations ({len(mig_branches)}):")
        for mb in mig_branches:
            print(f"  [MIGRATION] {mb['author']} ({mb['branch']}): {', '.join(mb['files'][:5])}")

    overlaps = report["crossAuthorOverlaps"]
    print(f"\nCross-author file overlaps: {len(overlaps)}")
    for item in overlaps:
        prefix = "[OVERLAP+MIGRATION]" if item["isMigration"] else "[OVERLAP]"
        who = ", ".join(f"{t['author']}({t['branch']})" for t in item["touchedBy"])
        print(f"  {prefix} {item['file']} -> {who}")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Read-only scan of recent unmerged remote branches and cross-author file overlaps."
    )
    parser.add_argument("--repo", default=".", help="Path to git repository (default: current directory)")
    parser.add_argument("--base", default="origin/main", help="Base ref to compare against (default: origin/main)")
    parser.add_argument("--days", type=int, default=7, help="Lookback window in days (default: 7)")
    parser.add_argument(
        "--migration-pattern",
        default=DEFAULT_MIGRATION_PATTERN,
        help="Regex to flag database migration files",
    )
    parser.add_argument("--json", action="store_true", help="Output structured JSON")
    args = parser.parse_args()

    repo = Path(args.repo).resolve()
    try:
        migration_re = re.compile(args.migration_pattern, re.IGNORECASE)
        report = scan_branches(repo, args.base, args.days, migration_re)
    except subprocess.CalledProcessError as exc:
        err = (exc.stderr or str(exc)).strip()
        print(f"ERROR: git query failed: {err}", file=sys.stderr)
        return 1

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print_human(report)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
