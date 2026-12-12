"""Brier score of PREDICTIONS.md against FAILURES.md.

Reads the probability for each scenario id (in backticks) from PREDICTIONS.md and the outcome
(1 = happened, 0 = did not) from the "Outcomes" table in FAILURES.md, then prints the per-scenario
squared error and the mean (the Brier score: 0 is perfect, 0.25 is what always saying 0.5 earns).
Usage: python3 scripts/score_predictions.py [repo_dir]
"""
import re
import sys
from pathlib import Path

repo = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
pred = {}
for line in (repo / "PREDICTIONS.md").read_text().splitlines():
    m = re.match(r"\|.*\(`([a-z0-9-]+)`\)\s*\|\s*([0-9.]+)\s*\|", line)
    if m:
        pred[m.group(1)] = float(m.group(2))

outcome = {}
for line in (repo / "FAILURES.md").read_text().splitlines():
    m = re.match(r"\|\s*`([a-z0-9-]+)`\s*\|\s*([01])\s*\|", line)
    if m:
        outcome[m.group(1)] = int(m.group(2))

missing = set(pred) ^ set(outcome)
if missing:
    sys.exit(f"scenario ids differ between the two files: {sorted(missing)}")

rows = []
for sid, p in pred.items():
    o = outcome[sid]
    rows.append((sid, p, o, (p - o) ** 2))
print("| Scenario | P | Happened | (P - outcome)^2 |")
print("|---|---|---|---|")
for sid, p, o, se in rows:
    print(f"| `{sid}` | {p:.2f} | {o} | {se:.4f} |")
brier = sum(r[3] for r in rows) / len(rows)
print(f"\nBrier score = {brier:.4f} over {len(rows)} predictions (always-0.5 baseline = 0.2500)")
