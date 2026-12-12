# Claims

Each claim gives its number, the file it comes from, and how far it can be trusted. Unless a claim says otherwise, it rests on the **primary** held-out runs in `runs/A`, `runs/B` and `runs/Best` (RESULTS.md, main table). Reruns and stopped attempts are never used for a claim. Confidence: **High** = measured directly and checked twice. **Medium** = measured, but on few runs or with a known gap. **Low** = an estimate or an inference.

## What the runs show

| # | Claim | Number | Source | Confidence |
|---|---|---|---|---|
| 1 | Routing did not change the pass rate on these tasks. | A, B and Best each passed 1 of 5. A and B passed olofk; Best passed copier. | RESULTS.md, per-task table; `runs/*/*/reward.txt` | High that this is what happened. **No conclusion** about pass rates: 5 tasks, one run each. One pass more or less moves the rate by 20 points. |
| 2 | Best's total reference cost was 37% of A's. | $0.2368 vs $0.6351 | RESULTS.md, main table (from `calls.jsonl`, priced with `policy.json`) | Medium as a measurement. **Not a saving claim.** Most of the gap comes from three Best tasks ending after 5 or 6 calls because of the switch bug (claim 6), not from cheaper calls. |
| 3 | On copier, the one task Best passed, Best cost more than A spent failing it. | Best: $0.1229 over 44 successful calls (passed). A: $0.0843 over 19 successful calls (failed, ended on a 429). | `runs/*/copier-org__copier-2646/calls.jsonl`, priced with `policy.json` | Low. One task; A's run was cut short by a rate limit, not by the model, so it may have spent more had it continued. |
| 4 | Best's prompt cache worked about as well as B's and worse than A's. | Cache hit rate: A 91.8%, B 80.4%, Best 82.3% | RESULTS.md, main table | Medium. A's longer runs (up to 71 calls) reuse a longer prefix, which raises its rate. Receipts and `calls.jsonl` agree within 0.0001 on all 15 runs (FAILURES.md, section 2). |
| 5 | The router mostly stayed put. | 100 routing decisions in the primary Best runs: 82 stay, 8 step-downs blocked because they would not pay back within 5 calls, 3 step-downs, 2 step-ups on engine advice, 5 step-ups capped by the strong-call budget. | `runs/Best/*/decisions.jsonl`, field `policy.rule` | High. |
| 6 | Most switches between Gemini models in the primary Best run made the next call fail. | 4 of 6 switches: the next call got error 400 "missing a thought_signature" (hermes, olofk, pyinfra, copier), and in 3 of those tasks it ended the run. The 2 switches in ytmusicapi (to 3.8 Flash and back) worked. | `runs/Best/*/calls.jsonl`, field `error` | High. Reproduced locally with the fix switched off. |
| 7 | Policy 1.3.0 avoids the 400 without touching the conversation: after the first tool call the main session keeps its tier (R8), and sensitive-path floors still win. | Unit test: with no tool history, advice moves mid to strong; with tool history it stays mid (`context_lock`); a `payments/` path still forces strong. | `tests/policy_context_lock_2026-12-12.txt` | Medium for the rule (tested). **Not run on the held-out tasks:** the daily quota was spent. The interim placeholder fix (policy 1.2.0 + patch) is in `runs/reruns/` and is no longer in the code. |

## What the cost model says

| # | Claim | Number | Source | Confidence |
|---|---|---|---|---|
| 8 | With a warm cache, stepping down from 3.5 Flash-Lite to 3.1 Flash-Lite does not pay back within the 5-call limit. | Next call: $0.0095 after switching vs $0.0028 staying; payback 9 calls (prompt 35,000 tokens) | `tests/estimator_examples_2026-12-12.txt` (real estimator, policy prices) | Medium. It depends on the 300 s cache lifetime, which is my assumption (KNOWN_GAPS.md, 8). |
| 9 | A step down pays at once when the cache is already cold. | After 400 s idle: $0.0095 to switch vs $0.0118 to stay; payback 0 calls | same file | Medium, same assumption. |
| 10 | Every price in the policy matches Pi 1.8.0's catalog and Google's pricing page on 12 Dec 2026. | 5 of 5 match | `tests/check_prices_2026-12-12.txt`; Google AI Studio pricing page, read 12 Dec | High for 12 Dec. Gemini 3.8 Flash doubles on 1 Jan 2027 (FAILURES.md, section 3). |

## What I do not claim

- **No saving at Copperline's scale.** Five tasks, one run each, a broken first Best run and an A/B price gap of 1.2x (input) and 1.7x (output) cannot support a dollar figure for 220 engineers.
- **No claim that routing keeps quality.** Pass rates are equal and tiny.
- **No claim that pacing prevents 429s.** A's ytmusicapi run hit the per-minute limit when my own count was below it (KNOWN_GAPS.md, 6c).
- **No claim about the `llm` engine.** It was not used in held-out runs.
