#!/usr/bin/env node
// Synthesize the narration in story.json with edge-tts (cached by text+voice+rate).
// Usage: node video/tts.mjs [--story video/out/story.json] [--out video/out/tts] [--rate -3%]
// Writes <out>/manifest.json: { "<sceneKey>": { file, dur, cues: [{start,end,text}], text } }
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSrt } from './narration.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const VOICE = 'en-US-AndrewMultilingualNeural';
const flag = (args, name, dflt) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : dflt; };

function findBin(name, envVar, fallbacks) {
  if (process.env[envVar]) return process.env[envVar];
  try { return execFileSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim(); } catch { /* not on PATH */ }
  return fallbacks.find((f) => existsSync(f)) || name;
}
const EDGE = findBin('edge-tts', 'EDGE_TTS', [path.join(os.homedir(), '.local', 'opt', 'edge-tts', 'bin', 'edge-tts')]);
const FFPROBE = findBin('ffprobe', 'FFPROBE', [path.join(os.homedir(), '.local', 'bin', 'ffprobe')]);

const run = (bin, args) => new Promise((resolve, reject) => {
  execFile(bin, args, { maxBuffer: 1 << 24 }, (err, stdout, stderr) => (err ? reject(new Error(`${path.basename(bin)} failed: ${stderr || err.message}`)) : resolve(stdout)));
});

async function synth(item, dir, rate) {
  const hash = createHash('sha1').update(`${VOICE}|${rate}|${item.text}`).digest('hex').slice(0, 16);
  const mp3 = path.join(dir, `${hash}.mp3`);
  const srt = path.join(dir, `${hash}.srt`);
  if (!existsSync(mp3) || !existsSync(srt)) {
    let lastErr;
    for (let i = 0; i < 3; i += 1) { // the service occasionally drops a connection
      try { await run(EDGE, ['-v', VOICE, `--rate=${rate}`, '-t', item.text, '--write-media', mp3, '--write-subtitles', srt]); lastErr = null; break; } catch (e) { lastErr = e; }
    }
    if (lastErr) throw lastErr;
  }
  const dur = Number((await run(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp3])).trim());
  return { file: path.relative(HERE, mp3).split(path.sep).join('/'), dur, cues: parseSrt(readFileSync(srt, 'utf8')), text: item.text, sentences: item.sentences, reveal: item.reveal ?? null, marks: item.marks ?? null };
}

async function main(argv) {
  const args = argv.slice(2);
  const storyPath = path.resolve(flag(args, '--story', path.join(HERE, 'out', 'story.json')));
  const dir = path.resolve(flag(args, '--out', path.join(HERE, 'out', 'tts')));
  const rate = flag(args, '--rate', '-3%');
  const story = JSON.parse(readFileSync(storyPath, 'utf8'));
  if (!story.narration?.length) { console.error('story.json has no narration; run build-story first'); return 2; }
  mkdirSync(dir, { recursive: true });
  const manifest = {};
  const queue = [...story.narration];
  const worker = async () => { for (let it = queue.shift(); it; it = queue.shift()) manifest[it.key] = await synth(it, dir, rate); };
  await Promise.all([worker(), worker(), worker()]);
  const out = path.join(dir, 'manifest.json');
  writeFileSync(out, `${JSON.stringify({ voice: VOICE, rate, items: manifest }, null, 2)}\n`);
  const total = Object.values(manifest).reduce((a, m) => a + m.dur, 0);
  console.log(`tts: ${Object.keys(manifest).length} clips, ${total.toFixed(1)} s of speech -> ${out}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv).then((c) => { process.exitCode = c; }, (e) => { console.error(e.message); process.exitCode = 1; });
