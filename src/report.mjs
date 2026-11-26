// Render a race (race.json) as a markdown certificate and a static HTML page.
import { observedLanding, sameTitle } from './race.mjs';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const link = (url, text) => (url ? `[${text}](${url})` : text);
// Drift: the click worked but opened something other than the agent expected. Unknown expectation is not drift.
const isDrift = (h) => Boolean(h.expect) && String(h.expect).toLowerCase() !== String(h.landed).toLowerCase();


/** Re-derive landings and "reached" from Kane's recorded state; the stored claim is not trusted. */
export function asObserved(race) {
  let mismatches = 0;
  const hops = race.hops.map((h) => {
    const seen = h.kane?.finalState ? observedLanding(h.kane.finalState, h.on) : null;
    if (!seen) return h;
    if (!sameTitle(seen.title, h.landed)) mismatches += 1;
    return { ...h, landed: seen.title };
  });
  const last = hops.at(-1);
  return { ...race, hops, reached: last ? sameTitle(last.landed, race.to) : false, mismatches };
}

export function toMarkdown(raw, cert) {
  const race = asObserved(raw);
  const lines = [
    `# ${race.from} -> ${race.to}`,
    '',
    `Result: **${race.reached ? 'REACHED' : 'NOT REACHED'}** in ${race.hops.length} hops. Kane refuted ${race.refuted.length} hallucinated link(s).`,
    `Kane credits: ${race.credits}. Planner cost: $${race.plannerUsd}.`,
  ];
  if (race.mismatches) lines.push(`**Warning:** ${race.mismatches} hop(s) in this run were recorded differently from what Kane observed (recorded by an older version). Landings below are Kane's observations.`);
  if (cert) lines.push(`Route certificate: ${cert.proven ? '**PROVEN** (authored green, then replayed green with no LLM and no heal)' : '**NOT PROVEN**'}${cert.testFile ? ` - \`${cert.testFile}\`` : ''}`);
  lines.push('', '## Path walked by Kane', '', '| # | On page | Agent clicked | Agent expected | Landed on | Kane run |', '|---|---|---|---|---|---|');
  race.hops.forEach((h, i) => lines.push(`| ${i + 1} | ${h.on} | "${h.anchor}" | ${String(h.expect || '-').replace(/\|/g, '/').replace(/\n/g, ' ')} | ${h.landed}${isDrift(h) ? ' **(drift)**' : ''} | ${link(h.kane.testUrl, `${h.kane.durationS ?? '?'}s`)} |`));
  lines.push('', '## Hallucinations Kane caught', '');
  if (!race.refuted.length) lines.push('None. Every link the agent named existed.');
  else {
    lines.push('| On page | Agent claimed a link to | Kane said | Code | Run |', '|---|---|---|---|---|');
    for (const r of race.refuted) lines.push(`| ${r.on} | "${r.anchor}" | ${String(r.reason).replace(/\|/g, '/').replace(/\n/g, ' ')} | ${r.resultCode ?? ''} | ${link(r.testUrl, 'run')} |`);
  }
  return `${lines.join('\n')}\n`;
}

export function toHtml(raw, cert) {
  const race = asObserved(raw);
  const hops = race.hops.map((h, i) => `<li class="hop"><span class="n">${i + 1}</span> <b>${esc(h.on)}</b> &rarr; clicked <q>${esc(h.anchor)}</q>, expected <i>${esc(h.expect || '-')}</i> &rarr; ${isDrift(h) ? '<span class="drift">drift</span> ' : ''}landed on <b>${esc(h.landed)}</b>${h.kane.testUrl ? ` <a href="${esc(h.kane.testUrl)}">Kane run</a>` : ''}</li>`).join('\n');
  const refs = race.refuted.map((r) => `<li class="refuted"><b>${esc(r.on)}</b>: agent claimed <q>${esc(r.anchor)}</q>. Kane: ${esc(r.reason)}${r.testUrl ? ` <a href="${esc(r.testUrl)}">run</a>` : ''}</li>`).join('\n');
  const drifts = race.hops.filter(isDrift).length;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>hopproof: ${esc(race.from)} to ${esc(race.to)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;color:#111}h1{font-size:1.6rem}.badge{display:inline-block;padding:.2rem .6rem;border-radius:4px;color:#fff;background:${race.reached ? '#1a7f37' : '#b42318'}}.n{display:inline-block;width:1.6rem;text-align:center;background:#eee;border-radius:3px}li{margin:.4rem 0}.refuted{color:#b42318}.drift{padding:0 .3rem;border-radius:3px;background:#fff1c2;color:#7a4d00}ul{padding-left:1rem;list-style:none}</style></head>
<body><h1 id="title">${esc(race.from)} &rarr; ${esc(race.to)}</h1>
<p><span class="badge" id="status">${race.reached ? 'REACHED' : 'NOT REACHED'}</span> <span id="hop-count">${race.hops.length} hops</span>, <span id="refuted-count">${race.refuted.length} hallucinations caught</span>, <span id="drift-count">${drifts} ${drifts === 1 ? 'drift' : 'drifts'}</span>${cert ? `, route <b id="cert">${cert.proven ? 'PROVEN' : 'NOT PROVEN'}</b>` : ''}</p>
<h2>Path walked by Kane</h2><ul id="path">${hops}</ul>
<h2>Hallucinations Kane caught</h2><ul id="refuted">${refs || '<li>None</li>'}</ul>
<p>Kane credits ${race.credits}. Planner cost $${race.plannerUsd}.</p></body></html>\n`;
}
