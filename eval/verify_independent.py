#!/usr/bin/env python3
"""Independent re-count of an eval log. Shares no code with the app or eval/run.ts.

It reads the test set (the gold labels) and the answers log that run.ts wrote,
and recomputes the headline numbers from scratch, so a bug in the TypeScript
scoring can't hide in the published table.

  python3 eval/verify_independent.py eval/final.json eval/out/final.offline.jsonl

Checks done:
  1. every logged claim exists in the test set, with the same text and gold label
  2. no claim is logged twice, and the log records which setup it measured
  3. the counts below, computed per answer group (ai, rules fallback, ...)
"""
import hashlib
import json
import sys
from collections import Counter, defaultdict

LABELS = ("supported", "contradicted", "not_found")


def main(cases_path: str, log_path: str) -> int:
    raw = open(cases_path, "rb").read()
    cases = json.loads(raw)["cases"]
    gold = {}
    for case in cases:
        for i, claim in enumerate(case["claims"]):
            gold[f"{case['id']}#{i}"] = (claim["text"], claim["gold"])

    problems = []
    rows, seen, setup = [], set(), None
    for n, line in enumerate(open(log_path, encoding="utf-8"), 1):
        line = line.strip()
        if not line:
            continue
        obj = json.loads(line)
        if "setup" in obj:
            setup = obj["setup"]
            continue
        key = obj["key"]
        if key in seen:
            problems.append(f"line {n}: {key} logged twice")
        seen.add(key)
        if key not in gold:
            problems.append(f"line {n}: {key} is not in the test set")
            continue
        text, label = gold[key]
        if obj["text"] != text or obj["gold"] != label:
            problems.append(f"line {n}: {key} text or gold label differs from the test set")
        if obj["got"] not in LABELS:
            problems.append(f"line {n}: {key} has an unknown verdict {obj['got']!r}")
            continue
        rows.append((label, obj["got"], obj.get("group", "?")))

    sha = hashlib.sha256(raw).hexdigest()
    if setup is None:
        problems.append("the log has no setup line")
    elif isinstance(setup, dict) and setup.get("data") not in (None, sha):
        problems.append("the log was written for a different version of the test set")

    print(f"Test set: {cases_path} · sha256 {sha[:16]}… · {len(gold)} claims")
    print(f"Log: {log_path} · {len(rows)} scored answers · {len(gold) - len(seen)} claims not answered")
    by_group = defaultdict(list)
    for r in rows:
        by_group[r[2]].append(r)
    for group, rs in by_group.items():
        m = Counter((g, v) for g, v, _ in rs)
        n_true = sum(m[("supported", v)] for v in LABELS)
        n_wrong = sum(m[("contradicted", v)] for v in LABELS)
        n_absent = sum(m[("not_found", v)] for v in LABELS)
        exact = sum(m[(g, g)] for g in LABELS)
        false_green = m[("contradicted", "supported")] + m[("not_found", "supported")]
        print(f"\n== {group}: {len(rs)} claims ==")
        print(f"Exact verdict accuracy: {exact}/{len(rs)}")
        print(f'Wrong claims caught as "contradicted": {m[("contradicted", "contradicted")]}/{n_wrong}')
        print(f'False "supported" on wrong or absent claims: {false_green}/{n_wrong + n_absent}')
        print(f'True claims confirmed: {m[("supported", "supported")]}/{n_true}')

    if problems:
        print("\nPROBLEMS FOUND:")
        for p in problems:
            print(f"  - {p}")
        return 1
    print("\nNo problems found: the log matches the test set.")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(sys.argv[1], sys.argv[2]))
