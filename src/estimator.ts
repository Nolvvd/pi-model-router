// Switch-cost model. Prices are USD per million tokens from policy.json.
// Stay: the prefix is read from the warm cache (if warm) and only the new tail is billed at full input.
// Switch: a new model cannot read the old model's cache, so the whole prefix is billed at full input
// plus any cache-write premium. Output is assumed equal either way and priced per model.

export interface Price { input: number; output: number; cacheRead: number; cacheWrite: number }

export interface Estimate {
	prefixTokens: number;
	cachedTokens: number; // tokens we expect the provider to report as cache reads if we stay
	cacheWarm: boolean;
	secondsSinceLastCall: number | null;
	stayUsd: number; // next call on the current model
	switchUsd: number; // next call on the candidate model (cold cache)
	targetWarmUsd: number; // a later call on the candidate once its cache is warm
	paybackCalls: number | null; // calls after the switch until it is cheaper overall; null = never
	pays: boolean;
}

const M = 1_000_000;

export function estimate(opts: {
	prefixTokens: number;
	newTokens: number; // part of the prefix added since the last call (never cached)
	expectedOutput: number;
	current: Price;
	target: Price;
	sameModel: boolean;
	secondsSinceLastCall: number | null;
	cacheTtlSeconds: number;
	cacheReset: boolean; // compaction since the last call
	maxPaybackCalls: number;
}): Estimate {
	const { prefixTokens, current, target } = opts;
	const newTokens = Math.min(opts.newTokens, prefixTokens);
	const warm =
		!opts.cacheReset && opts.secondsSinceLastCall !== null && opts.secondsSinceLastCall < opts.cacheTtlSeconds;
	const cachedTokens = warm ? prefixTokens - newTokens : 0;
	const stayUsd =
		(cachedTokens * current.cacheRead + (prefixTokens - cachedTokens) * current.input + opts.expectedOutput * current.output) / M;
	if (opts.sameModel) {
		return { prefixTokens, cachedTokens, cacheWarm: warm, secondsSinceLastCall: opts.secondsSinceLastCall, stayUsd, switchUsd: stayUsd, targetWarmUsd: stayUsd, paybackCalls: 0, pays: true };
	}
	const switchUsd = (prefixTokens * (target.input + target.cacheWrite) + opts.expectedOutput * target.output) / M;
	// Steady-state cost per later call (warm on both sides), with a similar new tail each call.
	const tail = Math.max(newTokens, 500);
	const stayWarm = ((prefixTokens) * current.cacheRead + tail * current.input + opts.expectedOutput * current.output) / M;
	const targetWarmUsd = (prefixTokens * target.cacheRead + tail * target.input + opts.expectedOutput * target.output) / M;
	const extraNow = switchUsd - stayUsd;
	const savingPerCall = stayWarm - targetWarmUsd;
	let paybackCalls: number | null;
	if (extraNow <= 0) paybackCalls = 0;
	else if (savingPerCall <= 0) paybackCalls = null;
	else paybackCalls = Math.ceil(extraNow / savingPerCall);
	const pays = paybackCalls !== null && paybackCalls <= opts.maxPaybackCalls;
	return { prefixTokens, cachedTokens, cacheWarm: warm, secondsSinceLastCall: opts.secondsSinceLastCall, stayUsd, switchUsd, targetWarmUsd, paybackCalls, pays };
}

export function callCostUsd(p: Price, u: { input: number; output: number; cacheRead: number; cacheWrite: number }): number {
	return (u.input * p.input + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite + u.output * p.output) / M;
}
