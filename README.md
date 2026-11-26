# hopproof

**An AI agent plays the Wikipedia speedrun from memory. Kane CLI walks every hop in a real browser, and every link the agent invents gets caught, proven absent, and fed back until the route is real.**

Agents write fast and grade their own homework. Ask an LLM for a path from *Lernaean Hydra* to *Software bug* and it will confidently name links that are not on the page. `hopproof` puts [Kane CLI](https://github.com/LambdaTest/kane-cli) in the loop as the agent's eyes and hands:

```
agent (Claude, never sees the page)  ──plan "click X"──▶  Kane CLI (real Chrome)
        ▲                                                     │
        └──── FAIL + Kane's evidence ("X is not on this page") ┘   PASS ─▶ next page
```

When the target is reached, Kane **certifies** the route: it re-walks every hop as a single test, saves it as a `_test.md`, and replays it with `--no-adaptive-heal` (no LLM, no self-healing). Green twice = proven.

**Demo video:** https://youtu.be/akYs_5uwXWg

## Recorded runs

| Run | Result | Hallucinations Kane caught | Route certificate |
|---|---|---|---|
| [Lernaean Hydra -> Software bug](docs/kane-runs/lernaean-hydra-to-software-bug/report.md) | REACHED, 8 hops | 1 (`"software bugs"` on *Software engineering*; the same words pass one page later on *Software testing*) | **PROVEN**: authored green, then `testmd run --no-adaptive-heal` green. Attempt 4; attempts 1-3 kept with Kane's own triage |
| [Kevin Bacon -> Philosophy (v1, recorded wrong)](docs/kane-runs/kevin-bacon-to-philosophy-v1-recorded-wrong/report.md) | Recorded as REACHED by our buggy v1; Kane observed **NOT REACHED** | 3 | Refused by Kane ("reached Quietism") |
| [Kevin Bacon -> Philosophy (v2)](docs/kane-runs/kevin-bacon-to-philosophy/report.md) | REACHED, 6 hops; `audit`: 0 mismatches with what Kane observed | 4 (`"philosophy"` on *Kevin Bacon*, `"philosopher"` on *Philadelphia* and *Liberty*, `"free will"` on *Liberty*) | **NOT PROVEN**, 2 attempts. Kane passed the *Liberty* -> *Political philosophy* hop during the race, then on both re-walks reported that link absent and triaged it as its own `state_transition_bug`. Kept as-is; we do not count it as proven |

Replay any of them without an account: `node bin/hopproof.mjs replay docs/kane-runs/lernaean-hydra-to-software-bug`


## For judges

| Bar / dimension | Where to see it |
|---|---|
| 1. Works end to end | `hopproof race "Lernaean Hydra" "Software bug" --certify` (one command, below). Recorded runs: [`docs/kane-runs/`](docs/kane-runs/) |
| 2. Kane caught or proved something | Every refuted hop is a link the agent invented. Kane's own failure triage titles them like *"Expected 'software bugs' link absent from source article"* (category `test_data_issue`). When Kane blames itself instead (category `agent_misstep`, e.g. it clicked a look-alike link), the hop is retried and never counted against the agent. See *Hallucinations Kane caught* in each `docs/kane-runs/*/report.md`, with Test Manager links |
| 3. Agent and Kane talked | Agent plan → Kane run → Kane's `one_liner`/`reason` goes into the agent's next prompt ([`src/planner.mjs`](src/planner.mjs) `buildPrompt`). Every exchange is in `events.ndjson` |
| Ships | CLI with live mode, `replay` mode (no account, no credits), markdown + HTML report |
| Verified | Per-hop Kane verdicts, then a whole-route certificate: authored green + deterministic replay green |
| Closed loop | Two loops. Runtime: Kane verdict re-prompts the planner on every failure. Build time: a Claude Code **Stop hook** ([`scripts/hooks/kane-stop-gate.mjs`](scripts/hooks/kane-stop-gate.mjs)) renders our report page and lets Kane check it in Chrome; on FAIL it exits 2 with Kane's words so Claude keeps working (max 3 real failures, then escalates). The gate is opt-in so a fresh clone never spends your credits: `mkdir -p .kane-loop && touch .kane-loop/enabled` |
| Craft | Zero npm dependencies; `replay`, `report` and `audit` re-derive every landing from Kane's own recorded state instead of trusting what a run claimed; one wrapper (`scripts/kane`) that runs Kane natively or in a container on old-glibc hosts; 18 unit tests |

## Run it

Requirements: Node 18+, [Claude Code](https://code.claude.com) (the planner, `claude -p`), and a TestMu AI account for Kane CLI.

```bash
git clone https://github.com/kaydash/kaneclihack_public.git && cd kaneclihack_public
npm install -g @testmuai/kane-cli && kane-cli login        # or: kane-cli login --username <u> --access-key <k>
node bin/hopproof.mjs race "Lernaean Hydra" "Software bug" --certify
```

No account? Watch a recorded race exactly as it happened (no Kane, no Claude, no credits):

```bash
node bin/hopproof.mjs replay docs/kane-runs/<run>
```

Other commands: `hopproof continue <runDir>` (resume a race that hit the hop cap), `hopproof certify <runDir>`, `hopproof audit <runDir>`, `hopproof report <runDir>`. Unit tests: `npm test`.

### Old Linux hosts (glibc < 2.30, e.g. RHEL/Rocky 8)

Kane CLI's runner needs glibc 2.30+. `scripts/kane` detects this and runs Kane inside a small container ([`docker/kane-runner/`](docker/kane-runner/), podman or docker) with your `~/.testmuai` login mounted. We hit three problems getting there and fixed each: glibc, Chromium crashing on a read-only `HOME`, and the runner cache needing a writable `~/.cache`.

## How the agent and Kane talk

1. **Plan.** `claude -p` gets the current article, the target, the path so far, and every link Kane already refuted on this page. It answers with JSON: the link text to click, the article it expects, and the route it imagines.
2. **Walk.** `kane-cli run "Go to <url>. In the main article text, click the link \"<anchor>\" … store the current page URL as 'landed_url'." --agent --headless`. We read the exit code first, then `run_end`.
3. **Verdict.** Exit 0 + `passed`: move to the page Kane observed (any Wikipedia URL Kane stored; never the agent's guess). Exit 1 + `run_end.status=failed`: the hop is refuted and Kane's `one_liner`/`reason` go back to the agent, unless Kane's triage says the miss was its own (`agent_misstep`), which is retried once. Exit 2/3, or exit 1 without `run_end`: infrastructure, never blamed on the agent.
4. **Certify.** `kane-cli run "<whole route>" --name route-…` names every link by the article it must open and checks the heading after every click, then writes `.testmuai/tests/route-…_test.md`; `kane-cli testmd run … --no-adaptive-heal` replays it deterministically.

## Status (what works, what doesn't)

Works (all exercised on real Kane runs, logs in `docs/kane-runs/`):
- `race`, `continue`, `certify`, `replay`, `audit`, `report` commands; 18 unit tests (`npm test`)
- Runtime closed loop: Kane FAIL -> evidence into the next plan -> re-plan, with no human in between
- Build-time closed loop: the Stop-hook gate, plus a planted-bug self-test (`node scripts/gate-selftest.mjs`) showing the gate goes red on a real regression and green on the real code
- Kane CLI on RHEL/Rocky 8 via `scripts/kane` (container fallback)

Honest limits:
- **Slow.** Kane takes about 1.5 to 4 minutes per hop (it plans several browser steps per click), so a race takes 15 to 30 minutes. That is why `replay` exists.
- **"Refuted" means "not clickable in the main article text".** Wikipedia sometimes links a term only in an infobox or navbox; Kane is told to use the main text, so such a hop is refuted on purpose.
- **We had the exact bug this project is about.** Our first version recorded the agent's expected page when Kane stored its landing under a different key. Kane's own state and screenshots contradicted the recorded path (it had landed on *Greek scholars in the Renaissance*, not *Philosophy*). Fixed in `src/race.mjs` (`observedLanding`), covered by regression tests, and `hopproof audit <run>` re-checks any run. Even before the fix, `certify` refused that run: Kane's independent re-walk failed with *"followed a different chain of similarly named links and reached Quietism"*. The run is kept in `docs/kane-runs/` as evidence.
- Sealed `.evidence` packs are not committed because they embed the Kane account e-mail. We publish the run logs, the real-browser screenshots from each pack, and Test Manager links instead.
- Web only: Kane's local emulators need macOS on Apple Silicon.


## Built with

Claude Code (builder and runtime planner) and Kane CLI 0.10.9. Built during the KaneCLI Online Hackathon, 26 Nov 2026. `#KaneCLIHackathon`
