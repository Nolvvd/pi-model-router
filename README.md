# Copperline router: a model router for the Pi coding agent

A Pi extension that chooses, call by call, which model and reasoning effort handles the next piece of work, prices every switch against the warm prompt cache before making it, logs every decision, and can be switched off with one command. Built for the TRP2 Week 1 Final ("The Routed Harness").

Read in this order: [MEMO.md](MEMO.md) (the recommendation) · [RESULTS.md](RESULTS.md) · [POLICY.md](POLICY.md) · [DESIGN.md](DESIGN.md) · [CLAIMS.md](CLAIMS.md) · [KNOWN_GAPS.md](KNOWN_GAPS.md) · [FAILURES.md](FAILURES.md).

**Policy versions.** The held-out runs in `runs/A`, `runs/B` and `runs/Best` ran under policy 1.2.0. The code here is policy 1.3.0: it adds rule R8 (context lock) and removes an interim request patch, so the plugin never edits the conversation Pi sends. 1.3.0 is unit-tested but was not rerun on the held-out tasks (daily quota). See KNOWN_GAPS.md, 8b.

## Pinned versions

| Component | Version |
|---|---|
| Pi | `@earendil-works/pi-coding-agent` 1.8.0 |
| Harbor | 0.28.0 (`uv tool install harbor==0.28.0`) |
| Agent adapter | Harbor's built-in `pi` adapter, subclassed in `harbor_agent/copperline_pi.py` (`CopperlinePi`) |
| Benchmark | SWE-rebench leaderboard tasks on Harbor; the 5 ids in [HELDOUT.md](HELDOUT.md) |

## Install the plugin into Pi (one command)

```bash
npm i -g @earendil-works/pi-coding-agent@1.8.0 && pi install ./   # or run with:  pi --extension ./src/index.ts
```

Then select the router with `ROUTER_MODE=auto pi --extension ./src/index.ts`, or choose `copperline/auto` in `/model`.

Keys come from the environment (`GEMINI_API_KEY`, `OPENROUTER_API_KEY`). Never commit them. Run Pi in a container: Pi has no permission prompts, and extensions run with full access.

## Run a configuration through Harbor on a list of task ids (one command)

```bash
scripts/run_config.sh <A|B|Best> <tasks_dir> <out_dir> [n_concurrent]
```

`<tasks_dir>` holds the tasks downloaded with `harbor download swe-rebench/<id>`. A = Pi pinned to `gemini-3.5-flash-lite` (the mid tier). B = Pi pinned to `gemini-3.1-flash-lite`. Best = `copperline/auto` with the rules engine.

**Run one configuration at a time** when they share a model and a Google project. Each Pi process paces itself to the per-minute token limit but cannot see the others, so two at once go over it (FAILURES.md, section 1). Use `-n 1` and start the next configuration when the last one ends. Then:

```bash
python3 scripts/export_runs.py <out_dir> .   # copies Harbor output into runs/ and Best decisions into traces/
python3 scripts/export_runs.py <rerun_out_dir> . reruns   # labelled reruns, kept apart from the primary runs
python3 scripts/build_results.py .           # writes RESULTS.md from runs/ only
```

## Engineer controls (inside Pi)

- `/route`: explains the last 5 decisions in plain words (model, rule, engine advice, stay and switch cost).
- `/route-off`: switches routing off and pins Pi to one model (configuration A's model). `/route-on` turns it back on. `ROUTER_MODE=off` does the same from the start.
- Receipt: at the end of each task, `receipt.md` and `receipt.json` show the model mix, reference cost, cache hit rate and the estimated cost of staying pinned to A's model, labelled as an estimate.
- Traces: one JSONL record per decision in `decisions.jsonl` (exported to `traces/<task>.jsonl` for Best runs).

## Repository map

| Path | What |
|---|---|
| `src/index.ts` | The extension: virtual model `copperline/auto`, `route()`, pacing, traces, receipt, commands, `delegate_subtask` tool |
| `src/policy.ts`, `policy.json`, `POLICY.md` | The policy: rules R1 to R8 (with R5b), and the readable version |
| `src/engines.ts` | Two engines behind one interface: `rules` (no LLM) and `llm` |
| `src/estimator.ts` | Stay and switch cost estimates |
| `src/signals.ts` | Session features: failed commands, failing tests, repeated edits, turns without progress |
| `harbor_agent/copperline_pi.py` | Harbor agent that loads the plugin |
| `scripts/` | Run, export, results and test scripts |
| `runs/`, `traces/` | Harbor outputs for A, B, Best; Best decision records. `runs/reruns/` and `runs/superseded/` hold labelled extra runs (see their README) |
| `tests/` | Tests and their dated outputs: context lock (R8), strong-call budget rule, estimator examples, price check, and the earlier switch tests |

## Credits and what is ours

- Pi (`@earendil-works/pi-coding-agent`, MIT) is a dependency and is **not** copied here. We read its `examples/extensions/jev-router.ts` (the `registerVirtualModel` pattern) and the docs `virtual-models.md` and `extensions.md`. No code from pi-jev-router or any other router was copied.
- Harbor's `pi` adapter is subclassed, not copied.
- Everything in `src/`, `harbor_agent/`, `scripts/` and the Markdown files was written for this project, by Nole with an AI coding agent, and checked by Nole.
- Local environment fixes, not part of the plugin: two lines of Harbor 0.28.0's HTTP client were patched on our machine to respect `HTTPS_PROXY` (see KNOWN_GAPS.md), and each task's Dockerfile got our proxy's CA certificate so containers could install Pi through the proxy. Neither change touches the tasks' tests.
