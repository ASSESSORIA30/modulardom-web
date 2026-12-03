#!/usr/bin/env node
/*
  SkyTop UltraSharp — reusable motion test. Drives a page that runs the engine with the same
  gestures used to approve it, and reports residual motion and scroll → picture lag.

    node testing/residual.mjs <url> [--global=__ultrasharp] [--device=desktop|mobile] [--gpu]

  The page must expose the engine on window[global] (e.g. only when the URL has ?usdebug).
  Gestures: 12 bursts (slow, medium, fast; forwards and backwards), each followed by 1.1 s still.
  Desktop uses wheel events; mobile uses real touch events (the platform's own momentum applies).

  Pass:  "after the scroll stops: 0 stops with residual" — no picture change once the scroll has
  stopped, whenever the exact frame was ready. A single late change (max 1) means the decoder was
  late on that device, not a creeping picture.
  Without --gpu Chromium runs WebGL and decoding in software: numbers are pessimistic.
*/
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const url = process.argv[2];
const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `=${d}`).split('=').slice(1).join('=');
const global = arg('global', '__ultrasharp');
const device = arg('device', 'desktop');
if (!url) {
  console.error('usage: node testing/residual.mjs <url> [--global=__ultrasharp] [--device=desktop|mobile]');
  process.exit(2);
}

const browser = await chromium.launch({ args: process.argv.includes('--gpu') ? ['--ignore-gpu-blocklist'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext(device === 'mobile' ? { ...devices['iPhone 14 Pro'] } : { viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const t0 = Date.now();
await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForFunction((g) => window[g]?.stats?.firstFrameMs > 0, global, { timeout: 90000 });
const firstFrame = Date.now() - t0;
await page.waitForTimeout(3000);
await page.mouse.move(700, 450);
const cdp = device === 'mobile' ? await ctx.newCDPSession(page) : null;
const gesture = async (dy, n) => {
  if (cdp) {
    const y0 = dy > 0 ? 680 : 160;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 190, y: y0 }] });
    for (let i = 1; i <= n; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 190, y: y0 - dy * i }] });
      await page.waitForTimeout(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else
    for (let i = 0; i < n; i++) {
      await page.mouse.wheel(0, dy);
      await page.waitForTimeout(16);
    }
  await page.waitForTimeout(1100);
};
await page.evaluate((g) => window[g].stats.reset?.(), global);
for (const [dy, n] of [[6, 20], [6, 20], [20, 15], [20, 15], [45, 10], [6, 20], [20, 15], [-20, 15], [-6, 20], [-45, 10], [-20, 15], [6, 20]]) await gesture(dy, n);
const r = await page.evaluate((g) => {
  const s = window[g].stats;
  const sh = s.shares();
  return { tier: s.tier, canvas: s.canvas, rest: s.rest, gesture: s.gesture, exact: sh.exact, lag: sh.meanLag, lagMax: s.lagMax, decodeMs: s.decodeMs, memoryMB: s.memoryBytes / 1e6, downloadedMB: s.bytes / 1e6, requests: s.requests, fpsLow: s.fpsLow, firstFrameMs: s.firstFrameMs };
}, global);
const f = (x) => `${x.withResidual}/${x.stops} stops with residual, ${x.frames} changes, max ${x.maxFrames} (${x.maxMs.toFixed(0)} ms)`;
console.log(`${url} · ${device} · size ${r.tier} · canvas ${r.canvas.w}×${r.canvas.h}`);
console.log(`  after the scroll stops: ${f(r.rest)}`);
console.log(`  after the hand stops:   ${f(r.gesture)}${device === 'mobile' ? ' (includes the finger’s native momentum)' : ''}`);
console.log(`  while scrolling: exact frame ${(r.exact * 100).toFixed(0)} % · lag ${r.lag.toFixed(2)} frames (max ${r.lagMax}) · lowest fps ${r.fpsLow.toFixed(0)}`);
console.log(`  decode ${r.decodeMs.toFixed(0)} ms/frame · memory ${r.memoryMB.toFixed(0)} MB · downloaded ${r.downloadedMB.toFixed(1)} MB in ${r.requests} requests`);
console.log(`  first frame ${r.firstFrameMs.toFixed(0)} ms (${firstFrame} ms from navigation) · page errors: ${errors.length ? errors.join(' | ') : 'none'}`);
if (process.argv.includes('--json')) console.log(JSON.stringify({ device, ...r, errors }));
await browser.close();
process.exit(r.rest.maxFrames > 1 || errors.length ? 1 : 0);
