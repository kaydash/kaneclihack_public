// Terminal rendering shared by live races and `hopproof replay`.
import { readFileSync } from 'node:fs';

const tty = process.stdout.isTTY || process.env.FORCE_COLOR;
const c = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));
export const color = { dim: c(2), bold: c(1), red: c(31), green: c(32), yellow: c(33), cyan: c(36), mag: c(35) };
const say = (s = '') => process.stdout.write(`${s}\n`);
const kaneTag = color.mag('[kane]');
const agentTag = color.cyan('[agent]');

export const ui = {
  start(from, to, runDir) {
    say(color.bold(`hopproof: ${from}  ->  ${to}`));
    if (runDir) say(color.dim(`run dir ${runDir}`));
    say(color.dim('The agent has never seen these pages. Kane CLI walks every hop in a real browser.'));
    say();
  },
  plan(p, st) {
    say(`${agentTag} on ${color.bold(st.current)}: click ${color.yellow(`"${p.anchor}"`)}  ${color.dim(`(${p.why})`)}`);
    if (p.route?.length) say(color.dim(`        expects: ${[st.current, ...p.route].join(' > ')}`));
    say(`${kaneTag} walking it in Chrome...`);
  },
  kaneEvent() {},
  result(e) {
    const k = e.kane || {};
    const meta = color.dim(`${k.durationS ?? '?'}s, ${Math.round((k.credits || 0) * 10) / 10} cr${k.testUrl ? ', run linked' : ''}`);
    if (e.type === 'hop_passed') say(`${kaneTag} ${color.green('PASS')}  landed on ${color.bold(e.landed)}  ${meta}`);
    else if (e.type === 'hop_refuted') {
      say(`${kaneTag} ${color.red('FAIL')}  ${k.oneLiner || k.reason || 'hop failed'}  ${meta}`);
      say(`${agentTag} ${color.dim('Kane says that link is not there. Re-planning with that evidence...')}`);
    } else if (e.type === 'hop_unobserved') say(`${kaneTag} ${color.yellow('UNOBSERVED')} Kane passed but did not report where it landed; not trusting the agent's guess  ${meta}`);
    else say(`${kaneTag} ${color.yellow('INFRA')} ${k.reason || 'kane could not start'} ${color.dim('(not the agent\'s fault, no code change)')}`);
    say();
  },
  end(r) {
    const verdict = r.reached ? color.green(`REACHED ${r.to}`) : color.red(`STOPPED before ${r.to}`);
    say(color.bold(`${verdict} in ${r.hops.length} hops`));
    say(`path: ${r.path.join(' > ')}`);
    say(`hallucinations Kane caught: ${color.red(r.refuted.length)}   Kane credits: ${r.credits}   planner: $${r.plannerUsd}`);
  },
  certifyStart(r) { say(); say(`${kaneTag} certifying: re-walking all ${r.hops.length} hops as one test, then replaying it with no LLM and no self-heal...`); },
  certifyEnd(cert) {
    const a = cert.author?.verdict === 'passed' ? color.green('PASS') : color.red('FAIL');
    const rp = cert.replay ? (cert.replay.exitCode === 0 ? color.green('PASS') : color.red('FAIL')) : color.dim('skipped');
    say(`${kaneTag} author run ${a}   deterministic replay ${rp}   => ${cert.proven ? color.green('ROUTE PROVEN') : color.red('NOT PROVEN')}`);
    if (cert.testFile) say(color.dim(`test saved: ${cert.testFile}`));
  },
};

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Re-render a recorded events.ndjson. speed 0 = instant. */
export async function replayEvents(file, speed = 1) {
  const events = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const st = { current: null };
  for (const e of events) {
    if (e.type === 'race_start') { ui.start(e.from, e.to); st.current = e.from; }
    if (e.type === 'race_resume') say(color.dim(`-- resumed at ${e.page} --`));
    if (e.type === 'plan') { ui.plan(e, st); if (speed) await sleep(900 / speed); }
    if (e.type.startsWith('hop_')) { ui.result(e); if (e.type === 'hop_passed') st.current = e.landed; if (speed) await sleep(700 / speed); }
    if (e.type === 'race_end' && e === events.findLast((x) => x.type === 'race_end')) ui.end({ ...e, to: events[0].to });
  }
  return 0;
}
