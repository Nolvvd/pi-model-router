// Copperline router: a Pi 1.8.0 extension.
// - Registers the virtual model `copperline/auto`. Pi calls route() before EVERY LLM request,
//   so a model change takes effect at the next call by construction.
// - The engine advises; the policy (policy.json + policy.ts) decides; floors are applied last.
// - Every switch is priced before it happens (estimator.ts) and logged with the usage the
//   provider later reports (traces: decisions.jsonl).
// - /route explains recent decisions, /route-off pins Pi to one model, a receipt is written at
//   the end of each task.
// The plugin rewrites the request in one case only: in auto mode, unsigned past Gemini function calls
// get a placeholder thought signature (see before_provider_request). Otherwise it only waits there
// to respect free-tier rate limits. The only context it assembles is a sub-task spec.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { extractFeatures } from "./signals.ts";
import { estimate, callCostUsd, type Price } from "./estimator.ts";
import { rulesEngine, llmEngine, type Engine, type Tier } from "./engines.ts";
import { decide, ORDER, type PolicyState } from "./policy.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const POLICY_PATH = process.env.ROUTER_POLICY ?? join(HERE, "..", "policy.json");
const policy = JSON.parse(readFileSync(POLICY_PATH, "utf8"));
const TRACE_DIR = process.env.ROUTER_TRACE_DIR ?? (existsSync("/logs/agent") ? "/logs/agent" : join(process.cwd(), ".copperline-router"));
mkdirSync(TRACE_DIR, { recursive: true });
const DECISIONS = join(TRACE_DIR, "decisions.jsonl");
const CALLS = join(TRACE_DIR, "calls.jsonl");
const TASK_ID = process.env.ROUTER_TASK_ID ?? "unknown";

const key = (provider: string, id: string) => `${provider}/${id}`;
const priceOf = (k: string): Price => policy.reference_prices_usd_per_mtok[k] ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const tierKey = (t: string) => key(policy.models[t].provider, policy.models[t].id);
// Placeholder signature for function calls whose real signature came from another model. Google's
// Gemini 3 docs listed it for this case; the current docs page no longer shows it, so it is checked by
// tests/switch_next_call (the switched call must succeed).
const SKIP_SIGNATURE = "skip_thought_signature_validator";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const write = (file: string, rec: unknown) => appendFileSync(file, JSON.stringify(rec) + "\n");

export default function (pi: ExtensionAPI) {
	let mode: "auto" | "off" = process.env.ROUTER_MODE === "auto" ? "auto" : "off";
	const engineName = process.env.ROUTER_ENGINE ?? "rules";
	let ctxRef: any;
	const engines: Record<string, Engine> = {
		rules: rulesEngine,
		llm: llmEngine(() => ctxRef.modelRegistry.find(policy.models.cheap.provider, policy.models.cheap.id)),
	};
	const engine = engines[engineName] ?? rulesEngine;

	const st: PolicyState & { lastCallAt: number | null; lastModelKey: string | null; cacheReset: boolean; consecutiveFailures: number; switches: number } = {
		tier: policy.start_tier, callsSinceSwitch: 99, spentUsd: 0, strongLatenciesMs: [],
		lastCallAt: null, lastModelKey: null, cacheReset: false, consecutiveFailures: 0, switches: 0,
	};
	let pending: any = null; // decision waiting for the provider's reported usage
	let requestStartedAt = 0;
	let currentModelKey: string | null = null;
	const lastSent = new Map<string, number>();
	const tokenLog = new Map<string, { t: number; n: number }[]>();
	const lastPrompt = new Map<string, number>();
	const recent: any[] = [];
	const mix = new Map<string, { calls: number; input: number; output: number; cacheRead: number; cacheWrite: number; usd: number }>();
	let callIndex = 0;

	function firstUserText(messages: readonly any[]): string {
		const u = messages.find((m) => m.role === "user");
		const c = u?.content ?? "";
		return typeof c === "string" ? c : c.map((b: any) => (b.type === "text" ? b.text : "")).join("\n");
	}

	pi.registerVirtualModel<{ tier: Tier }>({
		provider: "copperline",
		id: "auto",
		name: "Copperline router",
		thinkingLevels: ["low", "medium", "high"],
		contextWindow: 1_000_000,
		maxTokens: 65_536,
		async route(request, ctx) {
			ctxRef = ctx;
			const physical = (t: string) => ctx.modelRegistry.find(policy.models[t].provider, policy.models[t].id);

			// Requests outside the agent loop (compaction summaries) go to the cheap tier, unlogged as decisions.
			if (request.reason === "direct") {
				currentModelKey = tierKey("cheap");
				return { model: physical("cheap"), thinkingLevel: policy.models.cheap.thinking };
			}

			// Provider errors: wait as told on 429, move to the other provider after repeated 429/503.
			if (request.reason === "retry" && request.failed) {
				const err = String(request.failed.message?.errorMessage ?? "");
				const status = /\b(429|503)\b/.exec(err)?.[1];
				st.consecutiveFailures++;
				const wait = /retry in ([\d.]+)s/i.exec(err);
				if (status === "429" && wait) await sleep(Math.min(70, Number(wait[1]) + 1) * 1000);
				if (status && st.consecutiveFailures >= policy.provider_fallback.after_consecutive_failures) {
					const fk = key(policy.models.fallback.provider, policy.models.fallback.id);
					pending = { ts: new Date().toISOString(), task_id: TASK_ID, level: "call", call_index: callIndex, reason: "retry", engine: null, policy: { version: policy.version, rule: "provider_fallback", considered: [`status=${status}`, `consecutive=${st.consecutiveFailures}`] }, from_model: st.lastModelKey, to_model: fk, tier: st.tier, switched: true, estimates: null, error_seen: err.slice(0, 200) };
					currentModelKey = fk;
					return { model: physical("fallback"), thinkingLevel: policy.models.fallback.thinking };
				}
			}

			const features = extractFeatures(request.messages);
			const advice = await engine.advise({ features, currentTier: st.tier, firstUserText: firstUserText(request.messages), reason: request.reason }, ctx);
			const now = Date.now();
			const secs = st.lastCallAt === null ? null : (now - st.lastCallAt) / 1000;
			const newTokens = features.lastUsage ? Math.max(0, features.prefixTokens - (features.lastUsage.input + features.lastUsage.cacheRead + features.lastUsage.cacheWrite)) : features.prefixTokens;
			const expectedOutput = features.lastUsage?.output ?? 300;
			const curKey = st.lastModelKey ?? tierKey(st.tier);
			const estimateFor = (t: Tier) => estimate({
				prefixTokens: features.prefixTokens, newTokens, expectedOutput,
				current: priceOf(curKey), target: priceOf(tierKey(t)), sameModel: tierKey(t) === curKey,
				secondsSinceLastCall: secs, cacheTtlSeconds: policy.cache_ttl_seconds, cacheReset: st.cacheReset,
				maxPaybackCalls: policy.step_down.max_payback_calls,
			});
			const d = decide(policy, st, advice, features, estimateFor);
			// Test hook (scripts/test_switch_next_call.sh): force a switch at a given call index.
			const forced = process.env.ROUTER_TEST_SWITCH_AT?.split(":");
			if (forced && Number(forced[0]) === callIndex) { d.tier = forced[1] as Tier; d.rule = "test_forced_switch"; }
			const toKey = tierKey(d.tier);
			const switched = st.lastModelKey !== null && toKey !== st.lastModelKey;
			const est = estimateFor(d.tier);
			pending = {
				ts: new Date().toISOString(), task_id: TASK_ID, level: "call", call_index: callIndex, reason: request.reason,
				engine: { name: advice.engine, inputs: advice.inputs, output: { tier: advice.tier, confidence: advice.confidence, reason: advice.reason } },
				features: { prefixTokens: features.prefixTokens, signals: features.signals, cleanToolResults: features.cleanToolResults, turnsWithoutEdit: features.turnsWithoutEdit },
				policy: { version: policy.version, rule: d.rule, considered: d.rulesConsidered, floor_applied: d.floorApplied },
				from_model: st.lastModelKey, to_model: toKey, tier: d.tier, thinking: policy.models[d.tier].thinking, switched,
				estimates: { stay_model: curKey, stay_usd: +est.stayUsd.toFixed(6), switch_usd: +est.switchUsd.toFixed(6), target_warm_usd: +est.targetWarmUsd.toFixed(6), prefix_tokens: est.prefixTokens, expected_cached_tokens_if_stay: est.cachedTokens, cache_warm: est.cacheWarm, seconds_since_last_call: secs, cache_reset: st.cacheReset, payback_calls: est.paybackCalls, pays: est.pays },
			};
			if (d.tier !== st.tier) { st.callsSinceSwitch = 0; }
			if (switched) st.switches++;
			st.tier = d.tier;
			currentModelKey = toKey;
			return { model: physical(d.tier), thinkingLevel: policy.models[d.tier].thinking, state: { tier: d.tier } };
		},
	});

	// Rate-limit pacing only. Returns undefined, so the payload is never changed.
	pi.on("before_provider_request", async (_event: any, ctx: any) => {
		const k = mode === "auto" ? currentModelKey : ctx.model ? key(ctx.model.provider, ctx.model.id) : null;
		if (k) {
			const gap = policy.rate_limit_min_interval_ms[k] ?? 0;
			const wait = (lastSent.get(k) ?? 0) + gap - Date.now();
			if (wait > 0) await sleep(wait);
			// Free tiers also cap prompt tokens per minute (cached tokens count). Keep the last
			// 60 s of prompt tokens under the cap, estimating this call from the last prompt size.
			const cap = policy.rate_limit_input_tokens_per_minute?.[k];
			if (cap) {
				const next = (lastPrompt.get(k) ?? 0) + 4000;
				for (;;) {
					const win = (tokenLog.get(k) ?? []).filter((x) => Date.now() - x.t < 60_000);
					tokenLog.set(k, win);
					const used = win.reduce((a, x) => a + x.n, 0);
					if (used + next <= cap * 0.9 || win.length === 0) break;
					await sleep(Math.max(1000, 60_000 - (Date.now() - win[0].t) + 500));
				}
			}
			lastSent.set(k, Date.now());
		}
		requestStartedAt = Date.now();
		// Fix found in the held-out Best runs (12 Dec): after a switch between Gemini models, Pi drops
		// the previous model's thought signatures from earlier function calls (they belong to another
		// model), and Gemini 3+ rejects the request with 400 "Function call is missing a
		// thought_signature". In auto mode only, give each unsigned past function call Google's
		// placeholder signature so the new model accepts the history. Nothing else in the payload changes.
		const p = (_event as any)?.payload;
		if (mode === "auto" && process.env.ROUTER_SIGNATURE_FIX !== "0" && Array.isArray(p?.contents)) {
			let patched = 0;
			const contents = p.contents.map((c: any) => {
				if (c?.role !== "model" || !Array.isArray(c.parts)) return c;
				return { ...c, parts: c.parts.map((part: any) => {
					if (part?.functionCall && !part.thoughtSignature) { patched++; return { ...part, thoughtSignature: SKIP_SIGNATURE }; }
					return part;
				}) };
			});
			if (patched > 0) {
				write(DECISIONS, { ts: new Date().toISOString(), task_id: TASK_ID, level: "event", event: "signature_placeholder", function_calls_patched: patched, model: currentModelKey });
				return { ...p, contents };
			}
		}
		return undefined;
	});

	pi.on("message_end", async (event: any) => {
		const m = event.message;
		if (m?.role !== "assistant") return;
		const k = key(m.provider, m.model);
		const u = { input: m.usage?.input ?? 0, output: m.usage?.output ?? 0, cacheRead: m.usage?.cacheRead ?? 0, cacheWrite: m.usage?.cacheWrite ?? 0 };
		const usd = callCostUsd(priceOf(k), u);
		const promptTokens = u.input + u.cacheRead + u.cacheWrite;
		if (promptTokens > 0) {
			lastPrompt.set(k, promptTokens);
			const arr = tokenLog.get(k) ?? [];
			arr.push({ t: Date.now(), n: promptTokens });
			tokenLog.set(k, arr);
		}
		const latency = requestStartedAt ? Date.now() - requestStartedAt : null;
		const ok = m.stopReason !== "error" && m.stopReason !== "aborted";
		const row = mix.get(k) ?? { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, usd: 0 };
		row.calls++; row.input += u.input; row.output += u.output; row.cacheRead += u.cacheRead; row.cacheWrite += u.cacheWrite; row.usd += usd;
		mix.set(k, row);
		write(CALLS, { ts: new Date().toISOString(), task_id: TASK_ID, mode, call_index: callIndex, model: k, thinking: m.thinkingLevel, usage: u, provider_cost_usd: m.usage?.cost?.total ?? 0, reference_usd: +usd.toFixed(6), latency_ms: latency, stop_reason: m.stopReason, error: ok ? undefined : String(m.errorMessage ?? "").slice(0, 300) });
		if (ok) {
			st.consecutiveFailures = 0;
			st.spentUsd += usd;
			if (k === tierKey("strong")) { st.strongCalls = (st.strongCalls ?? 0) + 1; if (latency) st.strongLatenciesMs.push(latency); }
			st.lastCallAt = Date.now();
			st.lastModelKey = k;
			st.cacheReset = false;
		}
		st.callsSinceSwitch++;
		if (pending) {
			const rec = { ...pending, actual_model: k, reported_usage: u, reference_usd: +usd.toFixed(6), latency_ms: latency, stop_reason: m.stopReason, outcome: null };
			write(DECISIONS, rec);
			recent.push(rec); if (recent.length > 20) recent.shift();
			pending = null;
		}
		callIndex++;
	});

	// Compaction rewrites the prefix: treat it as a cache reset.
	pi.on("session_compact", async () => {
		st.cacheReset = true;
		write(DECISIONS, { ts: new Date().toISOString(), task_id: TASK_ID, level: "event", event: "compaction", note: "cache reset: next call pays full input on any model" });
	});

	pi.on("session_start", async (_e: any, ctx: any) => {
		ctxRef = ctx;
		if (mode === "auto") {
			const v = ctx.modelRegistry.find("copperline", "auto");
			if (v) await pi.setModel(v);
		}
		write(DECISIONS, { ts: new Date().toISOString(), task_id: TASK_ID, level: "event", event: "plugin_loaded", mode, engine: engine.name, policy_version: policy.version, model_selected: ctx.model ? key(ctx.model.provider, ctx.model.id) : null });
	});

	function receipt() {
		const pinnedKey = tierKey(policy.a_tier ?? "strong"); // configuration A = Pi pinned to this tier
		const p = priceOf(pinnedKey);
		let total = 0, pinned = 0, cached = 0, prompt = 0, calls = 0;
		const lines: string[] = [];
		for (const [k, r] of mix) {
			total += r.usd; calls += r.calls; cached += r.cacheRead; prompt += r.input + r.cacheRead + r.cacheWrite;
			pinned += callCostUsd(p, r);
			lines.push(`- ${k}: ${r.calls} calls, ${r.input + r.cacheRead + r.cacheWrite} prompt tokens (${r.cacheRead} cached), ${r.output} output, $${r.usd.toFixed(4)}`);
		}
		const rec = { task_id: TASK_ID, mode, engine: engine.name, calls, switches: st.switches, reference_cost_usd: +total.toFixed(6), actual_spend_usd: 0, cache_hit_rate: prompt ? +(cached / prompt).toFixed(4) : 0, estimated_cost_if_pinned_to_A_usd: +pinned.toFixed(6), estimate_note: "ESTIMATE: same token counts repriced at A's prices; a real A run would take a different path", model_mix: Object.fromEntries(mix) };
		writeFileSync(join(TRACE_DIR, "receipt.json"), JSON.stringify(rec, null, 2));
		const md = [`Receipt (${mode}, engine ${engine.name})`, ...lines, `Switches: ${st.switches}. Cache hit rate: ${(rec.cache_hit_rate * 100).toFixed(1)}%.`, `Reference cost: $${total.toFixed(4)} (actual spend $0, free tier).`, `Estimated cost if pinned to A (${pinnedKey}): $${pinned.toFixed(4)} — an estimate, not a measured run.`].join("\n");
		writeFileSync(join(TRACE_DIR, "receipt.md"), md + "\n");
		return md;
	}

	pi.on("agent_settled", async (_e: any, ctx: any) => {
		const md = receipt();
		if (ctx?.hasUI) ctx.ui.notify(md, "info");
	});

	pi.registerCommand("route", {
		description: "Explain the router's latest decisions in plain words",
		handler: async (_args: string, ctx: any) => {
			const lines = recent.slice(-5).map((r) => {
				const why = r.policy?.rule ?? "?";
				const e = r.estimates;
				const cost = e ? ` Staying on ${e.stay_model} would have cost about $${e.stay_usd}; ${r.to_model} cost about $${e.switch_usd} for this call.` : "";
				return `Call ${r.call_index}: ran ${r.actual_model} (${r.thinking ?? ""}) because of rule "${why}". The engine suggested ${r.engine?.output?.tier ?? "-"} (${r.engine?.output?.reason ?? "-"}).${cost}`;
			});
			ctx.ui.notify(lines.join("\n") || "No routing decisions yet.", "info");
		},
	});

	pi.registerCommand("route-off", {
		description: "Switch routing off and pin Pi to configuration A's model (policy a_tier)",
		handler: async (_args: string, ctx: any) => {
			mode = "off";
			const at = policy.a_tier ?? "strong";
			const m = ctx.modelRegistry.find(policy.models[at].provider, policy.models[at].id);
			await pi.setModel(m);
			write(DECISIONS, { ts: new Date().toISOString(), task_id: TASK_ID, level: "event", event: "routing_off", pinned: tierKey(policy.a_tier ?? "strong") });
			ctx.ui.notify(`Routing is off. Pinned to ${tierKey(policy.a_tier ?? "strong")}.`, "info");
		},
	});

	pi.registerCommand("route-on", {
		description: "Switch routing back on (copperline/auto)",
		handler: async (_args: string, ctx: any) => {
			mode = "auto";
			await pi.setModel(ctx.modelRegistry.find("copperline", "auto"));
			ctx.ui.notify("Routing is on.", "info");
		},
	});

	// Level 2: sub-task routing. A fresh Pi process gets ONLY a written spec, no history,
	// and runs pinned to the sub-task tier. Its own decisions/receipt go to a sub-folder.
	if (mode === "auto") {
		pi.registerTool({
			name: "delegate_subtask",
			label: "Delegate sub-task",
			description: "Hand a small, well-specified sub-task (e.g. write a focused test, search the codebase for usages) to a cheaper model in a fresh context. It sees only the spec you write, not this conversation.",
			promptSnippet: "Delegate a small, self-contained sub-task to a cheaper model with a written spec",
			promptGuidelines: ["Use delegate_subtask only for self-contained work; put in the spec the goal, the exact files, what you already know, and how to check the result."],
			parameters: Type.Object({
				goal: Type.String(),
				files: Type.Array(Type.String()),
				known_facts: Type.String(),
				done_when: Type.String(),
			}),
			async execute(_id: string, params: any) {
				const spec = [`Goal: ${params.goal}`, `Files: ${params.files.join(", ")}`, `What is already known: ${params.known_facts}`, `Done when: ${params.done_when}`, "Work only on this. Report what you changed or found in under 150 words."].join("\n").slice(0, policy.subtask.max_spec_chars);
				const t = policy.subtask.tier;
				const sub = join(TRACE_DIR, `subtask-${callIndex}`);
				mkdirSync(sub, { recursive: true });
				const started = Date.now();
				const out: string[] = [];
				const code: number = await new Promise((resolve) => {
					const child = spawn("pi", ["--print", "--mode", "json", "--provider", policy.models[t].provider, "--model", policy.models[t].id, "--thinking", policy.models[t].thinking, "--extension", join(HERE, "index.ts"), spec], { env: { ...process.env, ROUTER_MODE: "off", ROUTER_TRACE_DIR: sub }, stdio: ["ignore", "pipe", "pipe"] });
					child.stdout.on("data", (b) => out.push(b.toString()));
					const timer = setTimeout(() => child.kill("SIGTERM"), policy.subtask.timeout_ms);
					child.on("close", (c) => { clearTimeout(timer); resolve(c ?? 1); });
				});
				let final = "";
				for (const line of out.join("").split("\n")) {
					try { const e = JSON.parse(line); if (e.type === "message_end" && e.message?.role === "assistant") final = (e.message.content ?? []).map((b: any) => (b.type === "text" ? b.text : "")).join(""); } catch {}
				}
				write(DECISIONS, { ts: new Date().toISOString(), task_id: TASK_ID, level: "subtask", parent_call_index: callIndex, policy: { version: policy.version, rule: "subtask_tier" }, to_model: tierKey(t), context_given: "spec only (no history)", spec_chars: spec.length, spec, exit_code: code, wall_ms: Date.now() - started, trace_dir: sub });
				return { content: [{ type: "text", text: final || `sub-task ended with code ${code} and no answer` }], details: { exit_code: code } };
			},
		});
	}
}
