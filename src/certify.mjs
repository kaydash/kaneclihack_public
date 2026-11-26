// Certify a finished race: Kane re-walks the whole route as one test, saves it as a
// _test.md, then replays it deterministically (no LLM, no heal). Green twice = proven.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, rmSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { KANE_BIN, parseNdjson, runKane, evidencePath } from './kane.mjs';
import { wikiUrl, observedLanding, sameTitle } from './race.mjs';

/**
 * The href Kane really clicked in a hop, read from the network log in its evidence pack
 * (the second Wikipedia document request). This survives redirects: the agent said "mathematics",
 * Kane clicked "Greek mathematics" (/wiki/Greek_mathematics), which redirects elsewhere.
 */
export function clickedHref(hop) {
  const pack = hop.kane?.evidence;
  if (!pack || !existsSync(pack)) return null;
  const dir = mkdtempSync(path.join(tmpdir(), 'har-'));
  try {
    execFileSync('unzip', ['-qo', pack, 'tests/*/logs/0-network.har', '-d', dir]);
    const t = readdirSync(path.join(dir, 'tests'))[0];
    const har = JSON.parse(readFileSync(path.join(dir, 'tests', t, 'logs', '0-network.har'), 'utf8'));
    const docs = har.log.entries.map((e) => e.request.url).filter((u) => /^https:\/\/en\.wikipedia\.org\/wiki\/[^:]+$/.test(u.split('#')[0]));
    return docs[1] ? new URL(docs[1]).pathname : null;
  } catch { return null; } finally { rmSync(dir, { recursive: true, force: true }); }
}

export function routeObjective(race, hrefOf = clickedHref) {
  // No Kane assertions: in our runs Kane's assert step compared against unfilled placeholders three times,
  // while "store" was always right. Kane clicks by exact href and stores where it ended; we judge.
  const steps = race.hops.map((h, i) => {
    const href = hrefOf(h) || new URL(h.landedUrl || wikiUrl(h.landed)).pathname;
    return `${i + 1}) in the main article text click the link whose href is ${href} (its text contains "${h.anchor.replace(/"/g, "'")}")`;
  });
  return [
    `Go to ${wikiUrl(race.from)}.`,
    `Without using search or typing URLs, do these steps in order: ${steps.join('; ')}.`,
    "After the last click, store the current page URL as 'final_url'.",
  ].join(' ');
}

export const testName = (race) => `route-${slug(race.from)}-to-${slug(race.to)}`.slice(0, 80);
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function replay(file) {
  const args = ['testmd', 'run', file, '--agent', '--headless', '--no-adaptive-heal', '--timeout', '900'];
  return new Promise((resolve) => {
    const child = spawn(KANE_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => resolve({ exitCode: null, status: null, error: e.message }));
    child.on('close', (code) => {
      const done = parseNdjson(out).events.findLast((e) => e.type === 'test_md_done') || null;
      resolve({ exitCode: code, status: done?.overall_status ?? null, durationS: done?.duration_s ?? null, shareUrl: done?.share_url ?? null, evidence: evidencePath(err), done });
    });
  });
}

/** Returns { author, replay, testFile, finalTitle, proven }. */
export async function certify(race, { cwd = process.cwd() } = {}) {
  const name = testName(race);
  // Start clean: a previous failed authoring of the same route must not be replayed or merged.
  rmSync(path.join(cwd, '.testmuai', 'tests', `${name}_test.md`), { force: true });
  rmSync(path.join(cwd, '.testmuai', 'tests', `output-${name}`), { recursive: true, force: true });
  const objective = routeObjective(race);
  const author = await runKane(objective, { timeoutS: 300 + race.hops.length * 90, maxSteps: 6 + race.hops.length * 4, extraArgs: ['--name', name] });
  const end = observedLanding(author.finalState, race.from);
  const landedOnTarget = Boolean(end && sameTitle(end.title, race.to));
  const testFile = path.join('.testmuai', 'tests', `${name}_test.md`);
  const rep = author.verdict === 'passed' && landedOnTarget && existsSync(path.join(cwd, testFile)) ? await replay(testFile) : null;
  return { name, testFile, objective, author, finalTitle: end?.title ?? null, landedOnTarget, replay: rep, proven: author.verdict === 'passed' && landedOnTarget && rep?.exitCode === 0 };
}
