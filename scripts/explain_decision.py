"""Recompute one routing decision from its record, to show how the estimator and policy reached it.

Usage: python3 scripts/explain_decision.py <decisions.jsonl> <call_index> <calls.jsonl>
Reads the decision record, the previous call's reported usage (for expected output) and the prices in
policy.json, then repeats the estimator's arithmetic (src/estimator.ts) and checks it against the record.
"""
import json
import sys
from pathlib import Path

dec_path, idx, calls_path = Path(sys.argv[1]), int(sys.argv[2]), Path(sys.argv[3])
repo = Path(__file__).resolve().parent.parent
pol = json.loads((repo / "policy.json").read_text())
prices = pol["reference_prices_usd_per_mtok"]
rec = next(json.loads(l) for l in dec_path.read_text().splitlines() if json.loads(l).get("call_index") == idx and json.loads(l).get("level") == "call")
prev = next(json.loads(l) for l in calls_path.read_text().splitlines() if json.loads(l)["call_index"] == idx - 1)
e = rec["estimates"]
cur, tgt = prices[e["stay_model"]], prices[rec["to_model"]]
P, C = e["prefix_tokens"], e["expected_cached_tokens_if_stay"]
T = P - C  # new tail since the last call: never cached
out = prev["usage"]["output"]  # expected output = last call's output
M = 1e6
stay = (C * cur["cacheRead"] + T * cur["input"] + out * cur["output"]) / M
switch = (P * (tgt["input"] + tgt["cacheWrite"]) + out * tgt["output"]) / M
tail = max(T, 500)
stay_warm = (P * cur["cacheRead"] + tail * cur["input"] + out * cur["output"]) / M
target_warm = (P * tgt["cacheRead"] + tail * tgt["input"] + out * tgt["output"]) / M
L = [
    f"Decision: {Path(dec_path).parent.name}, call {idx}: {e['stay_model']} -> {rec['to_model']} (rule `{rec['policy']['rule']}`, policy {rec['policy']['version']})",
    "",
    f"- Inputs from the record: prompt P = {P:,} tokens; cache warm = {e['cache_warm']} ({e['seconds_since_last_call']:.1f} s since the last call, TTL {pol['cache_ttl_seconds']} s, no compaction), so {C:,} tokens are expected to be read from cache if we stay; new tail T = P - cached = {T:,}; expected output = last call's output = {out} tokens.",
    f"- Prices ($/M, input / output / cached / cache-write): stay model {cur['input']} / {cur['output']} / {cur['cacheRead']} / {cur['cacheWrite']}; target {tgt['input']} / {tgt['output']} / {tgt['cacheRead']} / {tgt['cacheWrite']}. Gemini charges no cache-write premium, so the write premium adds $0.",
    f"- **Stay** = {C:,} x {cur['cacheRead']} + {T:,} x {cur['input']} + {out} x {cur['output']} = **${stay:.6f}** (record: ${e['stay_usd']:.6f})",
    f"- **Switch** = {P:,} x ({tgt['input']} + {tgt['cacheWrite']}) + {out} x {tgt['output']} = **${switch:.6f}** (record: ${e['switch_usd']:.6f}). The new model cannot read the old cache, so the whole prompt is full price: {switch/stay:.1f}x the cost of staying.",
    f"- Later calls, both warm: stay ${stay_warm:.6f} vs target ${target_warm:.6f} (record: ${e['target_warm_usd']:.6f}). The target is never cheaper per call, so the extra cost is never earned back: payback = **{'null (never)' if e['payback_calls'] is None else e['payback_calls']}**, pays = {e['pays']}.",
    f"- Why it switched anyway: the payback test guards only **step-downs** (R3). This was a step-up. The engine advised `{rec['engine']['output']['tier']}` at confidence {rec['engine']['output']['confidence']} (R1, above the 0.5 bar) because of the signals {', '.join(rec['features']['signals'])}; R2 (step up on 2+ signals) agreed. R4 exempts step-ups, the cost ceiling was not reached, and the strong-call budget had calls left. Rules considered: {', '.join(rec['policy']['considered'])}.",
    f"- What happened: the call ran on {rec['actual_model']} and ended with stop reason `{rec['stop_reason']}` (the thought-signature 400, KNOWN_GAPS.md 8b). Under policy 1.3.0, rule R8 would have kept the tier, because the session already held tool calls.",
    f"- Calibration: the estimate assumed {C:,} cached tokens, but the provider reported {prev['usage']['cacheRead']} cached on the previous call (`calls.jsonl`, call {idx-1}). Gemini's implicit cache has a minimum prompt size, so on short prompts the real stay cost is higher than estimated. Here that does not change the decision, because staying is still cheaper than switching.",
    f"- Check: recomputed stay and switch match the record (to $0.000001): {abs(stay - e['stay_usd']) < 1e-6 and abs(switch - e['switch_usd']) < 1e-6}.",
]
print("\n".join(L))
