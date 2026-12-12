# Routing policy (version 1.3.0)

This file explains, in plain words, the rules in `policy.json`. The code that applies them is `src/policy.ts` (rules R1 to R6 with R5b, then R8, then the floor R7, in that order) and `src/index.ts` (fallback, pacing, sub-tasks). If a rule here has no code, or the code has a rule not listed here, that is a bug.

**Who decides.** A *decision engine* only gives advice: a suggested tier and how confident it is. The *policy* below makes the decision. The minimum tier for sensitive work is applied last, after the engine has answered, so neither the engine nor anything written in the task can push the model below it.

## Allowed models

| Tier | Model | Reasoning effort | Reference price, $ per million tokens (input / output / cached input) |
|---|---|---|---|
| cheap | Google `gemini-3.1-flash-lite` | low | 0.25 / 1.50 / 0.025 |
| mid | Google `gemini-3.5-flash-lite` | medium | 0.30 / 2.50 / 0.03 |
| strong | Google `gemini-3.8-flash` | medium | 0.75 / 3.75 / 0.075 |
| fallback (other provider) | OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free` | medium | 0.50 / 2.15 / 0.10 |

Prices are the published rates in Pi 1.8.0's model catalog, checked 12 Dec 2026. We pay $0 (free tiers); the prices are used to estimate and report what the same tokens would cost. No other model may be used.

**Why this pool.** The free tier allows only 20 requests a day per project on the stronger Gemini models (3.5 Flash, 3.8 Flash, Gemini 4 Hydrogen) and 500 on the Flash-Lite models (AI Studio rate-limit page, 12 Dec). A full run of 5 tasks needs about 125 calls, so only Flash-Lite models can serve as the everyday tiers. Strong (3.8 Flash) is kept for short step-ups and capped by R5b. The configuration pinned to mid is A; pinned to cheap is B.

## Rules

| # | Rule | What it does | Setting |
|---|---|---|---|
| — | Start | A task starts on the **mid** tier. | `start_tier` |
| R1 | Engine advice | Follow the engine's suggested tier only if its confidence is at least 0.5. | `min_engine_confidence` (default 0.5) |
| R2 | Step up | If the run shows at least 2 trouble signals, move up one tier. Signals: 2+ failed commands in the last 4 tool results; tests failing; the same file edited 3+ times; 8+ turns without an edit. | `step_up.min_signal_score` = 2 |
| R3 | Step down | Move down a tier only after 4 clean tool results in a row **and** only if the switch pays for itself within 5 calls (see "When a switch pays"). | `step_down` |
| R4 | No switch | Do not change tier again within 3 calls of the last change, except to step up. | `no_switch.min_calls_between_switches` = 3 |
| R5 | Cost ceiling | Once a task's reference cost passes **$0.50**, the strong tier is no longer used (the floor in R7 still applies). | `cost_ceiling_per_task_usd` |
| R5b | Strong-call budget | At most **2** calls per task on the strong tier, because its free quota is 20 a day. After that, strong is capped to mid. | `strong_calls_per_task` = 2 |
| R6 | Latency target | If the strong tier's median call takes over **30 s** and nothing is failing, use mid instead. | `latency_target_ms_per_call` |
| R8 | Context lock | Once the session holds tool calls, keep the current tier. The router never edits the conversation, and changing Gemini model after a tool call makes the next call fail (Pi drops the old model's thought signatures). Cheaper work goes to sub-tasks (S), which start fresh. | `main_session_switch` = before_tool_history |
| R7 | Floor for sensitive work | If the session has touched a path containing `payments/` or `auth/`, use at least the **strong** tier. Applied last, so it overrides R8: if it forces a change after tool calls, the next call may fail with a 400 and the task stops. That is deliberate (fail closed): sensitive work never runs on a weaker model. | `sensitive_paths` |
| F | Provider fallback | After 2 failed calls in a row with a 429 (rate limit) or 503 (overloaded) error, send the retry to the other provider (OpenRouter) and stay there for the rest of the task (switching back would break R8). On a 429 that says "retry in N s", wait N s first. | `provider_fallback` |
| P | Pacing | Wait between calls so free-tier limits are not hit: a minimum gap per model and at most 90% of 250,000 prompt tokens per minute. Pacing never changes the request, and nothing else in the plugin does either. | `rate_limit_*` |
| S | Sub-tasks | A sub-task handed off with `delegate_subtask` runs on the **cheap** tier in a fresh context that receives only the written spec (max 6,000 characters), with a 10-minute limit. | `subtask` |
| — | Off switch | `/route-off` (or `ROUTER_MODE=off`) stops all routing and pins Pi to configuration A's model (the mid tier, gemini-3.5-flash-lite). | `a_tier` = mid |

## When a switch pays

A new model cannot read the old model's prompt cache. Before any switch the router estimates the next call two ways: **stay** (the cached part of the conversation billed at the cached price) and **switch** (the whole conversation billed at the new model's full input price, plus any cache-write premium; Gemini charges none). A step down is allowed only if the extra cost now is earned back by the cheaper model within 5 calls. Switching is cheapest when the cache is already cold: after more than 300 s idle, after a compaction, or at the start of a sub-task.

## Changing this policy

Change `policy.json`, raise `version`, and re-check the change against the decision records in `traces/` before using it.
