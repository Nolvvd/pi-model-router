// The policy decides. It reads policy.json, takes the engine's advice as input, and applies
// rules in a fixed order. Floors (sensitive paths) are applied LAST, after the engine has answered,
// so nothing the engine or the task text says can take the tier below a floor.

import type { Advice, Tier } from "./engines.ts";
import type { Features } from "./signals.ts";
import type { Estimate } from "./estimator.ts";

export const ORDER: Tier[] = ["cheap", "mid", "strong"];
const rank = (t: Tier) => ORDER.indexOf(t);
const maxTier = (a: Tier, b: Tier) => (rank(a) >= rank(b) ? a : b);

export interface PolicyState { tier: Tier; callsSinceSwitch: number; spentUsd: number; strongLatenciesMs: number[]; strongCalls?: number }

export interface Decision { tier: Tier; rule: string; rulesConsidered: string[]; floorApplied: boolean }

export function decide(p: any, s: PolicyState, advice: Advice, f: Features, estimateFor: (t: Tier) => Estimate): Decision {
	const considered: string[] = [];
	let tier: Tier = s.tier;
	let rule = "stay";

	// R1 engine advice is followed only at or above the confidence bar.
	if (advice.confidence >= (p.min_engine_confidence ?? 0.5) && advice.tier !== tier) {
		tier = advice.tier;
		rule = "engine_advice";
		considered.push(`engine_advice:${advice.tier}@${advice.confidence}`);
	}
	// R2 step up: enough run signals force at least one tier above the current one.
	if (f.signalScore >= p.step_up.min_signal_score && rank(s.tier) < 2) {
		const up = ORDER[rank(s.tier) + 1];
		if (rank(up) > rank(tier)) { tier = up; rule = "step_up"; }
		considered.push(`step_up:${f.signals.join("|")}`);
	}
	// R3 step down only after N clean tool results AND only when the switch pays back quickly.
	if (rank(tier) < rank(s.tier)) {
		const e = estimateFor(tier);
		if (f.cleanToolResults < p.step_down.clean_tool_results) { tier = s.tier; rule = "step_down_blocked_not_clean"; }
		else if (!e.pays) { tier = s.tier; rule = "step_down_blocked_no_payback"; }
		else rule = "step_down";
		considered.push(`step_down_check:clean=${f.cleanToolResults},payback=${e.paybackCalls}`);
	}
	// R4 no-switch window: do not change again within N calls of the last change (step-up excepted).
	if (tier !== s.tier && rule !== "step_up" && s.callsSinceSwitch < p.no_switch.min_calls_between_switches) {
		considered.push(`no_switch_window:${s.callsSinceSwitch}`);
		tier = s.tier; rule = "no_switch_window";
	}
	// R5 cost ceiling: once the task's reference spend passes the ceiling, strong is not used (floors excepted).
	if (s.spentUsd >= p.cost_ceiling_per_task_usd && tier === "strong") {
		considered.push(`cost_ceiling:${s.spentUsd.toFixed(4)}`);
		tier = "mid"; rule = "cost_ceiling";
	}
	// R5b strong-call budget: the strong model's free tier allows very few requests a day, so each task
	// gets a fixed number of strong calls (policy strong_calls_per_task). Past it, strong is capped to mid.
	const budget = p.strong_calls_per_task;
	if (tier === "strong" && typeof budget === "number" && (s.strongCalls ?? 0) >= budget) {
		considered.push(`strong_budget:${s.strongCalls}/${budget}`);
		tier = "mid"; rule = "strong_call_budget";
	}
	// R6 latency target: if strong's median call latency is over target and nothing is failing, prefer mid.
	const lat = [...s.strongLatenciesMs].sort((a, b) => a - b);
	const p50 = lat.length ? lat[Math.floor(lat.length / 2)] : 0;
	if (tier === "strong" && lat.length >= 3 && p50 > p.latency_target_ms_per_call && f.signalScore === 0) {
		considered.push(`latency_target:p50=${p50}`);
		tier = "mid"; rule = "latency_target";
	}
	// R8 context lock: the router never edits the conversation Pi sends. Once the session holds tool
	// calls, a model change makes Pi drop the old model's thought signatures and Gemini 3+ rejects the
	// next call (400, seen in the held-out runs). So after the first tool call the main session keeps
	// its tier; cheaper work moves to sub-tasks, which start from a fresh context.
	if (p.main_session_switch === "before_tool_history" && tier !== s.tier && (f.toolHistoryModels?.length ?? 0) > 0) {
		considered.push(`context_lock:${f.toolHistoryModels.join("|")}`);
		tier = s.tier; rule = "context_lock";
	}
	// R7 floor, applied after everything above: sensitive paths need at least the floor tier.
	let floorApplied = false;
	const pats: string[] = p.sensitive_paths.patterns;
	const hit = f.touchedPaths.find((x) => pats.some((pat) => x.includes(pat)));
	if (hit) {
		const floor = p.sensitive_paths.min_tier as Tier;
		if (rank(tier) < rank(floor)) { tier = maxTier(tier, floor); rule = "sensitive_path_floor"; floorApplied = true; }
		considered.push(`sensitive_path:${hit}`);
	}
	return { tier, rule, rulesConsidered: considered, floorApplied };
}
