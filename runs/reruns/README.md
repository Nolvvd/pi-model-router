# Reruns and stopped attempts

Primary results are in `runs/A`, `runs/B` and `runs/Best`: the first complete run of each configuration on each held-out task. Nothing here replaces them (tutor guidance, 12 Dec: keep the original held-out runs; a rerun goes in a separate, labelled row).

| Folder | What it is | Why it exists |
|---|---|---|
| `runs/reruns/Best_after-fix_stopped-by-quota/` | "Best, after fix": stopped during task 2 when the daily quota ran out | The original Best run hit a router bug: after a switch between Gemini models, the next call was rejected (400, missing thought signature). That run used a first fix that added a placeholder signature in `before_provider_request`. The fix edited base Pi context, so it was removed in policy 1.3.0 and replaced by rule R8 (no tier change after the first tool call). Same policy 1.2.0, same tasks, run after the original finished. Gemini 3.5 Flash-Lite's 500 requests a day ran out at 10:12 UTC (copier ended on that 429, hermes failed on its first call), so I stopped it while olofk was starting (its 0 result means "stopped", not "failed"). |
| `runs/superseded/Best_first-attempt_stopped/` | Best's first attempt (copier, hermes, olofk) | Ran alongside A and hit the same shared limit (copier ended on a 429 at call 22). I stopped it so the configurations could run one after another. The full Best run in `runs/Best/` started after A finished, with the same code and policy (1.2.0). |
| `runs/superseded/A_gemini-3.5-flash_daily-quota/` | A on the earlier pool, pinned to gemini-3.5-flash | That model allows 20 requests a day per project on the free tier. The quota ran out after 23 calls on copier, so hermes and olofk failed on their first call. The pool was changed (KNOWN_GAPS.md, item 1). |
