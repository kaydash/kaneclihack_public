// The closed loop: the agent plans a hop, Kane walks it in a real browser,
// Kane's verdict goes back to the agent, and the agent re-plans.
import { mkdirSync, appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { runKane } from './kane.mjs';
import { planNextHop } from './planner.mjs';

export const wikiUrl = (title) => `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
export const sameTitle = (a, b) => norm(a) === norm(b);
const norm = (s) => String(s || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

/** Title from a Wikipedia URL (used when Kane gives us the URL but not the heading). */
export function titleFromUrl(u) {
  const m = /\/wiki\/([^?#]+)/.exec(u || '');
  return m ? decodeURIComponent(m[1]).replace(/_/g, ' ') : null;
}

/**
 * Where Kane actually landed, from Kane's own final_state only. Kane picks its own key names
 * (seen: landed_url, url, page_heading, landed), so take any Wikipedia article URL it stored;
 * the URL is authoritative, a stored heading is used only when no URL exists. null = unknown.
 */
export function observedLanding(finalState = {}, notTitle = null) {
  const vals = Object.entries(finalState || {}).filter(([, v]) => typeof v === 'string' && !(notTitle && (sameTitle(titleFromUrl(v), notTitle) || sameTitle(v, notTitle))));
  const byKey = (re) => vals.filter(([k]) => re.test(k)).map(([, v]) => v);
  const urls = [...byKey(/^landed_url$/), ...byKey(/url/i), ...vals.map(([, v]) => v)].filter((v) => /wikipedia\.org\/wiki\//.test(v));
  if (urls.length) return { url: urls[0].split('#')[0], title: titleFromUrl(urls[0]) };
  const heading = [...byKey(/^landed$/), ...byKey(/heading|title/i)].find((v) => v.trim());
  return heading ? { url: wikiUrl(heading.trim()), title: heading.trim() } : null;
}

export function hopObjective(fromUrl, anchor) {
  const a = anchor.replace(/"/g, "'");
  return [
    `Go to ${fromUrl}.`,
    `In the main article text, click the link "${a}". Do not use search and do not type any URL.`,
    "After the new article opens, store the current page URL as 'landed_url'.",
  ].join(' ');
}

function makeLog(dir) {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'events.ndjson');
  return (type, data = {}) => {
    const e = { type, at: new Date().toISOString(), ...data };
    appendFileSync(file, `${JSON.stringify(e)}\n`);
    return e;
  };
}

/** One iteration: plan, walk, classify. Returns the event that was logged. */
async function step(st, deps, log) {
  const plan = await deps.plan({ current: st.current, target: st.target, path: st.path, refuted: st.refuted });
  st.plannerUsd += plan.costUsd || 0;
  log('plan', { on: st.current, anchor: plan.anchor, expect: plan.expect, why: plan.why, route: plan.route });
  deps.ui?.plan(plan, st);
  let kane = await deps.kane(hopObjective(st.url, plan.anchor));
  st.credits += kane.credits || 0;
  if (kane.verdict === 'inconclusive') {
    // Kane says the miss was its own (e.g. clicked a look-alike link). Retry once; never charge the planner.
    log('hop_inconclusive', { on: st.current, anchor: plan.anchor, expect: plan.expect, kane: slim(kane) });
    kane = await deps.kane(hopObjective(st.url, plan.anchor));
    st.credits += kane.credits || 0;
  }
  const base = { on: st.current, anchor: plan.anchor, expect: plan.expect, kane: slim(kane) };
  const obs = kane.verdict === 'passed' ? observedLanding(kane.finalState, st.current) : null;
  const seen = obs && !sameTitle(obs.title, st.current) ? obs : null; // still on the same page = no progress
  if (kane.verdict === 'passed' && !seen) {
    // Kane passed but did not report where it ended up. Never substitute the agent's guess.
    st.infra += 1;
    return log('hop_unobserved', base);
  }
  if (seen) {
    st.path.push(seen.title);
    st.current = seen.title;
    st.url = seen.url;
    st.hops.push({ ...base, landed: seen.title, landedUrl: seen.url });
    return log('hop_passed', { ...base, landed: seen.title, landedUrl: seen.url });
  }
  if (kane.verdict === 'refuted') {
    st.refuted.push({ on: st.current, anchor: plan.anchor, reason: kane.oneLiner || kane.reason || 'Kane could not complete the hop', resultCode: kane.resultCode, testUrl: kane.testUrl, evidence: kane.evidence });
    return log('hop_refuted', base);
  }
  st.infra += 1;
  return log('hop_infra', base);
}

export const slim = (k) => ({ verdict: k.verdict, exitCode: k.exitCode, oneLiner: k.oneLiner, reason: k.reason, resultCode: k.resultCode, durationS: k.durationS, credits: k.credits, testUrl: k.testUrl, evidence: k.evidence, finalState: k.finalState, kaneVerdict: k.kaneVerdict ?? null });

/** Rebuild loop state from a saved race.json so a stopped race can continue where it ended. */
export function resumeState(saved) {
  const current = saved.path.at(-1);
  const last = saved.hops.at(-1);
  return { start: saved.from, target: saved.to, current, url: last?.landedUrl || wikiUrl(current), path: [...saved.path], hops: [...saved.hops], refuted: [...saved.refuted], infra: 0, credits: saved.credits || 0, plannerUsd: saved.plannerUsd || 0 };
}

export async function race({ from, to, runDir, maxHops = 10, maxRefuted = 8, deps = {}, resume = null }) {
  const d = { plan: planNextHop, kane: (o) => runKane(o, { onEvent: deps.ui?.kaneEvent }), ...deps };
  const log = makeLog(runDir);
  const st = resume ? resumeState(resume) : { start: from, target: to, current: from, url: wikiUrl(from), path: [from], hops: [], refuted: [], infra: 0, credits: 0, plannerUsd: 0 };
  log(resume ? 'race_resume' : 'race_start', { from, to, maxHops, maxRefuted, page: st.current });
  while (!sameTitle(st.current, to) && st.hops.length < maxHops && st.refuted.length < maxRefuted && st.infra < 3) {
    const e = await step(st, d, log);
    d.ui?.result(e, st);
  }
  const reached = sameTitle(st.current, to);
  const end = log('race_end', { reached, path: st.path, hops: st.hops.length, refuted: st.refuted.length, infra: st.infra, credits: round(st.credits), plannerUsd: round(st.plannerUsd) });
  const result = { from, to, reached, ...pick(st), end };
  writeFileSync(path.join(runDir, 'race.json'), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

const round = (n) => Math.round(n * 100) / 100;
const pick = ({ path: p, hops, refuted, infra, credits, plannerUsd }) => ({ path: p, hops, refuted, infra, credits: round(credits), plannerUsd: round(plannerUsd) });
