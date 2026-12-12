"""Compare policy.json reference prices with Pi's own model catalog (the source the receipts cite).
Usage: python3 scripts/check_prices.py <pi-ai providers/data dir>"""
import json, sys
from pathlib import Path
data = Path(sys.argv[1]); pol = json.loads(Path(__file__).resolve().parent.parent.joinpath("policy.json").read_text())
bad = 0
for key, p in pol["reference_prices_usd_per_mtok"].items():
    if key == "checked": continue
    prov, mid = key.split("/", 1)
    if mid.endswith(":free"): mid = mid[:-5]  # a free variant is priced at its paid sibling's published rate
    cat = json.loads((data / f"{prov}.json").read_text())
    entry = None
    def walk(o):  # the catalog nests models under an API name; find the entry whose id matches
        global entry
        if isinstance(o, dict):
            if o.get("id") == mid and "cost" in o: entry = o; return
            for v in o.values(): walk(v)
        elif isinstance(o, list):
            for v in o: walk(v)
    walk(cat)
    if entry is None: print(f"{key}: NOT IN CATALOG"); bad += 1; continue
    c = entry.get("cost", entry)
    pairs = [(f, p[f], c.get(f)) for f in ("input", "output", "cacheRead")]
    diff = [x for x in pairs if x[2] is not None and abs(x[1] - x[2]) > 1e-9]
    print(f"{key}: " + ("MATCH" if not diff else f"DIFF {diff}") + f"  catalog={ {f: c.get(f) for f in ('input','output','cacheRead','cacheWrite')} }")
    bad += bool(diff)
print("all match" if not bad else f"{bad} mismatches")
