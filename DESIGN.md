# Design

## Platform and how the plugin is loaded

Pi `@earendil-works/pi-coding-agent` **1.8.0**, run through Harbor **0.28.0** with Harbor's built-in `pi` adapter (`harbor/agents/installed/pi.py`), subclassed in `harbor_agent/copperline_pi.py`. The adapter passes only its own `--extension` files, so the subclass uploads `src/` and `policy.json` to `/tmp/copperline-router/` in the task container and adds `--extension /tmp/copperline-router/src/index.ts`. Every Harbor run writes a `plugin_loaded` event (mode, engine, policy version) as the first line of its `decisions.jsonl`, which shows the plugin was loaded in that run.

## Engines and their shared interface

`src/engines.ts` defines `Engine.advise({features, currentTier, firstUserText, reason}) -> {tier, confidence, reason, engine, inputs}`.

- **rules** (our Best engine, no LLM): steps up on 2+ trouble signals, holds on 1, suggests stepping down after 4 clean tool results.
- **llm**: asks the cheap model for one word (cheap, mid or strong) from the task text and the signals. It runs only on the first call of a user turn, to save free-tier quota.

The engine is picked with `ROUTER_ENGINE`; `policy.ts` does not know which engine answered. An engine's answer is advice. `decide()` applies R1 to R7 in order, and the sensitive-path floor (R7) comes last, so no engine answer and no task text can go below it. (The floor is triggered by paths the agent actually touched, not by words in the task.)

## Levels of routing and the context each receives

| Level | Where | Context the work receives | Cost |
|---|---|---|---|
| Per LLM call | Pi's virtual-model hook: `registerVirtualModel({route})` registers `copperline/auto`, and Pi calls `route()` before every request | Pi's own full context, unchanged. The plugin never rewrites a request (`before_provider_request` returns `undefined`; it only waits there to pace requests) | A switch re-bills the whole prefix at full input price on the new model |
| Sub-task | `delegate_subtask` tool: a new `pi --print` process pinned to the cheap tier | Only a written spec: goal, files, known facts, "done when", capped at 6,000 characters. No history | Fresh context: no cache to lose; pays only for the spec and the child's own work |

A change of model in `route()` takes effect at that very call: Pi asks the router before each request. `scripts/test_switch_next_call.sh` forces a switch at call 2 and checks the model Pi recorded on that call's assistant message; the output is in `tests/switch_next_call_2026-12-12.txt` (PASS). In every Best trace, `to_model` (what the router chose) can be compared with `actual_model` (what Pi recorded).

## Switch-cost model (`src/estimator.ts`)

Before each call the router estimates the prompt size P (last reported prompt + its output + the new tail T added since). Prices come from `policy.json`.

- Cache warm = same model, less than `cache_ttl_seconds` (300) since the last call, no compaction since.
- **Stay** = (P − T) × cached price + T × input price + expected output × output price (cached part only if warm).
- **Switch** = P × (input price + cache-write premium) + expected output × output price. Gemini has no write premium (0 in the catalog).
- **Payback** = (switch − stay) ÷ (per-call saving once the new model is warm). A step down is allowed only if payback ≤ 5 calls.

Worked examples from the real estimator with `policy.json` prices (P = 35,000, T = 2,000, expected output 500; script `tests/estimator_examples.mts`, output in `tests/estimator_examples_2026-12-12.txt`):

| Move | Stay ($) | Switch now ($) | Payback (calls) | Allowed? |
|---|---|---|---|---|
| mid to cheap, cache warm (20 s since last call) | 0.00284 | 0.00950 | 9 | No (limit 5) |
| mid to cheap, cache cold (400 s idle) | 0.01175 | 0.00950 | 0 | Yes |
| mid to strong, cache warm | 0.00284 | 0.02813 | never | Not on price; only on failure signals (R2) |

So with a warm cache a step down from 3.5 Flash-Lite to 3.1 Flash-Lite costs 3.3 times more on the next call and takes 9 calls to earn back. Our two everyday models are too close in price for a mid-session step down to pay; it pays only when the cache has gone cold. Step-ups never pay on price; they are bought for a better chance of passing.

Every decision record logs both estimates; the following `message_end` adds the cached and uncached token counts Gemini actually reported, so each estimate can be checked. Google's docs do not state the lifetime of an implicit cache, so 300 s is our assumption (see KNOWN_GAPS.md).

## What each switch loses

- **Prompt cache.** The new model starts cold and pays full input on the whole prefix (visible as `cacheRead: 0` on the first call after a switch).
- **Thinking.** Pi drops the previous model's thinking blocks after a model change, so the new model sees the old model's tool calls and text but not its reasoning.
- **Thought signatures (found in the held-out runs).** Gemini 3+ attaches an encrypted signature to each function call and requires it to be sent back. Pi drops signatures that came from another model, so after a Gemini-to-Gemini switch the next call can fail with error 400. In the original Best run (policy 1.2.0) 4 of 6 switches hit it, and it ended 3 of 5 tasks. A first fix added placeholder signatures in `before_provider_request`, but that edited the base session's request, which the brief forbids. **Policy 1.3.0 removes it.** The plugin now never changes the conversation; instead rule R8 (context lock) keeps the main session on its tier once it holds tool calls, and a provider fallback stays on the fallback for the rest of the task. Cheaper work moves to sub-tasks (`delegate_subtask`), which start from a fresh context, so no signature crosses models. Cost: mid-session step-ups and step-downs no longer happen; routing decides the start tier, sub-task tier and fallback. `tests/policy_context_lock_2026-12-12.txt` checks R8.
- **Formatting.** The OpenRouter fallback uses a different API format. Pi converts the tool calls, but provider-specific reasoning fields do not carry over.
- **Sub-task:** the child loses all history except what the spec says. That is by design; the spec fields exist to stop the child rediscovering what the parent knew.

## Compaction

Pi's compaction replaces old history with a summary, which changes the front of the prompt. The plugin treats `session_compact` as a cache reset (`cacheReset = true`; the next estimate assumes a cold cache on every model) and logs a `compaction` event. Compaction summaries are routed to the cheap tier (`reason: "direct"`).

## Pacing and errors

Free tiers return 429 errors (we saw 5 requests per minute and 20 per day on Gemini 4 Hydrogen and 3.5 Flash, and 250,000 input tokens per minute on Flash-Lite). The plugin waits in `before_provider_request` (minimum gap per model, plus a 60-second window of prompt tokens). Harbor runs also set Pi's provider retries to 6 with up to 75 s of server-requested delay. A 429 with "retry in N s" makes the router wait N s. After 2 failures in a row it falls back to OpenRouter.
