import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import path from 'node:path';
import { parseNdjson, classify, evidencePath, hostPath, normalize } from '../../src/kane.mjs';
import { buildPrompt, parsePlan, planNextHop } from '../../src/planner.mjs';
import { race, hopObjective, titleFromUrl, wikiUrl, sameTitle } from '../../src/race.mjs';
import { routeObjective, testName } from '../../src/certify.mjs';
import { toMarkdown, toHtml } from '../../src/report.mjs';

const RUN_END_FAIL = '{"type":"run_end","status":"failed","one_liner":"The run was asked to click a link that is not present on the Kevin Bacon article.","result_code":750,"duration":34,"credits_consumed":12,"final_state":{},"session_dir":"/home/kane/.testmuai/kaneai/sessions/x"}';

test('parseNdjson finds run_end and ignores noise', () => {
  const { events, runEnd } = parseNdjson(`{"type":"stream_start"}\nnot json\n${RUN_END_FAIL}\n`);
  assert.equal(events.length, 2);
  assert.equal(runEnd.result_code, 750);
});

test('classify: exit 2 is infra, never blamed on the plan', () => {
  assert.equal(classify(0, { status: 'passed' }), 'passed');
  assert.equal(classify(1, { status: 'failed' }), 'refuted');
  assert.equal(classify(2, null), 'infra');
  assert.equal(classify(3, null), 'timeout');
  assert.equal(classify(0, null), 'infra');
});

test('container paths map to host home, evidence path is parsed', () => {
  assert.equal(hostPath('/home/kane/.testmuai/a'), path.join(homedir(), '.testmuai/a'));
  const ev = evidencePath('evidence: view locally with `kane-cli evidence serve /home/kane/.testmuai/e/1.evidence`');
  assert.equal(ev, path.join(homedir(), '.testmuai/e/1.evidence'));
  const n = normalize('obj', 1, RUN_END_FAIL, '');
  assert.equal(n.verdict, 'refuted');
  assert.equal(n.sessionDir, path.join(homedir(), '.testmuai/kaneai/sessions/x'));
});

test('planner prompt carries Kane refutations for the current page only', () => {
  const p = buildPrompt({ current: 'A', target: 'Z', path: ['A'], refuted: [{ on: 'A', anchor: 'Ghost', reason: 'not present' }, { on: 'B', anchor: 'Other', reason: 'x' }] });
  assert.match(p, /"Ghost": not present/);
  assert.doesNotMatch(p, /Other/);
});

test('parsePlan tolerates code fences and rejects missing anchor', () => {
  assert.equal(parsePlan('```json\n{"anchor":" Footloose ","expect":"Footloose (1984 film)"}\n```').anchor, 'Footloose');
  assert.throws(() => parsePlan('{"why":"x"}'), /anchor/);
  assert.throws(() => parsePlan('no json'), /no JSON/);
});

test('planNextHop retries once on malformed JSON', async () => {
  let calls = 0;
  const ask = async () => { calls += 1; return { text: calls === 1 ? 'oops' : '{"anchor":"B"}', costUsd: 0.01 }; };
  const plan = await planNextHop({ current: 'A', target: 'B', path: ['A'], refuted: [] }, ask);
  assert.equal(plan.anchor, 'B');
  assert.equal(calls, 2);
});

test('url helpers', () => {
  assert.equal(wikiUrl('Kevin Bacon'), 'https://en.wikipedia.org/wiki/Kevin_Bacon');
  assert.equal(titleFromUrl('https://en.wikipedia.org/wiki/Footloose_(1984_film)'), 'Footloose (1984 film)');
  assert.ok(sameTitle('Kevin_Bacon', ' kevin bacon '));
  assert.match(hopObjective('https://x', 'He said "hi"'), /click the link "He said 'hi'"/);
});

test('race: refuted hop feeds back, agent re-plans, target reached', async () => {
  const plans = [{ anchor: 'Ghost Link' }, { anchor: 'Real' }, { anchor: 'Target' }];
  const kaneResults = [
    { verdict: 'refuted', oneLiner: 'link not present', resultCode: 750, credits: 12, finalState: {} },
    { verdict: 'passed', credits: 14, finalState: { landed: 'Middle', landed_url: 'https://en.wikipedia.org/wiki/Middle' } },
    { verdict: 'passed', credits: 14, finalState: { landed: 'Target' } },
  ];
  const seen = [];
  const deps = {
    plan: async (s) => { seen.push(s.refuted.map((r) => r.anchor)); return { ...plans.shift(), expect: '', why: '', route: [] }; },
    kane: async () => kaneResults.shift(),
  };
  const runDir = mkdtempSync(path.join(tmpdir(), 'hop-'));
  const r = await race({ from: 'Start', to: 'Target', runDir, deps });
  assert.equal(r.reached, true);
  assert.deepEqual(r.path, ['Start', 'Middle', 'Target']);
  assert.equal(r.refuted.length, 1);
  assert.deepEqual(seen[1], ['Ghost Link'], 'second plan must see the refutation');
  assert.equal(r.credits, 40);
  const types = readFileSync(path.join(runDir, 'events.ndjson'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).type);
  assert.deepEqual(types, ['race_start', 'plan', 'hop_refuted', 'plan', 'hop_passed', 'plan', 'hop_passed', 'race_end']);
});

test('race stops after 3 infra failures instead of looping', async () => {
  const runDir = mkdtempSync(path.join(tmpdir(), 'hop-'));
  const deps = { plan: async () => ({ anchor: 'X', expect: '', why: '', route: [] }), kane: async () => ({ verdict: 'infra', credits: 0, finalState: {} }) };
  const r = await race({ from: 'A', to: 'B', runDir, deps });
  assert.equal(r.reached, false);
  assert.equal(r.infra, 3);
  assert.equal(r.refuted.length, 0);
});

const SAMPLE = { from: 'A', to: 'C', reached: true, path: ['A', 'B', 'C'], credits: 40, plannerUsd: 0.02, hops: [{ on: 'A', anchor: 'B', landed: 'B', kane: { durationS: 30 } }, { on: 'B', anchor: 'C', landed: 'C', kane: { durationS: 31, testUrl: 'https://t/1' } }], refuted: [{ on: 'A', anchor: 'Gh<o>st', reason: 'not present', resultCode: 750 }] };

test('certify objective clicks the real hrefs in order and only stores the final URL', () => {
  const o = routeObjective(SAMPLE, (h) => (h.anchor === 'B' ? '/wiki/B_redirect' : null));
  assert.match(o, /1\) .*href is \/wiki\/B_redirect .*"B"\); 2\) .*href is \/wiki\/C /);
  assert.match(o, /store the current page URL as 'final_url'/);
  assert.doesNotMatch(o, /verify/);
  assert.equal(testName(SAMPLE), 'route-a-to-c');
});

test('reports show path, ledger and escape HTML', () => {
  const md = toMarkdown(SAMPLE, { proven: true, testFile: 't.md' });
  assert.match(md, /REACHED/);
  assert.match(md, /PROVEN/);
  assert.match(md, /\[31s\]\(https:\/\/t\/1\)/);
  const html = toHtml(SAMPLE, null);
  assert.match(html, /id="hop-count">2 hops/);
  assert.match(html, /Gh&lt;o&gt;st/);
});

test('continue: a stopped race resumes from its last landed page and keeps its ledger', async () => {
  const saved = { from: 'A', to: 'C', path: ['A', 'B'], hops: [{ on: 'A', anchor: 'B', landed: 'B', landedUrl: 'https://en.wikipedia.org/wiki/B', kane: {} }], refuted: [{ on: 'A', anchor: 'X', reason: 'no' }], credits: 30, plannerUsd: 0.01 };
  const urls = [];
  const deps = { plan: async () => ({ anchor: 'C', expect: 'C', why: '', route: [] }), kane: async (o) => { urls.push(o); return { verdict: 'passed', credits: 10, finalState: { landed_url: 'https://en.wikipedia.org/wiki/C' } }; } };
  const runDir = mkdtempSync(path.join(tmpdir(), 'hop-'));
  const r = await race({ from: 'A', to: 'C', runDir, resume: saved, deps });
  assert.equal(r.reached, true);
  assert.deepEqual(r.path, ['A', 'B', 'C']);
  assert.equal(r.refuted.length, 1);
  assert.equal(r.credits, 40);
  assert.match(urls[0], /^Go to https:\/\/en\.wikipedia\.org\/wiki\/B\./);
});

test('regression: landed page comes from Kane, never from the agent guess (real run data)', async () => {
  const { observedLanding } = await import('../../src/race.mjs');
  const fs = { url: 'https://en.wikipedia.org/wiki/Greek_scholars_in_the_Renaissance', page_heading: 'Greek scholars in the Renaissance' };
  assert.deepEqual(observedLanding(fs), { url: fs.url, title: 'Greek scholars in the Renaissance' });
  assert.equal(observedLanding({ landed: 'Quakers' }).title, 'Quakers');
  assert.equal(observedLanding({}), null);
  const runDir = mkdtempSync(path.join(tmpdir(), 'hop-'));
  const deps = {
    plan: async () => ({ anchor: 'philosophy', expect: 'Philosophy', why: '', route: [] }),
    kane: async () => ({ verdict: 'passed', credits: 1, finalState: fs }),
  };
  const r = await race({ from: 'Christianity', to: 'Philosophy', runDir, maxHops: 1, deps });
  assert.equal(r.reached, false, 'agent expected Philosophy but Kane landed elsewhere');
  assert.deepEqual(r.path, ['Christianity', 'Greek scholars in the Renaissance']);
});

test('a Kane pass with no observable landing does not advance the race', async () => {
  const runDir = mkdtempSync(path.join(tmpdir(), 'hop-'));
  const deps = { plan: async () => ({ anchor: 'B', expect: 'B', why: '', route: [] }), kane: async () => ({ verdict: 'passed', credits: 1, finalState: {} }) };
  const r = await race({ from: 'A', to: 'B', runDir, deps });
  assert.equal(r.reached, false);
  assert.deepEqual(r.path, ['A']);
  assert.equal(r.infra, 3);
});

test('classify: Kane blaming itself is inconclusive, a failed run_end is required for refuted', () => {
  assert.equal(classify(1, { status: 'failed', verdict: { family: 'automation_bug', category: 'agent_misstep', confirmed: false } }), 'inconclusive');
  assert.equal(classify(1, null), 'infra', 'exit 1 without run_end (e.g. wrapper failed) is not evidence');
  assert.equal(classify(1, { status: 'failed' }), 'refuted');
  assert.equal(classify(1, { status: 'failed', verdict: { family: 'automation_bug', category: 'test_data_issue' } }), 'refuted', 'expected link absent = hallucination');
});

test('inconclusive hop is retried once and never reaches the planner as a refutation', async () => {
  const runDir = mkdtempSync(path.join(tmpdir(), 'hop-'));
  const results = [
    { verdict: 'inconclusive', oneLiner: 'Kane clicked a look-alike link', credits: 5, finalState: {} },
    { verdict: 'passed', credits: 5, finalState: { landed_url: 'https://en.wikipedia.org/wiki/B' } },
  ];
  const seen = [];
  const deps = { plan: async (s) => { seen.push(s.refuted.length); return { anchor: 'B', expect: 'B', why: '', route: [] }; }, kane: async () => results.shift() };
  const r = await race({ from: 'A', to: 'B', runDir, deps });
  assert.equal(r.reached, true);
  assert.equal(r.refuted.length, 0);
  assert.deepEqual(seen, [0]);
  assert.equal(r.credits, 10);
});

test('a landing equal to the current page is not progress', async () => {
  const { observedLanding } = await import('../../src/race.mjs');
  const fs = { start_url: 'https://en.wikipedia.org/wiki/A', url: 'https://en.wikipedia.org/wiki/B' };
  assert.equal(observedLanding(fs, 'A').title, 'B');
  assert.equal(observedLanding({ url: 'https://en.wikipedia.org/wiki/A' }, 'A'), null);
});

test('report re-derives landings from Kane state and warns on mismatch', () => {
  const raw = { ...SAMPLE, hops: [SAMPLE.hops[0], { ...SAMPLE.hops[1], kane: { durationS: 31, finalState: { url: 'https://en.wikipedia.org/wiki/Elsewhere' } } }] };
  const md = toMarkdown(raw, null);
  assert.match(md, /NOT REACHED/);
  assert.match(md, /Warning:\*\* 1 hop/);
  assert.match(md, /Elsewhere/);
});
