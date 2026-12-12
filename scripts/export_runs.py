"""Copy Harbor trial outputs into runs/<CONFIG>/<task>/ and Best decision records into traces/.

Usage: python3 scripts/export_runs.py <harbor_out_dir> <repo_dir> [runs_subdir]
With runs_subdir (e.g. superseded) the trials go to runs/<runs_subdir>/<label>/<task>/ and no traces are written.
Harbor out dir layout: <out>/<CONFIG>/<job>/<trial>/. If a config ran a task more than once
(a rerun after an infrastructure failure), the latest trial whose agent ran is exported and the
others are listed in runs/<CONFIG>/superseded.txt.
"""

import gzip
import json
import shutil
import sys
from pathlib import Path

out, repo = Path(sys.argv[1]), Path(sys.argv[2])
sub = sys.argv[3] if len(sys.argv) > 3 else None
runs_root = repo / "runs" / sub if sub else repo / "runs"
held = [l.split()[1] for l in (repo / "HELDOUT.md").read_text().splitlines() if l.startswith("- ") and "__" in l]

for cfg_dir in sorted(p for p in out.iterdir() if p.is_dir()):
    cfg = cfg_dir.name
    trials = {}
    superseded = []
    for res in sorted(cfg_dir.glob("*/*/result.json"), key=lambda p: p.stat().st_mtime):
        r = json.loads(res.read_text())
        task = r["task_name"].split("/")[-1]
        if task not in held:
            continue
        if task in trials:
            superseded.append(f"{task}: {trials[task].parent.name}")
        trials[task] = res
    dest_cfg = runs_root / cfg
    if dest_cfg.exists():
        shutil.rmtree(dest_cfg)
    for task, res in trials.items():
        t = res.parent
        d = dest_cfg / task
        d.mkdir(parents=True, exist_ok=True)
        shutil.copy(res, d / "result.json")
        for name in ["verifier/reward.txt", "agent/calls.jsonl", "agent/receipt.json", "agent/receipt.md", "agent/decisions.jsonl"]:
            if (t / name).exists():
                shutil.copy(t / name, d / Path(name).name)
        if (t / "agent/pi.txt").exists():
            with open(t / "agent/pi.txt", "rb") as f, gzip.open(d / "pi.txt.gz", "wb") as g:
                shutil.copyfileobj(f, g)
        for sd in (t / "agent").glob("subtask-*"):
            shutil.copytree(sd, d / sd.name, dirs_exist_ok=True)
        (d / "source.txt").write_text(f"harbor trial: {t.name}\njob: {t.parent.name}\n")
        if not sub and cfg == "Best" and (t / "agent/decisions.jsonl").exists():
            reward = json.loads(res.read_text()).get("verifier_result") or {}
            outcome = (reward.get("rewards") or {}).get("reward")
            tr = repo / "traces"
            tr.mkdir(exist_ok=True)
            with open(tr / f"{task}.jsonl", "w") as f:
                for line in (t / "agent/decisions.jsonl").read_text().splitlines():
                    rec = json.loads(line)
                    rec["task_id"] = task
                    if rec.get("level") in ("call", "subtask"):
                        rec["outcome"] = {"task_reward": outcome, "passed": outcome == 1.0}
                    f.write(json.dumps(rec) + "\n")
    if superseded:
        (dest_cfg / "superseded.txt").write_text("\n".join(superseded) + "\n")
    print(cfg, "exported", len(trials), "tasks", "superseded", len(superseded))
