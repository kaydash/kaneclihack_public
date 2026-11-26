#!/usr/bin/env node
// Turn a hopproof run dir into a timed scene list (story.json) for video/player.html.
// Usage: node video/build-story.mjs <runDir> [--gate .kane-loop/gate.ndjson] [--out video/out/story.json]
//          [--selftest docs/kane-runs/gate-selftest.ndjson] [--honesty <oldRunDir>] [--no-cert]
//          [--replay-dir <dir shown in the replay command on the numbers card>]
//          [--tts video/out/tts/manifest.json]  (narration clips from video/tts.mjs: scenes stretch to fit the voice)
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, copyFileSync, writeFileSync, statSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { groupCues, narrationFor } from './narration.mjs';

const TARGET_TOTAL = 190; // seconds; outro ends ~3:10, numbers card ends before 3:00
const FIXED = { title: 8, problem: 14, raceEnd: 8, certify: 24, gate: 20, honesty: 12, numbers: 20, outro: 15 };
const HOP = { passMin: 6, passMax: 18, failMin: 13, failMax: 20, infra: 6, unobserved: 8, echo: 10 };

const flag = (args, name, dflt) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : dflt; };
const readJson = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null);
const readNdjson = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : []);
const r1 = (n) => Math.round((n || 0) * 10) / 10;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- evidence ----------

const stepNum = (d) => Number(/^(\d+)/.exec(d)?.[1] ?? 0);

/** Extract a .evidence zip (or use a dir) and return { root, cleanup }. */
function openEvidence(p) {
  if (!p) return null;
  const abs = p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : path.resolve(p);
  if (!existsSync(abs)) return null;
  if (statSync(abs).isDirectory()) return { root: abs, cleanup() {} };
  const root = mkdtempSync(path.join(os.tmpdir(), 'hopproof-ev-'));
  try {
    execFileSync('unzip', ['-o', '-q', abs, 'failure.yaml', 'tests/*/steps/*', '-d', root], { stdio: 'ignore' });
  } catch { /* unzip exits 11 when a pattern matches nothing; files that exist are still extracted */ }
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

/** All step screenshots, ordered by step number. */
function stepShots(root) {
  const out = [];
  const tests = path.join(root, 'tests');
  if (!existsSync(tests)) return out;
  for (const t of readdirSync(tests)) {
    const steps = path.join(tests, t, 'steps');
    if (!existsSync(steps)) continue;
    for (const s of readdirSync(steps).sort((a, b) => stepNum(a) - stepNum(b))) {
      const f = path.join(steps, s, 'screenshot.jpg');
      if (existsSync(f)) out.push(f);
    }
  }
  return out;
}

/** Screenshot of the failing step named by failure.yaml, if any. */
function failingShot(root) {
  const fy = path.join(root, 'failure.yaml');
  if (!existsSync(fy)) return null;
  const m = /^\s*path:\s*(\S+failure\.yaml)\s*$/m.exec(readFileSync(fy, 'utf8'));
  if (!m) return null;
  const f = path.join(root, path.dirname(m[1]), 'screenshot.jpg');
  return existsSync(f) ? f : null;
}

/** Copy the right screenshot from an evidence pack into assetsDir. mode: 'last' | 'failure'. */
export function extractShot(evidence, mode, assetsDir, name) {
  const ev = openEvidence(evidence);
  if (!ev) return null;
  try {
    const shots = stepShots(ev.root);
    const pick = mode === 'first' ? shots[0] : (mode === 'failure' && failingShot(ev.root)) || shots.at(-1);
    if (!pick) return null;
    mkdirSync(assetsDir, { recursive: true });
    copyFileSync(pick, path.join(assetsDir, name));
    return name;
  } finally { ev.cleanup(); }
}

// ---------- run model ----------

const normT = (t) => String(t || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
const titleFromUrl = (u) => { const m = /\/wiki\/([^?#]+)/.exec(u || ''); return m ? decodeURIComponent(m[1]).replace(/_/g, ' ') : null; };

/** The page Kane actually ended on (finalState), falling back to what the race recorded. */
export function actualLanding(e) {
  const fs = e.kane?.finalState || {};
  return fs.landed || fs.page_heading || titleFromUrl(fs.landed_url || fs.url) || e.landed;
}

/** Pair plan events with their result events into hops; derive the end summary. */
export function readRun(runDir) {
  const events = readNdjson(path.join(runDir, 'events.ndjson'));
  const race = readJson(path.join(runDir, 'race.json'));
  const start = events.find((e) => e.type === 'race_start') || { from: race?.from, to: race?.to };
  const steps = [];
  let plan = null;
  let resume = null;
  let retry = null;
  for (const e of events) {
    if (e.type === 'race_resume') resume = e.page || '';
    if (e.type === 'plan') { plan = e; retry = null; }
    else if (e.type === 'hop_inconclusive') retry = e; // Kane retries the same plan; the next hop_* event is the result
    else if (e.type?.startsWith('hop_')) {
      const res = e.type === 'hop_passed' ? { ...e, claimed: e.landed, landed: actualLanding(e) } : e;
      res.mismatch = e.type === 'hop_passed' && normT(res.landed) !== normT(e.landed);
      steps.push({ plan: plan || { on: e.on, anchor: e.anchor }, res, resume, retry });
      plan = null;
      resume = null;
      retry = null;
    }
  }
  // Same link text that Kane refuted on one page, passing on another: worth a longer beat.
  for (const [i, st] of steps.entries()) {
    if (st.res.type !== 'hop_passed') continue;
    const prior = steps.slice(0, i).find((p) => p.res.type === 'hop_refuted' && normT(p.plan.anchor) === normT(st.plan.anchor) && normT(p.plan.on) !== normT(st.plan.on));
    if (prior) st.echo = { failedOn: prior.plan.on };
  }
  const endEv = events.findLast((e) => e.type === 'race_end'); // a continued race logs several; the last is final
  const passed = steps.filter((s) => s.res.type === 'hop_passed');
  const mismatches = passed.filter((s) => s.res.mismatch).length;
  const path_ = mismatches ? [start.from, ...passed.map((s) => s.res.landed)] : endEv?.path || race?.path || [start.from, ...passed.map((s) => s.res.landed)];
  const end = {
    mismatches,
    reached: mismatches ? normT(path_.at(-1)) === normT(start.to) : endEv?.reached ?? race?.reached ?? false,
    finished: Boolean(endEv || race),
    path: path_,
    hops: passed.length,
    refuted: steps.filter((s) => s.res.type === 'hop_refuted').length,
    credits: endEv?.credits ?? race?.credits ?? r1(steps.reduce((a, s) => a + (s.res.kane?.credits || 0), 0)),
    plannerUsd: endEv?.plannerUsd ?? race?.plannerUsd ?? 0,
  };
  return { from: start.from, to: start.to, steps, end, cert: readJson(path.join(runDir, 'certificate.json')) };
}

// ---------- timing ----------

/** Seconds per hop step: refuted hops stay long, passing hops share what's left. */
export function hopDurations(steps, budget) {
  const kinds = steps.map((s) => (s.echo ? 'echo' : s.res.type));
  const nEcho = kinds.filter((k) => k === 'echo').length;
  budget -= nEcho * HOP.echo;
  const nPass = kinds.filter((k) => k === 'hop_passed').length;
  const nFail = kinds.filter((k) => k === 'hop_refuted').length;
  const nUnobs = kinds.filter((k) => k === 'hop_unobserved').length;
  const nInfra = kinds.length - nPass - nFail - nUnobs - nEcho;
  budget -= nUnobs * HOP.unobserved;
  let fail = HOP.failMax;
  let rest = budget - nInfra * HOP.infra - nFail * fail;
  let pass = nPass ? rest / nPass : 0;
  if (nPass && pass < HOP.passMin) { // squeeze refuted hops too, but never below failMin
    pass = HOP.passMin;
    fail = nFail ? clamp((budget - nInfra * HOP.infra - nPass * pass) / nFail, HOP.failMin, HOP.failMax) : fail;
  } else if (!nPass && nFail) fail = clamp((budget - nInfra * HOP.infra) / nFail, HOP.failMin, HOP.failMax);
  pass = clamp(pass, HOP.passMin, HOP.passMax);
  if (nPass && pass === HOP.passMax) { // short race: give leftover back to refuted hops
    rest = budget - nInfra * HOP.infra - nPass * pass;
    if (nFail) fail = clamp(rest / nFail, HOP.failMin, 28);
  }
  return kinds.map((k) => r1(k === 'hop_passed' ? pass : k === 'hop_refuted' ? fail : k === 'hop_unobserved' ? HOP.unobserved : k === 'echo' ? HOP.echo : HOP.infra));
}

// ---------- terminal lines (mirror src/ui.mjs) ----------

const S = (cls, text) => [cls, text];
const meta = (k) => S('dim', `${k.durationS ?? '?'}s, ${r1(k.credits)} cr${k.testUrl ? ', run linked' : ''}`);

function planLines(p, current) {
  const lines = [[S('agent', '[agent]'), S('', ` on `), S('bold', current), S('', ': click '), S('yellow', `"${p.anchor}"`), S('', '  '), S('dim', `(${p.why || ''})`)]];
  if (p.route?.length) lines.push([S('dim', `        expects: ${[current, ...p.route].join(' > ')}`)]);
  lines.push([S('kane', '[kane]'), S('', ' walking it in Chrome...')]);
  return lines;
}

function resultLines(e) {
  const k = e.kane || {};
  if (e.type === 'hop_passed') return [[S('kane', '[kane]'), S('', ' '), S('green', 'PASS'), S('', '  landed on '), S('bold', e.landed), S('', '  '), meta(k)]];
  if (e.type === 'hop_refuted') {
    return [[S('kane', '[kane]'), S('', ' '), S('red', 'FAIL'), S('', `  ${k.oneLiner || k.reason || 'hop failed'}  `), meta(k)],
      [S('agent', '[agent]'), S('', ' '), S('dim', 'Kane says that link is not there. Re-planning with that evidence...')]];
  }
  if (e.type === 'hop_unobserved') return [[S('kane', '[kane]'), S('', ' '), S('yellow', 'UNOBSERVED'), S('', " Kane passed but did not report where it landed; not trusting the agent's guess  "), meta(k)]];
  return [[S('kane', '[kane]'), S('', ' '), S('yellow', 'INFRA'), S('', ` ${k.reason || 'kane could not start'} `), S('dim', "(not the agent's fault, no code change)")]];
}

// ---------- story assembly ----------

const LEAD = 0.3; // voice starts this long after its scene starts
const PAD = 0.6; // minimum silence after a scene's voice before the next scene
const ceil1 = (x) => Math.ceil(x * 10 - 1e-6) / 10;
// With narration the voice sets the pace; these are only minimum on-screen holds.
const VOICED = { title: 6, problem: 6, raceEnd: 6, certify: 0, gate: 0, honesty: 0, numbers: 13, outro: 8 };

class Timeline {
  constructor(voices = null) { this.t = 0; this.scenes = []; this.term = []; this.captions = []; this.flashes = []; this.voices = voices; this.voiceAt = {}; this.pendingAt = null; }
  /** Narration clip for the scene about to be added (null without --tts). */
  voice() { return this.voices?.[String(this.scenes.length)] || null; }
  /** Stretch a scene so its voice (starting at `at`) ends PAD seconds before the scene does. */
  fit(base, at = LEAD) { const v = this.voice(); if (!v) return base; this.pendingAt = at; return Math.max(base, ceil1(at + v.dur + PAD)); }
  scene(kind, dur, data = {}) {
    if (this.voice()) this.voiceAt[this.scenes.length] = this.pendingAt ?? LEAD;
    this.pendingAt = null;
    const s = { kind, t0: r1(this.t), dur: r1(dur), ...data };
    this.scenes.push(s);
    this.t = r1(this.t + dur);
    return s;
  }
  line(t, spans, typeS = 0) { this.term.push({ t: Math.round(t * 100) / 100, type: typeS, spans }); }
  caption(t0, t1, text, tone = '') { this.captions.push({ t0: r1(t0), t1: r1(t1), text, tone }); }
}

/** Seconds from voice start to sentence i: from the TTS cues, or by text share if they disagree. */
export function cueStart(v, i) {
  if (!v) return 0;
  if (v.cues?.length === v.sentences?.length && v.cues[i]) return v.cues[i].start;
  const lens = (v.sentences || []).map((x) => x.length + 1);
  const total = lens.reduce((a, b) => a + b, 0) || 1;
  return (lens.slice(0, i).reduce((a, b) => a + b, 0) / total) * v.dur;
}

function addHop(tl, step, idx, dur, ctx, assets) {
  const { plan, res } = step;
  if (plan.on) ctx.current = plan.on;
  const t0 = tl.t;
  const fail = res.type === 'hop_refuted';
  const unobs = res.type === 'hop_unobserved';
  const infra = res.type === 'hop_infra' || (!fail && !unobs && res.type !== 'hop_passed');
  if (step.resume != null) tl.line(t0, [S('dim', `-- resumed at ${step.resume} --`)]);
  let walkEnd = infra ? 2.5 : fail ? 7.5 : clamp(dur - 4, 4, 8);
  let walk0 = 2.6;
  let planT = [0.2, 1.6, 2.4];
  const v = tl.voice();
  if (v) { // line the result sentence up with the on-screen PASS/FAIL
    planT = [0.1, 1.0, 1.4];
    walk0 = 1.5;
    const rs = cueStart(v, v.reveal ?? 1);
    const at = Math.max(LEAD, (infra ? 2.5 : 3.4) - rs);
    walkEnd = at + rs;
    dur = Math.max(dur, ceil1(at + v.dur + PAD), ceil1(walkEnd + 2));
    tl.pendingAt = at;
  }
  const img = infra ? null : extractShot(res.kane?.evidence, fail ? 'failure' : 'last', assets, `hop${idx + 1}.jpg`);
  const imgFrom = infra ? null : extractShot(res.kane?.evidence, 'first', assets, `hop${idx + 1}-from.jpg`);
  tl.scene('hop', dur, { n: idx + 1, on: ctx.current, anchor: plan.anchor, route: plan.route || [], result: fail ? 'fail' : infra ? 'infra' : unobs ? 'unobserved' : 'pass', landed: res.landed || null, claimed: res.claimed || null, mismatch: Boolean(res.mismatch), oneLiner: res.kane?.oneLiner || res.kane?.reason || '', resultCode: res.kane?.resultCode ?? null, durationS: res.kane?.durationS ?? null, credits: r1(res.kane?.credits), img, imgFrom, echoFrom: step.echo?.failedOn || null, walk: [walk0, walkEnd] });
  planLines(plan, ctx.current).forEach((l, i) => tl.line(t0 + planT[i], l, i === 0 ? (v ? 0.8 : 1.2) : 0.3));
  if (step.retry) {
    const k = step.retry.kane || {};
    tl.line(t0 + walk0 + (walkEnd - walk0) / 2, [S('kane', '[kane]'), S('', ' '), S('yellow', 'RETRY'), S('', ` Kane says the miss was its own (${k.oneLiner || 'automation misstep'}); retrying, not blaming the agent  `), meta(k)], 0.5);
  }
  resultLines(res).forEach((l, i) => tl.line(t0 + walkEnd + i * 2.2, l, 0.5));
  tl.line(t0 + walkEnd + 0.6, []);
  const planCap = ctx.afterFail ? `With Kane's evidence in hand, the agent re-plans: click "${plan.anchor}".` : `The agent has never seen this page. From memory it picks a link: "${plan.anchor}".`;
  tl.caption(t0, t0 + walk0, planCap);
  tl.caption(t0 + walk0, t0 + walkEnd, `Kane CLI clicks it in a real Chrome browser. ${res.kane?.durationS ? `${Math.round(res.kane.durationS)} s of real browsing, sped up.` : ''}`);
  if (fail) {
    tl.flashes.push(r1(t0 + walkEnd));
    const split = dur - walkEnd > 14 ? t0 + walkEnd + 9 : t0 + dur;
    const msg = ctx.fails ? 'Kane FAILs this hop too. The failure report goes back to the agent, and it re-plans.' : "The agent invented a link. Kane proved it isn't there. That evidence goes back to the agent.";
    ctx.fails = (ctx.fails || 0) + 1;
    tl.caption(t0 + walkEnd, split, msg, 'alert');
    if (split < t0 + dur) tl.caption(split, t0 + dur, `Kane's verdict goes into the agent's next prompt: clicking "${plan.anchor}" on ${ctx.current} failed.`, 'alert');
  } else if (unobs) tl.caption(t0 + walkEnd, t0 + dur, "Kane passed, but did not report where it landed. We don't trust the agent's guess, so the race does not advance.", 'warn');
  else if (infra) {
    const v = res.kane?.verdict;
    const msg = v === 'timeout' ? 'Kane timed out on this hop. A timeout is not evidence against the plan, so the agent retries.'
      : v === 'inconclusive' ? 'Kane blamed its own click, not the link. That is not evidence against the plan, so the agent retries.'
        : "Kane could not start the browser. That is not the agent's fault, so it simply retries.";
    tl.caption(t0 + walkEnd, t0 + dur, msg, 'warn');
  }
  else if (res.mismatch) tl.caption(t0 + walkEnd, t0 + dur, `Kane clicked it, but the page it reached is ${res.landed}, not ${res.claimed}.`, 'warn');
  else if (step.echo) tl.caption(t0 + walkEnd, t0 + dur, `Same words, different page: "${plan.anchor}" failed on ${step.echo.failedOn} but exists here. Only Kane can tell.`, 'ok');
  else tl.caption(t0 + walkEnd, t0 + dur, `PASS. The link is real: Kane landed on ${res.landed}.`, 'ok');
  ctx.afterFail = fail;
  if (res.type === 'hop_passed') ctx.current = res.landed;
}

function addIntro(tl, run, runDir) {
  const firstFail = run.steps.find((s) => s.res.type === 'hop_refuted');
  const fr = firstFail?.plan.route || [];
  const rest = normT(fr[0]) === normT(firstFail?.plan.anchor) || normT(fr[0]) === normT(firstFail?.plan.expect) ? fr.slice(1) : fr;
  const claim = firstFail ? [firstFail.plan.on || run.from, firstFail.plan.anchor, ...rest] : null;
  if (claim && normT(claim.at(-1)) !== normT(run.to)) claim.push(run.to);
  else if (claim && claim.length === 2) claim.push(run.to);
  const titleDur = tl.fit(D.title);
  tl.scene('title', titleDur, {});
  tl.line(0.4, [S('prompt', '$ '), S('', `hopproof race "${run.from}" "${run.to}" --certify`)], 1.4);
  tl.line(2.3, [S('bold', `hopproof: ${run.from}  ->  ${run.to}`)]);
  tl.line(2.5, [S('dim', `run dir ${runDir}`)]);
  tl.line(2.7, [S('dim', 'The agent has never seen these pages. Kane CLI walks every hop in a real browser.')]);
  tl.line(2.8, []);
  tl.caption(0.6, titleDur, 'The agent plans from memory. Kane CLI walks every hop in a real browser.');
  const problemDur = tl.fit(D.problem);
  tl.scene('problem', problemDur, { claim, badAnchor: firstFail?.plan.anchor || null });
  tl.caption(titleDur, titleDur + problemDur, "Agents can't check their own work. Ask an LLM for a Wikipedia path and it confidently names links that don't exist.");
}

function addRaceEnd(tl, run) {
  const t0 = tl.t;
  const e = run.end;
  const endDur = tl.fit(D.raceEnd);
  tl.scene('raceEnd', endDur, { reached: e.reached, finished: e.finished, path: e.path, refutedAnchors: run.steps.filter((s) => s.res.type === 'hop_refuted').map((s) => ({ on: s.plan.on, anchor: s.plan.anchor })) });
  tl.line(t0 + 0.3, [S(e.reached ? 'green bold' : 'red bold', e.reached ? `REACHED ${run.to}` : `STOPPED before ${run.to}`), S('bold', ` in ${e.hops} hops`)]);
  tl.line(t0 + 0.6, [S('', `path: ${e.path.join(' > ')}`)]);
  tl.line(t0 + 0.9, [S('', 'hallucinations Kane caught: '), S('red', String(e.refuted)), S('', `   Kane credits: ${e.credits}   planner: $${e.plannerUsd}`)]);
  if (e.mismatches) tl.line(t0 + 1.2, [S('yellow', `note: on ${e.mismatches} hop(s) Kane's final page differs from the page the race recorded; the path above is what Kane saw`)]);
  if (e.mismatches && !e.reached) tl.caption(t0, t0 + endDur, `Kane's own evidence says the route did not reach ${run.to}. The video shows what Kane saw, not what the agent claimed.`, 'warn');
  else tl.caption(t0, t0 + endDur, e.reached ? `Reached ${run.to} in ${e.hops} hops. Every hop was clicked by Kane in a real browser.` : `The agent stopped before ${run.to}. Kane still logged proof for every hop.`, e.reached ? 'ok' : '');
}

/** One honest line about earlier certify attempts, from Kane's own triage of each. */
export function attemptNote(certs) {
  if (!certs.length) return null;
  const label = { agent_misstep: "Kane's own misclick", config_issue: 'placeholder asserts' };
  const v = certs.map((c) => c?.author?.kaneVerdict || c?.author?.runEnd?.verdict || {});
  const range = certs.length === 1 ? 'Attempt 1' : `Attempts 1-${certs.length}`;
  if (!v.every((x) => x.family === 'automation_bug')) return `${range} did not pass.`;
  const why = [...new Set(v.map((x) => label[x.category] || 'Kane-side issues'))].join(' and ');
  return `${range} failed on ${why} (Kane's own triage).`;
}

function addCertify(tl, run, dur, assets, runDir) {
  const c = run.cert;
  const t0 = tl.t;
  const v = tl.voice();
  dur = tl.fit(dur);
  const img = extractShot(c.replay?.evidence, 'last', assets, 'certify-replay.jpg') || extractShot(c.author?.evidence, 'last', assets, 'certify-author.jpg');
  const authorOk = c.author?.verdict === 'passed';
  const replayOk = c.replay ? c.replay.exitCode === 0 : null;
  const priorFiles = readdirSync(runDir).filter((f) => /^certificate\.attempt\d+\.json$/.test(f));
  const prior = priorFiles.length;
  let marks = [4, 10, 16];
  if (v) {
    const at = LEAD;
    const m1 = at + cueStart(v, 0) + 2.5;
    marks = [m1, authorOk ? at + cueStart(v, 1) : m1 + 3, at + cueStart(v, v.reveal ?? v.sentences.length - 1)];
  }
  tl.scene('certify', dur, { attempt: prior ? prior + 1 : null, attemptNote: attemptNote(priorFiles.map((f) => readJson(path.join(runDir, f)))), authorWhy: authorOk ? null : c.author?.oneLiner || c.author?.reason || null, authorVerdict: c.author?.verdict || null, hops: run.end.hops, testFile: c.testFile || null, authorOk, replayOk, proven: Boolean(c.proven), authorS: c.author?.durationS ?? null, replayS: c.replay?.durationS ?? null, img, marks });
  tl.line(t0 + 0.2, []);
  tl.line(t0 + 0.4, [S('kane', '[kane]'), S('', ` certifying: re-walking all ${run.end.hops} hops as one test, then replaying it with no LLM and no self-heal...`)], 1.2);
  const pf = (ok) => (ok === null ? S('dim', 'skipped') : ok ? S('green', 'PASS') : S('red', 'FAIL'));
  tl.line(t0 + marks[2], [S('kane', '[kane]'), S('', ' author run '), pf(authorOk), S('', '   deterministic replay '), pf(replayOk), S('', '   => '), S(c.proven ? 'green' : 'red', c.proven ? 'ROUTE PROVEN' : 'NOT PROVEN')], 0.6);
  if (c.testFile && authorOk) tl.line(t0 + marks[2] + 0.8, [S('dim', `test saved: ${c.testFile}`)]);
  tl.caption(t0, t0 + 10, 'Certify: Kane re-walks the whole route as one test and saves it as a _test.md file.');
  tl.caption(t0 + 10, t0 + 16, 'Then it replays that test with no LLM and no self-heal. Same clicks, same result, or it fails.');
  const failMsg = authorOk ? 'The replay did not match, so the route is NOT PROVEN. We show that, not a green badge.' : 'The one-test re-walk did not pass, so the route is NOT PROVEN. We show that, not a green badge.';
  tl.caption(t0 + 16, t0 + dur, c.proven ? 'Green twice: the route is PROVEN.' : failMsg, c.proven ? 'ok' : 'alert');
}

/** Build-loop scene: the planted-bug self-test (if any) first, then the real Stop-hook history. */
function addGate(tl, gate, selftest, dur) {
  const t0 = tl.t;
  const mutant = selftest.findLast((g) => g.kind === 'mutant');
  const real = selftest.findLast((g) => g.kind === 'real');
  const passes = gate.filter((g) => g.verdict === 'passed').length;
  const tests = [mutant, real].filter(Boolean).map((g) => ({ kind: g.kind, planted: g.planted, verdict: g.verdict, kane: g.kane || g.reason || '', exit: g.gateExit }));
  const v = tl.voice();
  dur = tl.fit(dur);
  // [planted row, real row, history]; with narration, each lands on its sentence
  let marks = [2.5, 6.5, 10.5];
  let caughtAt = 4.2;
  if (v?.marks) {
    const at = (i) => LEAD + cueStart(v, i);
    marks = [at(v.marks[0]), at(v.marks[2]), at(v.marks[2]) + 2];
    caughtAt = at(v.marks[1]);
  }
  tl.scene('gate', dur, { tests, runs: gate.length, passes, marks });
  tl.line(t0 + 0.2, []);
  tl.line(t0 + 0.4, [S('prompt', '# '), S('dim', 'Claude Code Stop hook: scripts/hooks/kane-stop-gate.mjs')], 0.8);
  const vd = (g) => (g.verdict === 'passed' ? S('green', 'PASS') : S('red', 'FAIL'));
  const ex = (g) => (g.exit === 0 ? S('green', 'exit 0: agent may stop') : S('red', `exit ${g.exit}: agent may not stop`));
  const tm = tests.find((g) => g.kind === 'mutant');
  const tr = tests.find((g) => g.kind === 'real');
  if (tm) {
    tl.line(t0 + marks[0], [S('kane', '[gate]'), S('', ' self-test, planted bug: '), S('yellow', tm.planted || 'mutated renderer')], 0.6);
    tl.line(t0 + caughtAt, [S('kane', '[gate]'), S('', ' '), vd(tm), S('', `  ${tm.kane}  `), ex(tm)], 0.8);
  }
  if (tr) tl.line(t0 + marks[1], [S('kane', '[gate]'), S('', ' real renderer: '), vd(tr), S('', '  '), ex(tr)], 0.5);
  if (gate.length) tl.line(t0 + marks[2], [S('kane', '[gate]'), S('', ` ${gate.length} Stop-hook runs while we built this: ${passes} PASS, ${gate.length - passes} FAIL`)], 0.5);
  if (tm && tm.verdict !== 'passed') {
    tl.caption(t0, t0 + caughtAt, 'We built this with Claude Code. A Stop hook runs Kane on our own report page before the agent may say "done".');
    tl.caption(t0 + caughtAt, t0 + dur, 'To test the hook, we planted a bug in our report. Kane caught it, and the hook blocked the agent from stopping.', 'alert');
  } else tl.caption(t0, t0 + dur, 'We built this with Claude Code. A Stop hook ran Kane on our own report page before the agent was allowed to say "done".', 'ok');
}

/** Load the "honesty beat" run: only usable when its certificate exists and failed. */
export function readHonesty(dir) {
  if (!dir) return null;
  const run = readRun(dir);
  if (!run.cert || run.cert.proven) return null;
  const bad = run.steps.filter((s) => s.res.mismatch).at(-1);
  if (!bad) return null;
  const events = readNdjson(path.join(dir, 'events.ndjson'));
  const recorded = events.findLast((e) => e.type === 'race_end')?.path || [];
  return { run, bad, recorded };
}

function addHonesty(tl, h, dur, assets) {
  const t0 = tl.t;
  dur = tl.fit(dur);
  const { bad, run, recorded } = h;
  const img = extractShot(bad.res.kane?.evidence, 'last', assets, 'honesty.jpg');
  const fs = bad.res.kane?.finalState || {};
  const seen = fs.url || fs.landed_url || bad.res.landed;
  const c = run.cert;
  tl.scene('honesty', dur, { img, claimed: bad.res.claimed, seen: bad.res.landed, seenUrl: seen, recorded, from: run.from, to: run.to, authorOk: c.author?.verdict === 'passed' });
  tl.line(t0 + 0.2, []);
  tl.line(t0 + 0.4, [S('prompt', '# '), S('dim', `our first version: ${run.from} -> ${run.to}`)], 0.6);
  tl.line(t0 + 1.4, [S('agent', '[race]'), S('', ` recorded path: ${recorded.join(' > ')}`)], 0.8);
  tl.line(t0 + 3.5, [S('kane', '[kane]'), S('', ' final_state url: '), S('yellow', String(seen).replace('https://en.wikipedia.org', ''))], 0.6);
  tl.line(t0 + 6, [S('kane', '[kane]'), S('', ' certify: author run '), S(c.author?.verdict === 'passed' ? 'green' : 'red', c.author?.verdict === 'passed' ? 'PASS' : 'FAIL'), S('', '   => '), S('red', 'NOT PROVEN')], 0.6);
  tl.line(t0 + 8.5, [S('green', 'fix'), S('', ': the landed page now comes only from what Kane observed, never the agent\'s guess')], 0.8);
  tl.caption(t0, t0 + 7.5, "Our first version trusted the agent's guess when Kane's key name differed.");
  tl.caption(t0 + 7.5, t0 + dur, `Kane's own evidence showed ${bad.res.landed}, not ${bad.res.claimed}, and certify failed the route. We fixed our code.`, 'warn');
}

/** Short race: hand unused race time to the other scenes (mutates a copy of FIXED). */
let D = { ...FIXED };
function spreadSlack(slack, hasCert, hasGate) {
  D = { ...FIXED };
  if (slack < 0) { // long race: trim the explainer scenes so hops keep their time
    for (const [k, cut] of [['gate', 6], ['certify', 4], ['problem', 4], ['numbers', 4], ['raceEnd', 2]]) { const c = Math.min(cut, -slack); D[k] -= c; slack += c; }
    return;
  }
  const order = [['raceEnd', 5], ['certify', hasCert ? 6 : 0], ['gate', hasGate ? 6 : 0], ['problem', 4], ['numbers', 4], ['title', 2]];
  for (const [k, cap] of order) { const add = Math.min(cap, Math.max(0, slack)); D[k] += add; slack -= add; }
}

/**
 * With narration: each voiced scene's captions become the spoken sentences (grouped so
 * none is a one-word flash), keeping the tone the scene used at that moment.
 * Returns the audio placement list [{ t, file, dur }].
 */
export function applyNarration(tl) {
  const audio = [];
  for (const [idx, at] of Object.entries(tl.voiceAt)) {
    const s = tl.scenes[idx];
    const v = tl.voices[idx];
    const start = s.t0 + at;
    const end = s.t0 + s.dur;
    const old = tl.captions.filter((c) => c.t0 >= s.t0 - 0.01 && c.t0 < end - 0.01);
    tl.captions = tl.captions.filter((c) => !old.includes(c));
    const cues = v.cues?.length === v.sentences?.length ? v.cues : v.sentences.map((text, i) => ({ start: cueStart(v, i), end: i + 1 < v.sentences.length ? cueStart(v, i + 1) : v.dur, text }));
    const groups = groupCues(cues.map((c, i) => ({ ...c, text: v.sentences[i] ?? c.text })));
    const toneAt = (t) => (old.find((c) => c.t0 <= t && t < c.t1) || old.filter((c) => c.t0 <= t).at(-1) || {}).tone || '';
    groups.forEach((g, i) => {
      const c0 = start + g.start;
      const c1 = i + 1 < groups.length ? start + groups[i + 1].start : end;
      tl.caption(c0, c1, g.text, toneAt(c0 + 0.3));
    });
    audio.push({ t: Math.round(start * 100) / 100, file: v.file, dur: v.dur, scene: Number(idx), kind: s.kind });
  }
  tl.captions.sort((a, b) => a.t0 - b.t0);
  return audio;
}

export function buildStory({ runDir, gateFile, assets, honestyDir = null, selftestFile = null, noCert = false, replayDir = null, voices = null }) {
  const honesty = readHonesty(honestyDir);
  const run = readRun(runDir);
  if (!run.from || !run.to) throw new Error(`no race_start in ${runDir}/events.ndjson`);
  if (noCert) run.cert = null;
  const gate = readNdjson(gateFile);
  const selftest = readNdjson(selftestFile);
  const hasCert = Boolean(run.cert);
  const hasGate = gate.length > 0 || selftest.length > 0;
  const fixed = FIXED.title + FIXED.problem + FIXED.raceEnd + (hasCert ? FIXED.certify : 0) + (hasGate ? FIXED.gate : 0) + (honesty ? FIXED.honesty : 0) + FIXED.numbers + FIXED.outro;
  const budget = Math.max(TARGET_TOTAL - fixed, run.steps.length * HOP.passMin);
  let durs = hopDurations(run.steps, budget);
  spreadSlack(budget - durs.reduce((a, b) => a + b, 0), hasCert, hasGate);
  if (voices) { durs = durs.map(() => 0); D = { ...VOICED }; } // scenes stretch to their voice instead
  const tl = new Timeline(voices);
  addIntro(tl, run, path.relative(process.cwd(), path.resolve(runDir)));
  const ctx = { current: run.from, afterFail: false };
  run.steps.forEach((s, i) => addHop(tl, s, i, durs[i], ctx, assets));
  addRaceEnd(tl, run);
  if (hasCert) addCertify(tl, run, D.certify, assets, runDir);
  if (hasGate) addGate(tl, gate, selftest, D.gate);
  if (honesty) addHonesty(tl, honesty, D.honesty, assets);
  const gateCredits = r1(gate.reduce((a, g) => a + (g.credits || 0), 0));
  const certCredits = r1((run.cert?.author?.credits || 0) + (run.cert?.replay?.credits || 0));
  const numbersT0 = tl.t;
  const numbersDur = tl.fit(D.numbers);
  tl.scene('numbers', numbersDur, { hops: run.end.hops - run.end.mismatches, refuted: run.end.refuted, credits: run.end.credits, certCredits, gateCredits, plannerUsd: run.end.plannerUsd, proven: hasCert ? Boolean(run.cert.proven) : null, from: run.from, to: run.to, runDir: replayDir || path.relative(process.cwd(), path.resolve(runDir)) });
  tl.caption(numbersT0, numbersT0 + numbersDur, 'Try it: replaying a recorded race needs no account and no credits.');
  tl.scene('outro', tl.fit(D.outro), {});
  const audio = voices ? applyNarration(tl) : [];
  return { meta: { from: run.from, to: run.to, runDir, finished: run.end.finished, total: r1(tl.t), width: 1920, height: 1080 }, scenes: tl.scenes, term: tl.term, captions: tl.captions, flashes: tl.flashes, narration: narrationFor(tl.scenes), audio };
}

function main(argv) {
  const args = argv.slice(2);
  const runDir = args[0];
  if (!runDir || runDir.startsWith('--')) { console.error('usage: node video/build-story.mjs <runDir> [--gate .kane-loop/gate.ndjson] [--out video/out/story.json]'); return 2; }
  const out = path.resolve(flag(args, '--out', 'video/out/story.json'));
  const assets = path.join(path.dirname(out), 'assets');
  rmSync(assets, { recursive: true, force: true });
  mkdirSync(assets, { recursive: true });
  const honestyDir = flag(args, '--honesty', null);
  const ttsFile = flag(args, '--tts', null);
  const story = buildStory({ runDir, gateFile: flag(args, '--gate', '.kane-loop/gate.ndjson'), assets, honestyDir, selftestFile: flag(args, '--selftest', 'docs/kane-runs/gate-selftest.ndjson'), noCert: args.includes('--no-cert'), replayDir: flag(args, '--replay-dir', null), voices: ttsFile ? readJson(path.resolve(ttsFile))?.items || null : null });
  if (honestyDir && !story.scenes.some((x) => x.kind === 'honesty')) console.log(`  honesty scene skipped: ${honestyDir} has no failed certificate.json or no mismatched hop`);
  story.meta.assets = path.relative(path.resolve('video'), assets).split(path.sep).join('/');
  writeFileSync(out, `${JSON.stringify(story, null, 2)}\n`);
  const hops = story.scenes.filter((s) => s.kind === 'hop');
  console.log(`story: ${out}\n  ${story.scenes.length} scenes, ${hops.length} hop steps, total ${story.meta.total}s, screenshots ${hops.filter((h) => h.img).length}/${hops.length}${story.meta.finished ? '' : '  (race not finished yet)'}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = main(process.argv);
