#!/usr/bin/env node
// Claude Code Stop hook: the builder agent may not say "done" while the report UI is unproven.
// If src/report.mjs changed since the last green Kane run, render the fixture race, serve it,
// and have Kane CLI check it in a real browser. Kane FAIL -> exit 2 with Kane's words on
// stderr, so Claude keeps working. Kane PASS -> remember the hash, allow the stop.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync, openSync, closeSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const STATE = process.env.KANE_GATE_STATE || path.join(ROOT, '.kane-loop');
const REPORT = process.env.KANE_GATE_REPORT || path.join(ROOT, 'src/report.mjs');
const MAX_ATTEMPTS = Number(process.env.KANE_GATE_MAX_ATTEMPTS || 3);
const hashOf = (f) => createHash('sha256').update(readFileSync(f)).digest('hex').slice(0, 16);
const read = (f, d) => (existsSync(path.join(STATE, f)) ? readFileSync(path.join(STATE, f), 'utf8').trim() : d);
const write = (f, v) => { mkdirSync(STATE, { recursive: true }); writeFileSync(path.join(STATE, f), `${v}\n`); };
const log = (e) => { mkdirSync(STATE, { recursive: true }); appendFileSync(path.join(STATE, 'gate.ndjson'), `${JSON.stringify({ at: new Date().toISOString(), ...e })}\n`); };

const drifts = (race) => race.hops.filter((h) => h.expect && String(h.expect).toLowerCase() !== String(h.landed).toLowerCase()).length;

/** One gate at a time: concurrent Stop events would otherwise launch two browsers on one port. */
function lock() {
  mkdirSync(STATE, { recursive: true });
  const f = path.join(STATE, 'gate.lock');
  try { closeSync(openSync(f, 'wx')); return () => rmSync(f, { force: true }); } catch {
    if (Date.now() - statSync(f).mtimeMs > 6 * 60 * 1000) { rmSync(f, { force: true }); return lock(); }
    return null;
  }
}

export function gateObjective(url, race) {
  return [
    `Go to ${url}.`,
    `Verify the page heading reads "${race.from} → ${race.to}".`,
    `Verify the status badge says "${race.reached ? 'REACHED' : 'NOT REACHED'}".`,
    `Verify the "Path walked by Kane" list has exactly ${race.hops.length} items and its last item ends with "${race.to}".`,
    `Verify the "Hallucinations Kane caught" list shows "${race.refuted[0]?.anchor ?? 'None'}".`,
    `Verify the summary line shows "${drifts(race)} ${drifts(race) === 1 ? 'drift' : 'drifts'}".`,
  ].join(' ');
}

async function serve(html) {
  const server = createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html); });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  return { server, url: `http://127.0.0.1:${server.address().port}/report.html` };
}

async function main() {
  // Opt-in, so cloning the repo never spends a judge's Kane credits: touch .kane-loop/enabled or set HOPPROOF_GATE=1.
  if (process.env.HOPPROOF_GATE !== '1' && !existsSync(path.join(STATE, 'enabled'))) return 0;
  const h = hashOf(REPORT);
  if (read('last-green', '') === h) return 0;
  const unlock = lock();
  if (!unlock) { process.stdout.write(JSON.stringify({ systemMessage: 'kane gate: another gate run is in progress' })); return 0; }
  try { return await gate(h); } finally { unlock(); }
}

async function gate(h) {
  const attempts = Number(read(`attempts-${h}`, 0));
  if (attempts >= MAX_ATTEMPTS) {
    process.stdout.write(JSON.stringify({ systemMessage: `kane gate: ${attempts} failed attempts on this report version, escalating to a human` }));
    return 0;
  }
  const { toHtml } = await import(`${pathToFileURL(REPORT).href}?v=${h}`);
  const { runKane } = await import(pathToFileURL(path.join(ROOT, 'src/kane.mjs')).href);
  const race = JSON.parse(readFileSync(path.join(ROOT, 'tests/fixtures/race.json'), 'utf8'));
  const { server, url } = await serve(toHtml(race, null));
  const k = await runKane(gateObjective(url, race), { timeoutS: 180, maxSteps: 10, env: { KANE_NET: 'host' } });
  server.close();
  log({ hash: h, attempt: attempts + 1, verdict: k.verdict, oneLiner: k.oneLiner, reason: k.reason, testUrl: k.testUrl, credits: k.credits });
  if (k.verdict === 'passed') { write('last-green', h); return 0; }
  if (k.verdict !== 'refuted') {
    // Infrastructure, timeout or Kane's own misstep: not a code defect, so it does not count as an attempt.
    process.stdout.write(JSON.stringify({ systemMessage: `kane gate: infrastructure problem (${k.reason || k.stderrTail}). Not a code defect; do not change code for this.` }));
    return 0;
  }
  write(`attempts-${h}`, attempts + 1);
  process.stderr.write([
    `Kane CLI checked the rendered report in a real browser and it FAILED (attempt ${attempts + 1}/${MAX_ATTEMPTS}).`,
    `Kane: ${k.oneLiner || ''}`,
    `Reason: ${k.reason || ''}`,
    k.summary ? `Details: ${k.summary}` : '',
    k.evidence ? `Evidence pack: ${k.evidence}` : '',
    'Fix src/report.mjs so the page shows what the fixture race says. Do not edit the fixture or this hook to make it pass.',
  ].filter(Boolean).join('\n'));
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => { process.exitCode = code; }, (e) => { process.stdout.write(JSON.stringify({ systemMessage: `kane gate error: ${e.message}` })); process.exitCode = 0; });
}
