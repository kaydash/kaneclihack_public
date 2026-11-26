// Certify a finished race: Kane re-walks the whole route as one test, saves it as a
// _test.md, then replays it deterministically (no LLM, no heal). Green twice = proven.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { KANE_BIN, parseNdjson, runKane, evidencePath } from './kane.mjs';
import { wikiUrl } from './race.mjs';

export function routeObjective(race) {
  const clicks = race.hops.map((h, i) => `${i + 1}) in the main article text click the link "${h.anchor.replace(/"/g, "'")}"`);
  return [
    `Go to ${wikiUrl(race.from)}.`,
    `Without using search or typing URLs, follow these links in order: ${clicks.join('; ')}.`,
    `Finally verify the main page heading is "${race.to.replace(/"/g, "'")}".`,
  ].join(' ');
}

export const testName = (race) => `route-${slug(race.from)}-to-${slug(race.to)}`.slice(0, 80);
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function replay(file) {
  const args = ['testmd', 'run', file, '--agent', '--headless', '--no-adaptive-heal', '--timeout', '420'];
  return new Promise((resolve) => {
    const child = spawn(KANE_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => {
      const done = parseNdjson(out).events.findLast((e) => e.type === 'test_md_done') || null;
      resolve({ exitCode: code, status: done?.overall_status ?? null, durationS: done?.duration_s ?? null, shareUrl: done?.share_url ?? null, evidence: evidencePath(err), done });
    });
  });
}

/** Returns { author, replay, testFile, proven }. */
export async function certify(race, { cwd = process.cwd() } = {}) {
  const name = testName(race);
  const author = await runKane(routeObjective(race), { timeoutS: 420, maxSteps: 4 + race.hops.length * 3, env: {}, extraArgs: ['--name', name] });
  const testFile = path.join('.testmuai', 'tests', `${name}_test.md`);
  const rep = author.verdict === 'passed' && existsSync(path.join(cwd, testFile)) ? await replay(testFile) : null;
  return { name, testFile, author, replay: rep, proven: author.verdict === 'passed' && rep?.exitCode === 0 };
}
