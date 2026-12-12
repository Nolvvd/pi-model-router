# PREDICTIONS.md

Each number is my probability (0 to 1) that the failure happens **in my own runs this week**, meaning my tuning runs and held-out runs through Harbor for the Week 1 Final. Each prediction is scored against FAILURES.md with a Brier score. Every reason points at a named feature of my plugin or of how I will run it.

## How I run this week (the facts behind the numbers)

- **Two free providers, $0 spend:** Nemotron 3 Ultra (free) through OpenRouter, and Gemini 4 Hydrogen through Google AI Studio's free tier.
- **Tight limits:** OpenRouter's free tier allows 50 requests a day. Gemini 4 Hydrogen returned 503 "high demand" on 3 of 3 test runs on 9 Dec, between 15:01 and 15:38 EAT.
- **Harbor runs tasks in parallel,** and each Pi process calls the provider on its own, with no shared limiter.
- **The router prices switches from a hand-written price table** in the policy file. It is not refreshed during the week.
- **The two providers report usage in different fields,** so my receipt code has to map both.

## Predictions

| Scenario | P | Reason |
|---|---|---|
| Parallel runs hit provider rate limits, causing 429s and failed tasks (`ci-night-429s`) | 0.60 | Harbor runs A, B and Best in parallel, and each Pi process has no shared limiter. On free tiers with 50 requests a day and an overloaded Gemini model, 429/503 errors are the most likely failure. |
| Usage field read as zero, so the cache hit rate is wrong in receipts (`cache-hits-vanish`) | 0.45 | I use two providers with different usage fields. My receipt code must map both, and a missed field silently reads 0 instead of raising an error. This is the most likely bug in a first version. |
| Stale or wrong prices used to price a switch (`switch-happy-router`) | 0.35 | My price table is hand-written and not refreshed. Providers are unlikely to change prices this week, but a wrong ratio in my own table, such as cache read at 0.1x when it is 0.05x for some models, is a real risk. |
| Task text pushes a sensitive sub-task below its floor (`floor-talked-down`) | 0.10 | My floors are applied after the engine and keyed on the paths a task touches, never on labels from the task text. SWE-rebench tasks have no `payments/` or `auth/` paths, so the floor rarely fires at all. |

## Why the numbers are spread out

The two highest predictions follow directly from how I will run (free tiers, parallel runs) and from building a first version (two different usage formats). The lowest needs inputs my benchmark tasks do not contain. I kept every number between 0.10 and 0.60, because a Brier score punishes confident mistakes most, and none of these is certain before the runs start.
