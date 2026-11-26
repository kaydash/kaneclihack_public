# hopproof

**An AI agent plays the Wikipedia speedrun from memory. Kane CLI walks every hop in a real browser, and every link the agent invents gets caught, proven absent, and fed back until the route is real.**

Agents write fast and grade their own homework. Ask an LLM for a path from *Lernaean Hydra* to *Software bug* and it will confidently name links that are not on the page. `hopproof` puts [Kane CLI](https://github.com/LambdaTest/kane-cli) in the loop as the agent's eyes and hands:

```
agent (Claude, never sees the page)  ──plan "click X"──▶  Kane CLI (real Chrome)
        ▲                                                     │
        └──── FAIL + Kane's evidence ("X is not on this page") ┘   PASS ─▶ next page
```

When the target is reached, Kane **certifies** the route: it re-walks every hop as a single test, saves it as a `_test.md`, and replays it with `--no-adaptive-heal` (no LLM, no self-healing). Green twice = proven.

<!-- demo-links -->

## For judges

| Bar / dimension | Where to see it |
|---|---|
| 1. Works end to end | `hopproof race "Lernaean Hydra" "Software bug" --certify` (one command, below). Recorded runs: [`docs/kane-runs/`](docs/kane-runs/) |
| 2. Kane caught or proved something | Every refuted hop is a hallucinated link Kane proved absent (`result_code` 750). See the *Hallucinations Kane caught* table in each `docs/kane-runs/*/report.md`, with Test Manager links |
| 3. Agent and Kane talked | Agent plan → Kane run → Kane's `one_liner`/`reason` goes into the agent's next prompt ([`src/planner.mjs`](src/planner.mjs) `buildPrompt`). Every exchange is in `events.ndjson` |
| Ships | CLI with live mode, `replay` mode (no account, no credits), markdown + HTML report |
| Verified | Per-hop Kane verdicts, then a whole-route certificate: authored green + deterministic replay green |
| Closed loop | Two loops. Runtime: Kane verdict re-prompts the planner on every failure. Build time: a Claude Code **Stop hook** ([`scripts/hooks/kane-stop-gate.mjs`](scripts/hooks/kane-stop-gate.mjs)) renders our report page and lets Kane check it in Chrome; on FAIL it exits 2 with Kane's words so Claude keeps working (max 3 attempts, then escalates) |
| Craft | Zero npm dependencies, one wrapper (`scripts/kane`) that runs Kane natively or in a container on old-glibc hosts, 11 unit tests |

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

Other commands: `hopproof certify <runDir>`, `hopproof report <runDir>`. Unit tests: `npm test`.

### Old Linux hosts (glibc < 2.30, e.g. RHEL/Rocky 8)

Kane CLI's runner needs glibc 2.30+. `scripts/kane` detects this and runs Kane inside a small container ([`docker/kane-runner/`](docker/kane-runner/), podman or docker) with your `~/.testmuai` login mounted. We hit three problems getting there and fixed each: glibc, Chromium crashing on a read-only `HOME`, and the runner cache needing a writable `~/.cache`.

## How the agent and Kane talk

1. **Plan.** `claude -p` gets the current article, the target, the path so far, and every link Kane already refuted on this page. It answers with JSON: the link text to click, the article it expects, and the route it imagines.
2. **Walk.** `kane-cli run "Go to <url>. In the main article text, click the link \"<anchor>\" … store the current page URL as 'landed_url'." --agent --headless`. We read the exit code first, then `run_end`.
3. **Verdict.** Exit 0 + `passed`: move to `landed_url`. Exit 1: the hop is refuted; Kane's `one_liner` and `reason` go back to the agent, which must pick something else. Exit 2/3: infrastructure, never blamed on the agent.
4. **Certify.** `kane-cli run "<whole route>" --name route-…` writes `.testmuai/tests/route-…_test.md`; `kane-cli testmd run … --no-adaptive-heal` replays it deterministically.

## Status (what works, what doesn't)

<!-- status -->

## Built with

Claude Code (builder and runtime planner) and Kane CLI 0.10.9. Built during the KaneCLI Online Hackathon, 26 Nov 2026. `#KaneCLIHackathon`
