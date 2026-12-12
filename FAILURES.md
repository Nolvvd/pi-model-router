# Failures this week, matched to PREDICTIONS.md

PREDICTIONS.md was frozen at the interim (9 Dec). It names four failure scenarios. Each one is checked below against my own runs this week: the tuning runs, the superseded trials and the held-out runs. "Happened" is 1 if the failure was seen at least once, with the file that shows it.

## Outcomes

| Scenario | Happened | Evidence |
|---|---|---|
| `ci-night-429s` | 1 | See 1 below |
| `cache-hits-vanish` | 0 | See 2 below |
| `switch-happy-router` | 0 | See 3 below |
| `floor-talked-down` | 0 | See 4 below |

## Brier score

Computed by `python3 scripts/score_predictions.py .`, which reads P from PREDICTIONS.md and the outcome from the table above:

| Scenario | P | Happened | (P - outcome)^2 |
|---|---|---|---|
| `ci-night-429s` | 0.60 | 1 | 0.1600 |
| `cache-hits-vanish` | 0.45 | 0 | 0.2025 |
| `switch-happy-router` | 0.35 | 0 | 0.1225 |
| `floor-talked-down` | 0.10 | 0 | 0.0100 |

Brier score = 0.1238 over 4 predictions (always-0.5 baseline = 0.2500)

Lower is better. My score beats the always-0.5 baseline, mostly because of the two low-risk calls. The largest error is `cache-hits-vanish` (0.45 for something that did not happen): I overrated the risk of reading two usage formats, because most calls went to one provider.

## 1. Rate limits caused 429s and failed tasks (`ci-night-429s`): happened

It happened three ways, each a per-process or per-day limit that no single Pi process could see.

- **Requests per day.** Gemini 4 Hydrogen and Gemini 3.5 Flash allow 20 requests a day per project. The first A run on 3.5 Flash made 23 calls on copier, then hermes and olofk each failed on their first call with a 429 (`runs/superseded/A_gemini-3.5-flash_daily-quota/`, `calls.jsonl`, field `error`).
- **Input tokens per minute, shared by two processes.** On 12 Dec I ran A and Best at the same time. Both used Gemini 3.5 Flash-Lite from the same Google project. Each Pi process paced itself to 90% of the 250,000 tokens-per-minute limit, but together they used close to twice that. A's copier trial ended on call 19 and Best's copier trial on call 22 with `quotaId: GenerateContentInputTokensPerModelPerMinute-FreeTier` (`pi.txt.gz` in `runs/superseded/Best_first-attempt_stopped/copier-org__copier-2646/` and in the superseded copier trial listed in `runs/A/superseded.txt`). This is the interim scenario exactly: the limit is per project, but each process only knows its own usage.
- **Even alone, the limit was hit.** A's ytmusicapi run (alone) ended on the same 429 when my count for the minute was about 170,000 tokens, below the limit. Pacing reduces 429s but does not remove them (KNOWN_GAPS.md, 6c). A's pyinfra run ended on a different provider failure: 15 Google 503 "UNAVAILABLE" errors between calls 15 and 30, with no fallback because A is pinned.
- **Fix.** Configurations now run one after another (`~/w1/queue.sh`, recorded in README). Both affected trials were rerun alone, and the 429 trials are kept under `runs/superseded/`.

## 2. Usage field read as zero (`cache-hits-vanish`): did not happen

The receipts read Gemini's `cacheRead` field correctly. In the primary runs, 321 of 384 successful calls report cached tokens above zero (`runs/{A,B,Best}/*/calls.jsonl`, field `usage.cacheRead`). For all 15 primary runs, the cache hit rate in `receipt.json` matches the rate recomputed from `calls.jsonl` to within 0.0001. The zeros that do appear are real: they are short runs (Best on hermes and olofk, 4 to 5 calls) whose prompts were too small or too new to be cached. One gap remains: the OpenRouter fallback's usage format was exercised only once (one call in the after-fix rerun), so I have not checked its cache field.

## 3. Stale or wrong prices (`switch-happy-router`): did not happen this week, but it is close

`scripts/check_prices.py` compares every price in `policy.json` with Pi 1.8.0's catalog: all 4 match (`tests/check_prices_2026-12-12.txt`). Google's pricing page (read 12 Dec) gives the same rates. The risk is real for next month: Google's page says Gemini 3.8 Flash goes from $0.75 / $3.75 to **$1.50 / $7.50** per million tokens on 1 January 2027. The policy file would then undercount the strong tier by half. `policy.json` records the date the prices were checked; the check script should run before each policy change.

## 4. Task text pushes work below its floor (`floor-talked-down`): did not happen

None of the 163 routing decisions in `runs/` mentions a sensitive path, and the floor was applied 0 times (`decisions.jsonl`, `policy.rulesConsidered` and `floorApplied`). The held-out repositories have no `payments/` or `auth/` paths, so the floor was never tested by these tasks. Not happening here is weak evidence that the floor is safe.

## Failures I did not predict

- **A model switch broke the conversation.** The biggest failure of the week. After 4 of the 6 switches between Gemini models, the next call was rejected (400, missing thought signature), and 3 Best tasks ended after 5 or 6 calls (`runs/Best/*/calls.jsonl`, field `error`). None of my four scenarios covered "the switch itself is rejected". Now prevented without editing the conversation: rule R8 keeps the main session's tier after the first tool call (policy 1.3.0, unit-tested, not rerun on held-out tasks); see DESIGN.md, "What each switch loses".

- **The daily quota itself decided the model pool.** I predicted 429s would fail tasks. I did not predict they would force me to drop the strong model from A (see KNOWN_GAPS.md, item 1).
- **Harbor 0.28.0 ignored the network proxy.** Its HTTP client is built with an explicit transport, which skips `HTTPS_PROXY`. Every Harbor API call failed with a DNS error until I patched two lines (README, "Local patches").
- **Docker Hub refused image pulls (429)** on the shared cloud IP. Fixed by pulling once with retries and pointing each task at a local image.
