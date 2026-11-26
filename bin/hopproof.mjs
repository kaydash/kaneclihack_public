#!/usr/bin/env node
// hopproof: Wikipedia speedruns where an AI agent plans and Kane CLI proves every hop.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { race, observedLanding, sameTitle } from '../src/race.mjs';
import { certify } from '../src/certify.mjs';
import { toMarkdown, toHtml } from '../src/report.mjs';
import { ui, replayEvents } from '../src/ui.mjs';

const USAGE = `usage:
  hopproof race "<from article>" "<to article>" [--max-hops 10] [--certify] [--out runs]
  hopproof continue <runDir> [--max-hops 10] [--certify]   resume a stopped race for up to N more hops
  hopproof certify <runDir>        re-walk the route as one Kane test, then replay it with no LLM
  hopproof audit <runDir>          re-derive the path from Kane's own recorded state and flag disagreements
  hopproof replay <runDir>         replay a recorded race in the terminal (no accounts, no credits)
  hopproof report <runDir>         regenerate report.md and report.html`;

function flag(args, name, dflt) {
  const i = args.indexOf(name);
  if (i < 0) return dflt;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
}

function writeReports(runDir, r, cert) {
  writeFileSync(path.join(runDir, 'report.md'), toMarkdown(r, cert));
  writeFileSync(path.join(runDir, 'report.html'), toHtml(r, cert));
}

async function cmdRace(args) {
  const certifyToo = args.includes('--certify');
  const rest = args.filter((a) => a !== '--certify');
  const maxHops = Number(flag(rest, '--max-hops', 10));
  const out = flag(rest, '--out', 'runs');
  const [from, to] = rest;
  if (!from || !to) throw new Error(USAGE);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const runDir = path.join(out, `${stamp}-${from}-${to}`.replace(/[^A-Za-z0-9_-]+/g, '_'));
  ui.start(from, to, runDir);
  const r = await race({ from, to, runDir, maxHops, deps: { ui } });
  ui.end(r);
  const cert = certifyToo && r.reached ? await runCertify(runDir, r) : null;
  writeReports(runDir, r, cert);
  return r.reached && (!certifyToo || cert?.proven) ? 0 : 1;
}

function cmdAudit(runDir) {
  if (!runDir) throw new Error(USAGE);
  const r = load(runDir);
  let bad = 0;
  r.hops.forEach((h, i) => {
    const seen = observedLanding(h.kane.finalState, h.on);
    const ok = seen && sameTitle(seen.title, h.landed);
    if (!ok) bad += 1;
    console.log(`${ok ? 'ok      ' : 'MISMATCH'} hop ${i + 1}: clicked "${h.anchor}" recorded ${h.landed} | Kane observed ${seen ? seen.title : 'nothing'}`);
  });
  const end = r.hops.length ? observedLanding(r.hops.at(-1).kane.finalState, r.hops.at(-1).on) : null;
  const reached = Boolean(end && sameTitle(end.title, r.to));
  console.log(`recorded reached=${r.reached}  Kane-observed reached=${reached}  mismatched hops=${bad}`);
  return bad || reached !== r.reached ? 1 : 0;
}

async function cmdContinue(args) {
  const certifyToo = args.includes('--certify');
  const rest = args.filter((a) => a !== '--certify');
  const more = Number(flag(rest, '--max-hops', 10));
  const runDir = rest[0];
  if (!runDir) throw new Error(USAGE);
  const saved = load(runDir);
  const maxHops = saved.hops.length + more; // --max-hops here means "this many more hops"
  ui.start(saved.from, saved.to, runDir);
  const r = await race({ from: saved.from, to: saved.to, runDir, maxHops, maxRefuted: saved.refuted.length + 8, resume: saved, deps: { ui } });
  ui.end(r);
  const cert = certifyToo && r.reached ? await runCertify(runDir, r) : null;
  writeReports(runDir, r, cert);
  return r.reached && (!certifyToo || cert?.proven) ? 0 : 1;
}

async function runCertify(runDir, r) {
  ui.certifyStart(r);
  const cert = await certify(r);
  writeFileSync(path.join(runDir, 'certificate.json'), `${JSON.stringify(cert, null, 2)}\n`);
  ui.certifyEnd(cert);
  return cert;
}

const load = (runDir) => JSON.parse(readFileSync(path.join(runDir, 'race.json'), 'utf8'));
const loadCert = (runDir) => (existsSync(path.join(runDir, 'certificate.json')) ? JSON.parse(readFileSync(path.join(runDir, 'certificate.json'), 'utf8')) : null);

async function main(argv) {
  const [cmd, ...args] = argv;
  if (cmd === 'race') return cmdRace(args);
  if (cmd === 'continue') return cmdContinue(args);
  if (cmd === 'audit') return cmdAudit(args[0]);
  if (!args[0] || !['certify', 'replay', 'report'].includes(cmd)) { console.log(USAGE); return cmd ? 2 : 0; }
  const runDir = args[0];
  if (cmd === 'certify') { const r = load(runDir); const c = await runCertify(runDir, r); writeReports(runDir, r, c); return c.proven ? 0 : 1; }
  if (cmd === 'replay') return replayEvents(path.join(runDir, 'events.ndjson'), Number(flag(args, '--speed', 1)));
  writeReports(runDir, load(runDir), loadCert(runDir));
  return 0;
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { console.error(e.message); process.exitCode = 2; });
