// Narration scripts for the demo video: one short spoken paragraph per scene,
// written from the same scene data the captions use (no new facts).
// Each script is { sentences, reveal? }: `reveal` is the index of the sentence that
// should line up with the on-screen result (hop PASS/FAIL, certify verdict, ...).

const q = (s) => `"${s}"`;
const NUM = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const say = (n) => (Number.isInteger(n) && n >= 0 && n < NUM.length ? NUM[n] : String(n));
const ord = (n) => ['zeroth', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'][n] || `${n}th`;
const PASS_LINES = [
  (a, l) => [`Next, the agent picks ${q(a)}.`, `Kane lands on ${l}.`],
  (a, l) => [`Then ${q(a)}.`, `Pass, Kane is on ${l}.`],
  (a, l) => [`Now ${q(a)}.`, `Kane confirms it: ${l}.`],
];

function hopScript(s, i, scenes) {
  const prev = scenes.slice(0, i).filter((x) => x.kind === 'hop');
  const afterFail = prev.at(-1)?.result === 'fail';
  const fails = prev.filter((x) => x.result === 'fail').length;
  if (s.result === 'fail') {
    if (!fails) return { sentences: [`On ${s.on}, the agent asks for ${q(s.anchor)}.`, 'Kane walks the page, and fails the hop.', 'The agent invented that link.', "Kane proved it isn't there, and that evidence goes back to the agent."], reveal: 1 };
    return { sentences: [`On ${s.on}, the agent tries ${q(s.anchor)}.`, 'Kane fails this hop too, and the failure report goes back to the agent.'], reveal: 1 };
  }
  if (s.result === 'unobserved') return { sentences: [`The agent picks ${q(s.anchor)}.`, "Kane passes it, but doesn't report where it landed, so the race does not advance on the agent's guess."], reveal: 1 };
  if (s.result === 'infra') return { sentences: [`The agent picks ${q(s.anchor)}.`, "Kane could not run this hop. That is not the agent's fault, so it retries."], reveal: 1 };
  if (s.mismatch) return { sentences: [`The agent picks ${q(s.anchor)}.`, `Kane clicked it, but the page it reached is ${s.landed}, not ${s.claimed}.`], reveal: 1 };
  if (s.echoFrom) return { sentences: [`On ${s.on}, the agent tries the same words again: ${q(s.anchor)}.`, `This time the link exists, and Kane lands on ${s.landed}.`, 'Same words, different page.', 'Only a real browser can tell.'], reveal: 1 };
  if (!prev.length) return { sentences: ['The agent has never seen these pages.', `From memory, it picks ${q(s.anchor)}.`, `Kane clicks it in a real Chrome browser, and lands on ${s.landed}.`], reveal: 2 };
  if (afterFail) return { sentences: [`With Kane's evidence in hand, the agent re-plans and picks ${q(s.anchor)}.`, `Kane lands on ${s.landed}.`], reveal: 1 };
  return { sentences: PASS_LINES[prev.length % PASS_LINES.length](s.anchor, s.landed), reveal: 1 };
}

function certifyScript(s) {
  const out = [`Then Kane re-walks the whole route as one test${s.authorOk ? ', and saves it as a test file' : ''}.`];
  if (s.authorOk) out.push('It replays that file with no model and no self-healing.');
  if (s.attempt) out.push(`This was the ${ord(s.attempt)} attempt.`, "The earlier ones failed on Kane-side issues, by Kane's own triage.");
  out.push(s.proven ? 'Green twice, so the route is proven.' : 'It did not pass, so the route is not proven, and we show that.');
  return { sentences: out, reveal: out.length - 1 };
}

function gateScript(s) {
  const mutant = s.tests.find((g) => g.kind === 'mutant');
  const real = s.tests.find((g) => g.kind === 'real');
  const out = ['We built this with Claude Code.', "A Stop hook runs Kane on our own report page before the agent is allowed to say it's done."];
  if (mutant && mutant.verdict !== 'passed') out.push('To test the hook, we planted a bug in the report.', 'Kane caught it, and the hook blocked the agent from stopping.');
  if (real?.verdict === 'passed') out.push('With the real renderer, Kane passes the page.');
  return { sentences: out, marks: mutant ? [2, 3, out.length - 1] : null };
}

const SCRIPTS = {
  title: () => ({ sentences: ['hopproof.', 'The agent plans from memory, and Kane CLI walks every hop in a real browser.'] }),
  problem: () => ({ sentences: ["Agents can't check their own work.", "Ask a model for a Wikipedia path, and it will confidently name links that don't exist."] }),
  hop: hopScript,
  raceEnd: (s) => {
    const n = s.path.length - 1;
    const caught = s.refutedAnchors.length;
    if (!s.reached) return { sentences: [`The race stopped before the target, after ${say(n)} hops.`, 'Every hop was still checked by Kane in a real browser.'] };
    return { sentences: [`Reached ${s.path.at(-1)} in ${say(n)} hops${caught ? `, with ${say(caught)} invented link caught on the way` : ''}.`, 'Every hop was clicked by Kane in a real browser.'] };
  },
  certify: certifyScript,
  gate: gateScript,
  honesty: (s) => ({ sentences: ["Our first version trusted the agent's guess when Kane's key name differed.", `Kane's own evidence showed ${s.seen}, not ${s.claimed}, and certify refused the route.`, 'We fixed our code.'] }),
  numbers: (s) => ({ sentences: [`${say(s.hops)} hops walked by Kane, ${say(s.refuted)} hallucination caught${s.proven ? ', and the route is proven' : ''}.`, 'You can replay this recorded race with no account and no credits.'] }),
  outro: () => ({ sentences: ['hopproof, built with Claude Code and Kane CLI.'] }),
};

/** Narration for every scene, keyed by scene index. */
export function narrationFor(scenes) {
  return scenes.map((s, i) => {
    const fn = SCRIPTS[s.kind];
    const sc = fn ? fn(s, i, scenes) : { sentences: [] };
    const sentences = sc.sentences.map((x) => (x.startsWith('hopproof') ? x : x.charAt(0).toUpperCase() + x.slice(1))); // the name stays lowercase
    return { key: String(i), kind: s.kind, ...sc, sentences, text: sentences.join(' ') };
  }).filter((n) => n.sentences.length);
}

const ts = (h, m, s, ms) => Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;

/** Parse edge-tts SRT into [{ start, end, text }] (seconds). */
export function parseSrt(srt) {
  const cues = [];
  for (const block of String(srt).replace(/\r/g, '').split(/\n\n+/)) {
    const m = /(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)\n([\s\S]+)/.exec(block.trim());
    if (m) cues.push({ start: ts(m[1], m[2], m[3], m[4]), end: ts(m[5], m[6], m[7], m[8]), text: m[9].replace(/\n/g, ' ').trim() });
  }
  return cues;
}

/** Merge consecutive short cues so a caption is never a one-word flash (max ~maxChars). */
export function groupCues(cues, maxChars = 110) {
  const out = [];
  for (const c of cues) {
    const last = out.at(-1);
    if (last && (last.text.length < 40 || c.text.length < 25) && last.text.length + c.text.length + 1 <= maxChars) {
      last.text = `${last.text} ${c.text}`;
      last.end = c.end;
      last.parts.push(c.start);
    } else out.push({ ...c, parts: [c.start] });
  }
  return out;
}
