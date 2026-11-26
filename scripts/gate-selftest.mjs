#!/usr/bin/env node
// Challenge the gate before trusting it: plant a representative bug in a copy of the report
// renderer and require the Kane Stop-hook gate to go red, then require the real renderer to go green.
// Results are appended to docs/kane-runs/gate-selftest.ndjson.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync, appendFileSync, mkdirSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GATE = path.join(ROOT, 'scripts/hooks/kane-stop-gate.mjs');
const OUT = path.join(ROOT, 'docs/kane-runs/gate-selftest.ndjson');

export const PLANTED = {
  name: 'off-by-one: the last hop is dropped from the rendered path',
  apply: (src) => src.replace('race.hops.map((h, i) => `<li class="hop">', 'race.hops.slice(0, -1).map((h, i) => `<li class="hop">'),
};

function runGate(reportFile) {
  const state = mkdtempSync(path.join(tmpdir(), 'gate-state-'));
  const r = spawnSync('node', [GATE], { input: '{}', encoding: 'utf8', env: { ...process.env, HOPPROOF_GATE: '1', KANE_GATE_REPORT: reportFile, KANE_GATE_STATE: state } });
  let entry = {};
  try { entry = JSON.parse(readFileSync(path.join(state, 'gate.ndjson'), 'utf8').trim().split('\n').at(-1)); } catch { /* no entry */ }
  return { exit: r.status, stderr: r.stderr.trim(), entry };
}

function main() {
  const real = path.join(ROOT, 'src/report.mjs');
  const src = readFileSync(real, 'utf8');
  const mutated = PLANTED.apply(src);
  if (mutated === src) { console.error('planted bug did not apply; renderer changed?'); return 2; }
  const dir = mkdtempSync(path.join(tmpdir(), 'gate-mutant-'));
  cpSync(path.join(ROOT, 'src'), path.join(dir, 'src'), { recursive: true });
  writeFileSync(path.join(dir, 'src/report.mjs'), mutated);
  mkdirSync(path.dirname(OUT), { recursive: true });
  const record = (kind, g) => {
    const e = { at: new Date().toISOString(), kind, planted: kind === 'mutant' ? PLANTED.name : null, gateExit: g.exit, verdict: g.entry.verdict, kane: g.entry.oneLiner, reason: g.entry.reason, testUrl: g.entry.testUrl, credits: g.entry.credits };
    appendFileSync(OUT, `${JSON.stringify(e)}\n`);
    console.log(`${kind.padEnd(7)} gate exit ${g.exit}  kane ${g.entry.verdict}: ${g.entry.oneLiner || g.stderr.split('\n')[0]}`);
    return e;
  };
  const m = record('mutant', runGate(path.join(dir, 'src/report.mjs')));
  const r = record('real', runGate(real));
  const ok = m.gateExit === 2 && r.gateExit === 0;
  console.log(ok ? 'SELFTEST PASS: Kane caught the planted bug and passed the real renderer' : 'SELFTEST FAIL');
  return ok ? 0 : 1;
}

process.exitCode = main();
