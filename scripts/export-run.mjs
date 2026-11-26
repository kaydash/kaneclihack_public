#!/usr/bin/env node
// Publish a run into docs/kane-runs/<name>/ for judges: events, reports, certificate, and the
// real-browser screenshots from each Kane evidence pack. Sealed .evidence packs are NOT copied
// (they embed the account e-mail); local paths are reduced to file names.
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, copyFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';

const [runDir, name] = process.argv.slice(2);
if (!runDir) { console.error('usage: export-run.mjs <runDir> [name]'); process.exit(2); }
const race = JSON.parse(readFileSync(path.join(runDir, 'race.json'), 'utf8'));
const slug = name || `${race.from}-to-${race.to}`.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const out = path.join('docs', 'kane-runs', slug);
rmSync(out, { recursive: true, force: true });
mkdirSync(path.join(out, 'shots'), { recursive: true });

const redact = (s) => s.replace(/"(\/[^"]*?\/)([^"/]+\.evidence)"/g, '"$2"').replace(/\/home\/[^/"]+\//g, '~/');

/** Last step screenshot of a pack (landed page, or the page where the hop failed). */
function shotFrom(pack, dest) {
  if (!pack || !existsSync(pack)) return null;
  const tmp = path.join(tmpdir(), `ev-${Date.now()}-${Math.round(Math.random() * 1e6)}`);
  mkdirSync(tmp);
  try {
    execFileSync('unzip', ['-qo', pack, 'tests/*/steps/*/screenshot.jpg', '-d', tmp]);
    const testDir = readdirSync(path.join(tmp, 'tests'))[0];
    const steps = readdirSync(path.join(tmp, 'tests', testDir, 'steps')).sort((a, b) => Number(a.split('-')[0]) - Number(b.split('-')[0]));
    copyFileSync(path.join(tmp, 'tests', testDir, 'steps', steps.at(-1), 'screenshot.jpg'), dest);
    return path.basename(dest);
  } catch { return null; } finally { rmSync(tmp, { recursive: true, force: true }); }
}

const shots = [];
race.hops.forEach((h, i) => shots.push(shotFrom(h.kane.evidence, path.join(out, 'shots', `hop-${i + 1}-pass.jpg`))));
race.refuted.forEach((r, i) => shots.push(shotFrom(r.evidence, path.join(out, 'shots', `refuted-${i + 1}.jpg`))));
for (const f of ['events.ndjson', 'race.json', 'report.md', 'report.html', 'certificate.json']) {
  const p = path.join(runDir, f);
  if (existsSync(p)) writeFileSync(path.join(out, f), redact(readFileSync(p, 'utf8')));
}
console.log(`exported ${out} (${shots.filter(Boolean).length} screenshots)`);
