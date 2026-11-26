#!/usr/bin/env node
// Record video/player.html playing a story.json into an H.264 mp4.
// Usage: node video/record.mjs [--story video/out/story.json] [--out video/out/hopproof-demo.mp4]
//                              [--mode frames|video] [--fps 15] [--workers 3]
//   frames : (default) deterministic seek + screenshot per frame, rendered in parallel segments,
//            piped to ffmpeg. Exact timing regardless of machine load.
//   video  : Playwright recordVideo in real time, then ffmpeg to mp4. Simpler, but the
//            recorder drops/lags frames under CPU load, so timing can drift by seconds.
import { createServer } from 'node:http';
import { execSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** ffmpeg: $FFMPEG, then PATH, then ~/.local/bin/ffmpeg. */
function findFfmpeg() {
  if (process.env.FFMPEG) return process.env.FFMPEG;
  try { return execSync('command -v ffmpeg', { encoding: 'utf8', shell: '/bin/sh', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not on PATH */ }
  const local = path.join(os.homedir(), '.local', 'bin', 'ffmpeg');
  return existsSync(local) ? local : 'ffmpeg';
}
const FFMPEG = findFfmpeg();
const flag = (args, name, dflt) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : dflt; };

async function loadPlaywright() {
  const root = process.env.PLAYWRIGHT_ROOT || path.join(execSync('npm root -g', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), 'playwright');
  return import(pathToFileURL(path.join(root, 'index.mjs')).href);
}

const TYPES = { '.html': 'text/html', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.css': 'text/css', '.js': 'text/javascript' };

/** Serve video/ over http so fetch() works (file:// blocks it). */
function serve(root) {
  const server = createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '');
    const f = path.resolve(root, rel);
    if (!f.startsWith(root) || !existsSync(f) || statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
    res.end(readFileSync(f));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** Start ffmpeg; returns { proc, done }. */
function ffmpeg(args) {
  const proc = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((resolve, reject) => proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`)))));
  return { proc, done };
}

const X264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'stillimage', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30', '-movflags', '+faststart', '-an'];

async function recordRealtime(browser, url, total, out, tmp) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: tmp, size: { width: 1920, height: 1080 } } });
  const page = await ctx.newPage();
  const t0 = Date.now();
  await page.goto(`${url}&autoplay=0`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
  const offset = (Date.now() - t0) / 1000;
  await page.evaluate(() => window.__play());
  await page.waitForFunction(() => window.__done === true, null, { timeout: (total + 60) * 1000, polling: 500 });
  await page.waitForTimeout(500);
  const video = page.video();
  await ctx.close();
  const webm = await video.path();
  await ffmpeg(['-ss', offset.toFixed(2), '-i', webm, '-t', String(total), ...X264, out]).done;
}

/** Render frames [from, to) of the story into one mp4 segment via CDP screenshots. */
async function renderSegment(browser, url, fps, from, to, out) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await page.goto(`${url}&paused=1`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
  const cdp = await page.context().newCDPSession(page);
  const { proc, done } = ffmpeg(['-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-', ...X264, out]);
  for (let i = from; i < to; i += 1) {
    await page.evaluate((t) => window.__seek(t), i / fps);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 90, optimizeForSpeed: true });
    if (!proc.stdin.write(Buffer.from(data, 'base64'))) await new Promise((r) => proc.stdin.once('drain', r));
    if ((i - from) % (fps * 20) === 0) console.log(`  segment ${path.basename(out)}: frame ${i - from}/${to - from}`);
  }
  proc.stdin.end();
  await done;
  await page.close();
}

/** Deterministic render: split the timeline across workers, then concat the segments losslessly. */
async function recordFrames(browser, url, total, out, fps, workers, tmp) {
  const n = Math.ceil(total * fps);
  const chunk = Math.ceil(n / workers);
  const segs = [];
  const jobs = [];
  for (let w = 0; w < workers && w * chunk < n; w += 1) {
    const seg = path.join(tmp, `seg${w}.mp4`);
    segs.push(seg);
    jobs.push(renderSegment(browser, url, fps, w * chunk, Math.min(n, (w + 1) * chunk), seg));
  }
  await Promise.all(jobs);
  const list = path.join(tmp, 'list.txt');
  writeFileSync(list, segs.map((f) => `file '${f}'`).join('\n'));
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', out]).done;
}

/** Place each narration clip at its scene time and mux as AAC; video stream is copied. */
export function muxArgs(silent, audio, total, out, root = HERE) {
  const inputs = audio.flatMap((a) => ['-i', path.resolve(root, a.file)]);
  const chains = audio.map((a, i) => `[${i + 1}:a]aresample=48000,adelay=${Math.round(a.t * 1000)}:all=1[a${i}]`);
  const mix = `${audio.map((_, i) => `[a${i}]`).join('')}amix=inputs=${audio.length}:duration=longest:normalize=0,apad[aout]`;
  return ['-i', silent, ...inputs, '-filter_complex', [...chains, mix].join(';'), '-map', '0:v', '-map', '[aout]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-t', String(total), '-movflags', '+faststart', out];
}

async function main(argv) {
  const args = argv.slice(2);
  const storyPath = path.resolve(flag(args, '--story', path.join(HERE, 'out', 'story.json')));
  const out = path.resolve(flag(args, '--out', path.join(HERE, 'out', 'hopproof-demo.mp4')));
  const mode = flag(args, '--mode', 'frames');
  const workers = Number(flag(args, '--workers', 3));
  const fps = Number(flag(args, '--fps', 15));
  if (!existsSync(storyPath)) { console.error(`no story at ${storyPath}; run node video/build-story.mjs <runDir> first`); return 2; }
  const storyRel = path.relative(HERE, storyPath).split(path.sep).join('/');
  if (storyRel.startsWith('..')) { console.error('story.json must live under video/'); return 2; }
  const story = JSON.parse(readFileSync(storyPath, 'utf8'));
  const total = story.meta.total;
  const audio = story.audio || [];
  mkdirSync(path.dirname(out), { recursive: true });
  // Per-run scratch dir, so two renders at once cannot delete each other's segments.
  mkdirSync(path.join(HERE, 'out'), { recursive: true });
  const tmp = mkdtempSync(path.join(HERE, 'out', '.rec-'));
  const server = await serve(HERE);
  const url = `http://127.0.0.1:${server.address().port}/player.html?story=${encodeURIComponent(storyRel)}`;
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ args: ['--force-color-profile=srgb', '--hide-scrollbars'] });
  console.log(`recording ${total}s (${mode}) -> ${out}`);
  const videoOut = audio.length ? path.join(tmp, 'silent.mp4') : out;
  try {
    if (mode === 'frames') await recordFrames(browser, url, total, videoOut, fps, workers, tmp);
    else await recordRealtime(browser, url, total, videoOut, tmp);
    if (audio.length) {
      console.log(`muxing ${audio.length} narration clips (AAC)`);
      await ffmpeg(muxArgs(videoOut, audio, total, out)).done;
    }
  } finally {
    await browser.close();
    server.close();
    rmSync(tmp, { recursive: true, force: true });
  }
  console.log(`done: ${out}`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv).then((c) => { process.exitCode = c; }, (e) => { console.error(e); process.exitCode = 1; });
