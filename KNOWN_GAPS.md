# Known gaps

Every gap I know of, so no number in this repo is read as stronger than it is.

## The comparison itself

1. **A and B are only 1.2x (input) and 1.7x (output) apart in price, not 3x.** The brief asks for a strong model costing at least three times the cheap one. On the free tier, the models that are 3x or more above Gemini 3.1 Flash-Lite (3.5 Flash, 3.8 Flash, Gemini 4 Hydrogen) allow 20 requests a day per Google project (AI Studio rate-limit page, 12 Dec). A full run of 5 tasks took 126 calls on B. So A is pinned to Gemini 3.5 Flash-Lite (0.30 / 2.50) and B to Gemini 3.1 Flash-Lite (0.25 / 1.50). This was a deliberate choice, made on 12 Dec, to finish A, B and Best on every held-out id. Spreading one configuration across many Google projects would have broken Google's rule against getting around usage limits, so I did not do that.
2. **The strong tier (Gemini 3.8 Flash) is capped at 2 calls per task** (rule R5b), because only 13 of its 20 daily requests were left. Best is therefore mostly a router between two Flash-Lite models, with rare step-ups.
3. **A, B and Best all use one provider (Google)** for normal calls. OpenRouter is only the fallback after two 429 or 503 errors in a row.
4. **One run per task per configuration.** With 5 tasks, one pass more or less changes the pass rate by 20 points. No difference in pass rate here is statistically meaningful.
5. **Reasoning effort is not identical.** A and B use Harbor's Pi default (`medium`, recorded in `calls.jsonl`). In Best, the cheap tier runs at `low` and mid and strong at `medium`, as set in `policy.json`.

6b. **Three of A's five primary runs ended on a provider error, not when the agent finished.** copier and ytmusicapi ended on a 429 (input tokens per minute) and pyinfra on a run of Google 503 "UNAVAILABLE" errors (15 of its 31 calls failed). A is Pi pinned to one model, so it has no fallback provider; Best does. These runs stay as the primary A results (tutor guidance, 12 Dec). Any rerun is a separate labelled row in RESULTS.md.
6c. **My pacing undercounts Google's per-minute token count.** A's ytmusicapi run hit the 250,000 tokens-per-minute limit when my own count for that minute was about 170,000 tokens (5 calls from 09:42:08 to 09:43:10 UTC in its `calls.jsonl`, plus the next prompt). I do not know what Google counts that I do not, so I cannot claim the pacing prevents 429s.

6d. **The provider fallback (rule F) never fired in the held-out runs.** There are 0 `provider_fallback` records in `runs/Best/*/decisions.jsonl`, though Best's copier and ytmusicapi runs saw 503 and 429 errors. Pi retried those inside the provider and then ended the run without asking the router for a retry model, so the router never saw two failures in a row. The rule works only when Pi routes the retry through the virtual model. It did fire once in the "Best, after fix" rerun (copier, call 27 to OpenRouter after Google 503s, `runs/reruns/Best_after-fix_stopped-by-quota/copier-org__copier-2646/decisions.jsonl`), and the switch back to Google at call 28 succeeded with the signature placeholder.

## Costs

6. **We spent $0.** All dollar figures are reference costs: the tokens each provider reported, priced at Pi 1.8.0's catalog rates (checked 12 Dec 2026). They show what the same run would cost on a paid key, not money spent.
7. **The receipt line "estimated cost if pinned to A" is an estimate, and in these runs it used the wrong model.** It reprices Best's own tokens at A's prices; it is not a measured A run (that is `runs/A/`). The receipts in `runs/` were written before I moved A to the mid tier, so they reprice at gemini-3.8-flash, not at A's gemini-3.5-flash-lite. The code now reads A's tier from `policy.json` (`a_tier`). No figure in RESULTS.md, CLAIMS.md or MEMO.md uses this receipt line. Also, A's copier receipt shows $0 because that trial started under policy 1.1.0, which had no price for gemini-3.5-flash-lite; RESULTS.md reprices every call from `calls.jsonl` with the current prices.
8. **The 300-second cache lifetime is an assumption.** Google's caching docs say implicit caching is automatic but do not give its lifetime. The estimator uses 300 s.

## Runs that were replaced or changed

8b. **The primary Best run has a bug, and the code now differs from the code that ran.** In the original held-out Best run (policy 1.2.0), 4 of the 6 switches between Gemini models made the next call fail with error 400 (missing thought signature), and 3 tasks ended on it. These runs stay as the primary Best results. My first fix put placeholder signatures into the base session's request; the "Best, after fix" rerun used it and stopped when the daily quota ran out (`runs/reruns/`). That fix edited base Pi context, which the brief forbids, so **policy 1.3.0 removed it** and added rule R8 (context lock: no tier change after the first tool call; sticky fallback). Policy 1.3.0 is unit-tested but was **not run on the held-out tasks**, because the free daily quota for Gemini 3.5 Flash-Lite was used up and resets after the deadline. Under 1.3.0, the switches that failed would not have happened; I do not claim what the pass rate would have been.

9. **Superseded trials.** Earlier A trials on Gemini 4 Hydrogen and on Gemini 3.5 Flash stopped when the 20-requests-a-day limit was reached (Hydrogen on copier after 13 calls; 3.5 Flash on copier after 23 calls, then 1-call failures on hermes and olofk). They are not in the results. The 3.5 Flash and parallel-run trials are kept, unchanged, under `runs/superseded/` as evidence for FAILURES.md. The Hydrogen smoke-run folder was deleted before I decided to keep superseded runs, so only its call count (13) in this file remains. A trial that was rerun inside the same configuration is named in `runs/<config>/superseded.txt`.
10. **Policy version changed during the day.** B's trials and the first A trial (copier) started under policy 1.1.0. Best and the remaining A trials ran under 1.2.0. In mode `off` (A and B) only the pacing settings are read, so the routing rules did not affect A or B.
11. **The `llm` engine was not used in held-out runs.** Best used the `rules` engine. The `llm` engine is in the code and was only run locally, because every extra model call spends the same small daily quota.
12. **`task_id` reads `unknown` inside the containers.** Harbor does not pass the task id to the agent. `scripts/export_runs.py` fills it in from the trial folder name.

## Local changes to tools we did not write

13. **Harbor 0.28.0 was patched locally** (2 lines, in `harbor_client/validation.py` and `harbor/api/client.py`) so that its HTTP client uses the `HTTPS_PROXY` setting. Without this, Harbor could not reach its own API from our network. See README.md.
14. **Each task's Dockerfile and task.toml were changed locally.** The Dockerfile adds our network's proxy certificate, and task.toml points to a locally built image, because Docker Hub's anonymous pull limit returned 429. Task code and tests were not changed.
