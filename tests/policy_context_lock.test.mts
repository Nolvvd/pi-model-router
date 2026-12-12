// Checks rule R8 (policy 1.3.0): before any tool call the router may change tier; after the session
// holds tool calls it keeps the tier, because it never rewrites the conversation (Gemini thought signatures).
import { readFileSync } from "node:fs";
import { decide } from "../src/policy.ts";
const p = JSON.parse(readFileSync(new URL("../policy.json", import.meta.url), "utf8"));
const est: any = () => ({ pays: true, paybackCalls: 1 });
const adv: any = { tier: "strong", confidence: 0.8 };
const base: any = { signalScore: 2, signals: ["failed_commands=3", "failing_tests"], cleanToolResults: 0, touchedPaths: [] };
const st: any = { tier: "mid", callsSinceSwitch: 9, spentUsd: 0, strongLatenciesMs: [], strongCalls: 0 };
const before = decide(p, st, adv, { ...base, toolHistoryModels: [] }, est);
const after = decide(p, st, adv, { ...base, toolHistoryModels: ["google/gemini-3.5-flash-lite"] }, est);
const floor = decide(p, st, { tier: "mid", confidence: 0.5 } as any, { ...base, signalScore: 0, signals: [], toolHistoryModels: ["google/gemini-3.5-flash-lite"], touchedPaths: ["src/payments/ledger.py"] }, est);
console.log("no tool history yet:", before.tier, before.rule);
console.log("tool history present:", after.tier, after.rule, after.rulesConsidered.join(", "));
console.log("sensitive path with tool history:", floor.tier, floor.rule);
const ok = before.tier === "strong" && after.tier === "mid" && after.rule === "context_lock" && floor.tier === "strong";
console.log(ok ? "PASS" : "FAIL"); if (!ok) process.exit(1);
