// Render a race (race.json) as a markdown certificate and a static HTML page.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const link = (url, text) => (url ? `[${text}](${url})` : text);

export function toMarkdown(race, cert) {
  const lines = [
    `# ${race.from} -> ${race.to}`,
    '',
    `Result: **${race.reached ? 'REACHED' : 'NOT REACHED'}** in ${race.hops.length} hops. Kane refuted ${race.refuted.length} hallucinated link(s).`,
    `Kane credits: ${race.credits}. Planner cost: $${race.plannerUsd}.`,
  ];
  if (cert) lines.push(`Route certificate: ${cert.proven ? '**PROVEN** (authored green, then replayed green with no LLM and no heal)' : '**NOT PROVEN**'}${cert.testFile ? ` - \`${cert.testFile}\`` : ''}`);
  lines.push('', '## Path walked by Kane', '', '| # | On page | Agent clicked | Landed on | Kane run |', '|---|---|---|---|---|');
  race.hops.forEach((h, i) => lines.push(`| ${i + 1} | ${h.on} | "${h.anchor}" | ${h.landed} | ${link(h.kane.testUrl, `${h.kane.durationS ?? '?'}s`)} |`));
  lines.push('', '## Hallucinations Kane caught', '');
  if (!race.refuted.length) lines.push('None. Every link the agent named existed.');
  else {
    lines.push('| On page | Agent claimed a link to | Kane said | Code | Run |', '|---|---|---|---|---|');
    for (const r of race.refuted) lines.push(`| ${r.on} | "${r.anchor}" | ${String(r.reason).replace(/\|/g, '/').replace(/\n/g, ' ')} | ${r.resultCode ?? ''} | ${link(r.testUrl, 'run')} |`);
  }
  return `${lines.join('\n')}\n`;
}

export function toHtml(race, cert) {
  const hops = race.hops.map((h, i) => `<li class="hop"><span class="n">${i + 1}</span> <b>${esc(h.on)}</b> &rarr; clicked <q>${esc(h.anchor)}</q> &rarr; <b>${esc(h.landed)}</b>${h.kane.testUrl ? ` <a href="${esc(h.kane.testUrl)}">Kane run</a>` : ''}</li>`).join('\n');
  const refs = race.refuted.map((r) => `<li class="refuted"><b>${esc(r.on)}</b>: agent claimed <q>${esc(r.anchor)}</q>. Kane: ${esc(r.reason)}${r.testUrl ? ` <a href="${esc(r.testUrl)}">run</a>` : ''}</li>`).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>hopproof: ${esc(race.from)} to ${esc(race.to)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;color:#111}h1{font-size:1.6rem}.badge{display:inline-block;padding:.2rem .6rem;border-radius:4px;color:#fff;background:${race.reached ? '#1a7f37' : '#b42318'}}.n{display:inline-block;width:1.6rem;text-align:center;background:#eee;border-radius:3px}li{margin:.4rem 0}.refuted{color:#b42318}ul{padding-left:1rem;list-style:none}</style></head>
<body><h1 id="title">${esc(race.from)} &rarr; ${esc(race.to)}</h1>
<p><span class="badge" id="status">${race.reached ? 'REACHED' : 'NOT REACHED'}</span> <span id="hop-count">${race.hops.length} hops</span>, <span id="refuted-count">${race.refuted.length} hallucinations caught</span>${cert ? `, route <b id="cert">${cert.proven ? 'PROVEN' : 'NOT PROVEN'}</b>` : ''}</p>
<h2>Path walked by Kane</h2><ul id="path">${hops}</ul>
<h2>Hallucinations Kane caught</h2><ul id="refuted">${refs || '<li>None</li>'}</ul>
<p>Kane credits ${race.credits}. Planner cost $${race.plannerUsd}.</p></body></html>\n`;
}
