# Memo: model routing for Copperline's coding agent

**To:** VP of Engineering, Copperline
**From:** Nole Mohammed, Tenacious
**Date:** 12 December 2026

## Recommendation

**Do not turn routing on for all 220 engineers yet.** Run a two-week pilot first, with routing off by default, on one team that opts in. Go ahead with wider use only if the pilot shows a lower cost per passed task with no drop in pass rate. Today's evidence is too thin to promise savings: 5 tasks, one run each, and a first routed run that hit a bug.

## What we measured (5 held-out tasks, free tiers, $0 spent)

| | Passed | Reference cost per passed task |
|---|---|---|
| A: always the stronger model (Gemini 3.5 Flash-Lite) | 1 of 5 | $0.64 |
| B: always the cheaper model (Gemini 3.1 Flash-Lite) | 1 of 5 | $0.21 |
| Best: the router | 1 of 5 | $0.24 |

Reference cost means the tokens each run used, priced at Google's published rates. Source: RESULTS.md.

- **Savings: not shown yet.** Best cost 37% of A in total. But most of that gap comes from three routed tasks that ended early because of a bug, not from cheaper work. On the one task Best passed, it cost more than A did.
- **The bug is fixed and tested.** Switching between two Gemini models in mid-task broke the next request in 4 of 6 switches. The plugin now repairs the request; a test fails without the fix and passes with it. We could not rerun all tasks after the fix, because the free daily quota ran out.
- **Switching has a real cost.** A new model cannot reuse the old one's cache. For a typical 35,000-token prompt, stepping down to the cheaper model costs 3.3 times more on the next call and takes 9 calls to earn back. The router therefore switches only when the cache is already cold, or when failures justify a stronger model.
- **Prices move.** Google doubles Gemini 3.8 Flash's price on 1 January 2027. The router reads prices from one policy file, which must be checked before each change.

## What an engineer sees

Nothing changes in how they work. Each task ends with a short receipt: which models ran, the cost, and the cache hit rate. Typing `/route` explains the last five model choices in plain words.

## How to turn it off

Type `/route-off` in Pi, or set `ROUTER_MODE=off`. Pi is then pinned to one model, with no routing. `/route-on` turns it back on.

## For the pilot

1. Use paid keys and a model pair at least 3 times apart in price. Our free-tier pair was only 1.2 to 1.7 times apart (KNOWN_GAPS.md, item 1).
2. Run at least 30 tasks per configuration, and run the configurations one after another, so they do not share rate limits.
3. Decide in advance that routing stays on only if its cost per passed task is lower and its pass rate is no worse than always using the stronger model.
