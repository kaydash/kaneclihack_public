// The planner is a coding agent (Claude Code headless) that has never seen the page.
// It plans from memory, so it can hallucinate links. Kane is its eyes and hands.
import { spawn } from 'node:child_process';

export const PLANNER_MODEL = process.env.HOPPROOF_MODEL || 'claude-sonnet-5-5';

export function buildPrompt({ current, target, path, refuted }) {
  const refutedHere = refuted.filter((r) => r.on === current);
  const lines = [
    'You are playing a Wikipedia speedrun: reach the target article by clicking links inside article bodies.',
    `Current article: "${current}"`,
    `Target article: "${target}"`,
    `Path so far: ${path.join(' -> ')}`,
    'You cannot see the page. A browser agent (Kane CLI) will click the link you name and report what really happened.',
  ];
  if (refutedHere.length) {
    lines.push('Kane already proved these links are NOT clickable on the current page. Do not repeat them:');
    for (const r of refutedHere) lines.push(`- "${r.anchor}": ${r.reason}`);
  }
  lines.push(
    'Pick the single link on the current page most likely to get closer to the target.',
    'Prefer broad hub articles (countries, centuries, fields) when the target is far. If the target itself is likely linked, pick it.',
    'Answer with JSON only, no prose, exactly this shape:',
    '{"anchor":"visible link text on the current page","expect":"title of the article it opens","why":"one short sentence","route":["the rest of the path you expect, ending at the target"]}',
  );
  return lines.join('\n');
}

/** Extract the first JSON object from model text (tolerates code fences). */
export function parsePlan(text) {
  const s = String(text);
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error(`planner returned no JSON: ${s.slice(0, 200)}`);
  const plan = JSON.parse(s.slice(start, end + 1));
  if (!plan.anchor || typeof plan.anchor !== 'string') throw new Error('planner JSON has no "anchor"');
  return { anchor: plan.anchor.trim(), expect: String(plan.expect || plan.anchor).trim(), why: String(plan.why || ''), route: Array.isArray(plan.route) ? plan.route.map(String) : [] };
}

function claude(prompt) {
  const args = ['-p', '--output-format', 'json', '--model', PLANNER_MODEL, '--setting-sources', '', '--strict-mcp-config', '--disable-slash-commands', '--tools', ''];
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.CLAUDE_BIN || 'claude', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`claude exited ${code}: ${err.slice(-300)}`));
      try {
        const j = JSON.parse(out);
        resolve({ text: j.result ?? '', costUsd: j.total_cost_usd ?? 0 });
      } catch (e) { reject(new Error(`claude output not JSON: ${out.slice(0, 200)}`)); }
    });
    child.stdin.end(prompt);
  });
}

/** Ask the planner for the next hop. One retry if the JSON is malformed. */
export async function planNextHop(state, ask = claude) {
  const prompt = buildPrompt(state);
  let last;
  for (let i = 0; i < 2; i += 1) {
    const { text, costUsd } = await ask(i ? `${prompt}\nYour last answer was not valid JSON. JSON only.` : prompt);
    try { return { ...parsePlan(text), costUsd }; } catch (e) { last = e; }
  }
  throw last;
}
