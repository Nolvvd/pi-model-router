// Decision engines. An engine only ADVISES a tier, an effort and a confidence.
// The policy (policy.ts) decides, and applies floors after the engine has answered.

import type { Features } from "./signals.ts";

export type Tier = "cheap" | "mid" | "strong";
export interface Advice { tier: Tier; confidence: number; reason: string; engine: string; inputs: Record<string, unknown> }

export interface Engine {
	name: string;
	advise(input: { features: Features; currentTier: Tier; firstUserText: string; reason: string }, ctx: any): Promise<Advice>;
}

const ORDER: Tier[] = ["cheap", "mid", "strong"];

/** Engine 1: rules over session features. No LLM. */
export const rulesEngine: Engine = {
	name: "rules",
	async advise({ features: f, currentTier }) {
		const inputs = { signals: f.signals, cleanToolResults: f.cleanToolResults, turnsWithoutEdit: f.turnsWithoutEdit, calls: f.calls, prefixTokens: f.prefixTokens };
		const i = ORDER.indexOf(currentTier);
		if (f.signalScore >= 2) return { engine: "rules", tier: ORDER[Math.min(i + 1, 2)], confidence: 0.8, reason: `trouble signals: ${f.signals.join(", ")}`, inputs };
		if (f.signalScore === 1) return { engine: "rules", tier: currentTier, confidence: 0.6, reason: `one signal (${f.signals[0]}): hold`, inputs };
		if (f.cleanToolResults >= 4 && i > 0) return { engine: "rules", tier: ORDER[i - 1], confidence: 0.6, reason: `${f.cleanToolResults} clean tool results in a row`, inputs };
		return { engine: "rules", tier: currentTier, confidence: 0.5, reason: "no signal: stay", inputs };
	},
};

/**
 * Engine 2: asks the cheapest model in the pool to rate difficulty from a short feature summary.
 * Only called on the first request of a user turn (reason "user") to save free-tier quota;
 * otherwise it repeats its last answer.
 */
export function llmEngine(cheapModel: () => any): Engine {
	let last: Advice | undefined;
	return {
		name: "llm",
		async advise({ features: f, currentTier, firstUserText, reason }, ctx) {
			const inputs = { signals: f.signals, calls: f.calls, prompt_chars: firstUserText.length };
			if (reason !== "user" && last) return { ...last, inputs, reason: `reused: ${last.reason}` };
			try {
				const model = cheapModel();
				const prompt = `You route a coding agent between three models: cheap, mid, strong.\nTask (truncated):\n${firstUserText.slice(0, 3000)}\nSession signals: ${f.signals.join(", ") || "none"}; calls so far: ${f.calls}.\nAnswer with one word: cheap, mid or strong.`;
				const msg = await ctx.modelRegistry.streamSimple(model, { messages: [{ role: "user", content: prompt, timestamp: Date.now() }] }, { reasoning: "low" }).result();
				const out = (msg.content ?? []).map((b: any) => (b.type === "text" ? b.text : "")).join(" ").toLowerCase();
				const tier = (ORDER.find((t) => out.includes(t)) ?? currentTier) as Tier;
				last = { engine: "llm", tier, confidence: ORDER.some((t) => out.includes(t)) ? 0.7 : 0.2, reason: `llm said "${out.trim().slice(0, 40)}"`, inputs };
				return last;
			} catch (e: any) {
				return { engine: "llm", tier: currentTier, confidence: 0, reason: `llm engine error: ${String(e?.message ?? e).slice(0, 80)}`, inputs };
			}
		},
	};
}
