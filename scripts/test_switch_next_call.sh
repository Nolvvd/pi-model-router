#!/usr/bin/env bash
# Requirement 9: does a model change made during an agent run take effect at the next LLM call?
# Forces the router to switch from mid to cheap at call 2 of one run, then checks the model Pi
# recorded on each assistant message AND that the switched call succeeded (no error stop).
# NOTE (policy 1.3.0): the placeholder-signature fix was removed (it edited the base session). A switch
# after a tool call is now blocked by rule R8, so this forced switch is expected to fail with 400; the test
# documents that failure mode. Saved outputs: tests/switch_next_call_2026-12-12_*.txt
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
D=$(mktemp -d); cd "$D"
printf 'def add(a, b):\n    return a - b\n' > m.py
ROUTER_MODE=auto ROUTER_TEST_SWITCH_AT=2:cheap ROUTER_TRACE_DIR="$D/tr" \
  pi --print --mode json --provider google --model gemini-3.5-flash-lite \
  --extension "$ROOT/src/index.ts" \
  "Read m.py, then fix add so it returns the sum, then run python3 -c 'import m; print(m.add(2,3))'." < /dev/null > out.jsonl
python3 - "$D" <<'PY'
import json, sys
d = sys.argv[1]
recs = [json.loads(l) for l in open(f"{d}/tr/decisions.jsonl") if '"level": "call"' in l or '"level":"call"' in l]
calls = {c["call_index"]: c for c in (json.loads(l) for l in open(f"{d}/tr/calls.jsonl"))}
events = [json.loads(l) for l in open(f"{d}/tr/decisions.jsonl") if "signature_placeholder" in l]
for r in recs:
    c = calls.get(r["call_index"], {})
    print(r["call_index"], "routed:", r["to_model"], "| Pi recorded:", r["actual_model"], "| rule:", r["policy"]["rule"], "| stop:", c.get("stop_reason"), (c.get("error") or "")[:90].replace(chr(10), " "))
print("signature placeholders added:", sum(e["function_calls_patched"] for e in events))
sw = [r for r in recs if r["policy"]["rule"] == "test_forced_switch"]
after = [calls.get(r["call_index"], {}) for r in recs if r["call_index"] >= sw[0]["call_index"]] if sw else []
ok = bool(sw) and all(r["to_model"] == r["actual_model"] for r in recs) and after and all(c.get("stop_reason") != "error" for c in after)
print("PASS: switch took effect at the call it was decided for, and the calls after it succeeded" if ok else "FAIL")
PY
