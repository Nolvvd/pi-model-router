// Worked examples for DESIGN.md, computed by the real estimator with policy.json prices.
import { readFileSync } from "node:fs";
import { estimate } from "../src/estimator.ts";
const p = JSON.parse(readFileSync(new URL("../policy.json", import.meta.url), "utf8"));
const pr = (t: string) => { const m = p.models[t]; return p.reference_prices_usd_per_mtok[`${m.provider}/${m.id}`]; };
const base = { prefixTokens: 35000, newTokens: 2000, expectedOutput: 500, sameModel: false, cacheTtlSeconds: 300, cacheReset: false, maxPaybackCalls: 5 };
for (const [label, cur, tgt, secs] of [["mid->cheap warm", "mid", "cheap", 20], ["mid->cheap cold (400 s idle)", "mid", "cheap", 400], ["mid->strong warm", "mid", "strong", 20]] as const) {
  const e = estimate({ ...base, current: pr(cur), target: pr(tgt), secondsSinceLastCall: secs });
  console.log(label, { stay: e.stayUsd.toFixed(5), switch: e.switchUsd.toFixed(5), targetWarm: e.targetWarmUsd.toFixed(5), payback: e.paybackCalls, pays: e.pays });
}
