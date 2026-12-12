// Checks rule R5b: step-up reaches strong until the per-task strong budget is used, then caps at mid.
import { readFileSync } from "node:fs";
import { decide } from "../src/policy.ts";
const p = JSON.parse(readFileSync(new URL("../policy.json", import.meta.url), "utf8"));
const f: any = { signalScore: 2, signals: ["failed_commands", "failing_tests"], cleanToolResults: 0, touchedPaths: [] };
const est: any = () => ({ pays: true, paybackCalls: 1 });
const adv: any = { tier: "mid", confidence: 0.5 };
const a = decide(p, { tier: "mid", callsSinceSwitch: 9, spentUsd: 0, strongLatenciesMs: [], strongCalls: 0 }, adv, f, est);
const b = decide(p, { tier: "mid", callsSinceSwitch: 9, spentUsd: 0, strongLatenciesMs: [], strongCalls: 2 }, adv, f, est);
console.log("budget unused:", a.tier, a.rule);
console.log("budget used:  ", b.tier, b.rule);
if (a.tier !== "strong" || b.tier !== "mid" || b.rule !== "strong_call_budget") { console.log("FAIL"); process.exit(1); }
console.log("PASS");
