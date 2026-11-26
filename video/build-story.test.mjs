// node --test video/build-story.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildStory, hopDurations, readHonesty, readRun } from './build-story.mjs';

const steps = (...types) => types.map((type) => ({ res: { type } }));
const sum = (a) => a.reduce((x, y) => x + y, 0);

function fakeRun({ cert = false } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'story-test-'));
  const ev = [
    { type: 'race_start', from: 'A', to: 'C' },
    { type: 'plan', on: 'A', anchor: 'Nope', route: ['Nope', 'C'] },
    { type: 'hop_refuted', on: 'A', anchor: 'Nope', kane: { oneLiner: 'no such link', resultCode: 750, durationS: 30, credits: 5, evidence: '/does/not/exist.evidence' } },
    { type: 'plan', on: 'A', anchor: 'B', route: ['B', 'C'] },
    { type: 'hop_passed', on: 'A', anchor: 'B', landed: 'B', kane: { durationS: 40, credits: 6 } },
    { type: 'plan', on: 'B', anchor: 'C', route: ['C'] },
    { type: 'hop_passed', on: 'B', anchor: 'C', landed: 'C', kane: { durationS: 20, credits: 4 } },
    { type: 'race_end', reached: true, path: ['A', 'B', 'C'], hops: 2, refuted: 1, credits: 15, plannerUsd: 0.01 },
  ];
  writeFileSync(path.join(dir, 'events.ndjson'), `${ev.map((e) => JSON.stringify(e)).join('\n')}\n`);
  if (cert) writeFileSync(path.join(dir, 'certificate.json'), JSON.stringify({ proven: true, testFile: 't_test.md', author: { verdict: 'passed' }, replay: { exitCode: 0 } }));
  return dir;
}

test('hopDurations: refuted hops stay longer than passing hops and fit the budget', () => {
  const d = hopDurations(steps('hop_refuted', 'hop_passed', 'hop_refuted', 'hop_passed', 'hop_passed', 'hop_passed'), 81);
  assert.ok(d[0] > d[1]);
  assert.ok(Math.abs(sum(d) - 81) < 1);
});

test('hopDurations: very long race keeps minimums instead of going to zero', () => {
  const d = hopDurations(steps(...Array(8).fill('hop_passed'), ...Array(5).fill('hop_refuted')), 81);
  assert.ok(d.every((x) => x >= 6));
  assert.ok(d.slice(8).every((x) => x >= 13));
});

test('readRun pairs plans with results and reads race_end', () => {
  const run = readRun(fakeRun());
  assert.equal(run.steps.length, 3);
  assert.equal(run.steps[0].plan.anchor, 'Nope');
  assert.equal(run.end.refuted, 1);
  assert.equal(run.end.reached, true);
});

test('buildStory: scenes are contiguous, total lands near 3:00-3:15, cert scene only when present', () => {
  const assets = mkdtempSync(path.join(os.tmpdir(), 'story-assets-'));
  const gateFile = path.join(assets, 'gate.ndjson');
  writeFileSync(gateFile, `${JSON.stringify({ attempt: 1, verdict: 'passed', oneLiner: 'ok', credits: 3 })}\n`);
  for (const cert of [false, true]) {
    const s = buildStory({ runDir: fakeRun({ cert }), gateFile, assets });
    for (let i = 1; i < s.scenes.length; i += 1) assert.ok(Math.abs(s.scenes[i].t0 - (s.scenes[i - 1].t0 + s.scenes[i - 1].dur)) < 0.2);
    assert.equal(s.scenes.some((x) => x.kind === 'certify'), cert);
    assert.ok(s.meta.total >= 170 && s.meta.total <= 195, `total ${s.meta.total}`);
    const numbers = s.scenes.find((x) => x.kind === 'numbers');
    assert.ok(numbers.t0 + numbers.dur <= 180, 'numbers card ends before 3:00');
    assert.ok(s.flashes.length === 1, 'one red flash for the one refuted hop');
    assert.equal(s.scenes.find((x) => x.kind === 'hop').img, null, 'missing evidence is tolerated');
  }
});

test('readRun: continued race uses the last race_end and marks the resume', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'story-resume-'));
  const ev = [
    { type: 'race_start', from: 'A', to: 'C' },
    { type: 'plan', on: 'A', anchor: 'B' },
    { type: 'hop_passed', on: 'A', anchor: 'B', landed: 'B', kane: { finalState: { landed_url: 'https://en.wikipedia.org/wiki/B' } } },
    { type: 'race_end', reached: false, path: ['A', 'B'], hops: 1, refuted: 0, credits: 1 },
    { type: 'race_resume', from: 'A', to: 'C', page: 'B' },
    { type: 'plan', on: 'B', anchor: 'X' },
    { type: 'hop_unobserved', on: 'B', anchor: 'X', kane: { finalState: {} } },
    { type: 'plan', on: 'B', anchor: 'C' },
    { type: 'hop_passed', on: 'B', anchor: 'C', landed: 'C', kane: { finalState: { landed_url: 'https://en.wikipedia.org/wiki/C' } } },
    { type: 'race_end', reached: true, path: ['A', 'B', 'C'], hops: 2, refuted: 0, credits: 3 },
  ];
  writeFileSync(path.join(dir, 'events.ndjson'), `${ev.map((e) => JSON.stringify(e)).join('\n')}\n`);
  const run = readRun(dir);
  assert.equal(run.end.reached, true);
  assert.deepEqual(run.end.path, ['A', 'B', 'C']);
  assert.equal(run.steps[1].resume, 'B');
  assert.equal(run.steps[1].res.type, 'hop_unobserved');
  assert.equal(run.end.mismatches, 0);
  const s = buildStory({ runDir: dir, gateFile: '/nonexistent', assets: mkdtempSync(path.join(os.tmpdir(), 'a-')) });
  assert.equal(s.scenes.filter((x) => x.kind === 'hop')[1].result, 'unobserved');
  assert.ok(s.term.some((l) => l.spans.some((sp) => sp[1] === '-- resumed at B --')));
});

test('readRun: landed page comes from Kane finalState, not the recorded guess', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'story-mis-'));
  const ev = [
    { type: 'race_start', from: 'A', to: 'C' },
    { type: 'plan', on: 'A', anchor: 'c' },
    { type: 'hop_passed', on: 'A', anchor: 'c', landed: 'C', kane: { finalState: { url: 'https://en.wikipedia.org/wiki/Other_page', page_heading: 'Other page' } } },
    { type: 'race_end', reached: true, path: ['A', 'C'], hops: 1, refuted: 0, credits: 1 },
  ];
  writeFileSync(path.join(dir, 'events.ndjson'), `${ev.map((e) => JSON.stringify(e)).join('\n')}\n`);
  const run = readRun(dir);
  assert.equal(run.steps[0].res.landed, 'Other page');
  assert.equal(run.end.reached, false);
  assert.equal(readHonesty(dir), null, 'no certificate: honesty scene skipped');
  writeFileSync(path.join(dir, 'certificate.json'), JSON.stringify({ proven: false, author: { verdict: 'failed' } }));
  assert.equal(readHonesty(dir).bad.res.claimed, 'C');
});

test('readRun: hop_inconclusive is a retry marker on the same step, not a step of its own', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'story-retry-'));
  const ev = [
    { type: 'race_start', from: 'A', to: 'B' },
    { type: 'plan', on: 'A', anchor: 'B', why: 'w' },
    { type: 'hop_inconclusive', on: 'A', anchor: 'B', kane: { oneLiner: 'clicked a look-alike' } },
    { type: 'hop_passed', on: 'A', anchor: 'B', landed: 'B', kane: { finalState: { landed_url: 'https://en.wikipedia.org/wiki/B' } } },
    { type: 'race_end', reached: true, path: ['A', 'B'], hops: 1, refuted: 0, credits: 2 },
  ];
  writeFileSync(path.join(dir, 'events.ndjson'), `${ev.map((e) => JSON.stringify(e)).join('\n')}\n`);
  const run = readRun(dir);
  assert.equal(run.steps.length, 1);
  assert.equal(run.steps[0].plan.why, 'w');
  assert.equal(run.steps[0].retry.kane.oneLiner, 'clicked a look-alike');
});

test('buildStory: echo beat, planted-bug gate scene, and --no-cert', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'story-echo-'));
  const fsOk = (t) => ({ finalState: { landed_url: `https://en.wikipedia.org/wiki/${t}` } });
  const ev = [
    { type: 'race_start', from: 'A', to: 'C' },
    { type: 'plan', on: 'A', anchor: 'bugs' },
    { type: 'hop_refuted', on: 'A', anchor: 'bugs', kane: { oneLiner: 'no' } },
    { type: 'plan', on: 'A', anchor: 'B' },
    { type: 'hop_passed', on: 'A', anchor: 'B', landed: 'B', kane: fsOk('B') },
    { type: 'plan', on: 'B', anchor: 'bugs' },
    { type: 'hop_passed', on: 'B', anchor: 'bugs', landed: 'C', kane: fsOk('C') },
    { type: 'race_end', reached: true, path: ['A', 'B', 'C'], hops: 2, refuted: 1, credits: 3 },
  ];
  writeFileSync(path.join(dir, 'events.ndjson'), `${ev.map((e) => JSON.stringify(e)).join('\n')}\n`);
  writeFileSync(path.join(dir, 'certificate.json'), JSON.stringify({ proven: true, author: { verdict: 'passed' }, replay: { exitCode: 0 } }));
  const assets = mkdtempSync(path.join(os.tmpdir(), 'a-'));
  const selftestFile = path.join(assets, 'selftest.ndjson');
  writeFileSync(selftestFile, [{ kind: 'mutant', planted: 'drop last hop', gateExit: 2, verdict: 'refuted', kane: 'only one path entry' }, { kind: 'real', gateExit: 0, verdict: 'passed' }].map((e) => JSON.stringify(e)).join('\n'));
  const s = buildStory({ runDir: dir, gateFile: '/nonexistent', assets, selftestFile, noCert: true });
  assert.equal(s.scenes.some((x) => x.kind === 'certify'), false, '--no-cert ignores certificate.json');
  const gate = s.scenes.find((x) => x.kind === 'gate');
  assert.equal(gate.tests[0].kind, 'mutant');
  assert.ok(s.captions.some((c) => c.text.includes('planted a bug')));
  assert.ok(s.captions.some((c) => c.text.startsWith('Same words, different page')));
  assert.ok(s.meta.total <= 195);
});
