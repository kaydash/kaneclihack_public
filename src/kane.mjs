// Thin adapter around `kane-cli run --agent`: spawn, parse NDJSON, classify the verdict.
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const KANE_BIN = process.env.KANE_BIN || path.join(ROOT, 'scripts', 'kane');

/** Parse kane-cli NDJSON stdout. Unknown lines and non-JSON noise are ignored. */
export function parseNdjson(text) {
  const events = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    try { events.push(JSON.parse(t)); } catch { /* partial line */ }
  }
  return { events, runEnd: events.findLast((e) => e.type === 'run_end') ?? null };
}

/** Container paths (/home/kane/...) are mapped back to the host home directory. */
export function hostPath(p) {
  if (!p) return p;
  return p.startsWith('/home/kane/') ? path.join(homedir(), p.slice('/home/kane/'.length)) : p;
}

/** Pull the evidence pack path out of kane-cli stderr. */
export function evidencePath(stderr) {
  const m = /evidence: view locally with `kane-cli evidence serve ([^`]+)`/.exec(stderr || '');
  return m ? hostPath(m[1].trim()) : null;
}

/**
 * Map exit code + run_end to a verdict the agent can act on.
 * Kane exit 2 means infrastructure (no credits spent): never blame the plan for it.
 */
export function classify(code, runEnd) {
  if (code === 0 && runEnd?.status === 'passed') return 'passed';
  if (code === 3) return 'timeout';
  if (code !== 1 || runEnd?.status !== 'failed') return 'infra';
  // Kane triages its own failures. "agent_misstep" = Kane itself clicked the wrong thing: not evidence
  // against the plan. "test_data_issue" (the expected link is absent) IS the evidence we want.
  const cat = String(runEnd.verdict?.category || '');
  if (cat === 'agent_misstep' || cat.endsWith('/agent_misstep')) return 'inconclusive';
  return 'refuted';
}

/** Run one Kane objective. Resolves with a normalized result; never rejects on Kane failure. */
export function runKane(objective, { timeoutS = 240, maxSteps = 14, env = {}, onEvent, extraArgs = [] } = {}) {
  const args = ['run', objective, '--agent', '--headless', '--timeout', String(timeoutS), '--max-steps', String(maxSteps), ...extraArgs];
  return new Promise((resolve) => {
    const child = spawn(KANE_BIN, args, { env: { ...process.env, KANE_CLI_USER_AGENT: 'claude-code', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let buf = '';
    child.stdout.on('data', (d) => {
      out += d;
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const l of lines) { try { onEvent?.(JSON.parse(l)); } catch { /* noise */ } }
    });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => resolve(normalize(objective, null, out, `${err}\nspawn failed: ${e.message}`)));
    child.on('close', (code) => resolve(normalize(objective, code, out, err)));
  });
}

export function normalize(objective, code, stdout, stderr) {
  const { runEnd } = parseNdjson(stdout);
  return {
    objective,
    exitCode: code,
    verdict: classify(code, runEnd),
    status: runEnd?.status ?? null,
    oneLiner: runEnd?.one_liner ?? null,
    summary: runEnd?.summary ?? null,
    reason: runEnd?.reason ?? null,
    resultCode: runEnd?.result_code ?? null,
    finalState: runEnd?.final_state ?? {},
    durationS: runEnd?.duration ?? null,
    credits: runEnd?.credits_consumed ?? 0,
    testUrl: runEnd?.test_url ?? null,
    sessionDir: hostPath(runEnd?.session_dir ?? null),
    evidence: evidencePath(stderr),
    stderrTail: (stderr || '').split('\n').filter(Boolean).slice(-4).join('\n'),
    kaneVerdict: runEnd?.verdict ?? null,
    runEnd,
  };
}
