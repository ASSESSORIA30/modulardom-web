#!/usr/bin/env node
/*
  Builds the tour as short-GOP video for the WebCodecs engine (src/lib/scrolltour/source-video.ts).

  Why video: the same pictures as the AVIF frames, but decoded by the device's hardware video
  decoder in a few milliseconds each instead of tens of milliseconds on the CPU. That is what lets
  the sharp frame be on screen while the camera moves, not only once it has stopped.

  How it is cut for scrubbing:
    · every GOP frames is a key frame (default 8), no B-frames: any frame is at most GOP-1 decodes
      from a key frame, forwards or backwards, and decode order is display order;
    · the stream is stored without a container: each frame's bytes one after another, in files of
      SEGMENT frames, and a manifest with every frame's size. The browser needs no demuxer;
    · H.264 frames are stored length-prefixed (AVCC) with the SPS/PPS in the manifest, the form
      every WebCodecs implementation accepts; VP9 frames are stored as they are.

  Reads   media/tour.json (the same clips, in the same order, as scripts/build-tour.mjs)
  Writes  public/tourv/<variant>/<nnn>.bin and public/tourv/manifest.json
  Usage   node scripts/build-tour-video.mjs [variant …]      (no arguments: every variant)

  The sources are never modified. Needs ffmpeg with libx264 and libvpx-vp9.
*/
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'tourv');
const cfg = JSON.parse(readFileSync(path.join(ROOT, 'media', 'tour.json'), 'utf8'));
const GOP = 8;
const SEGMENT = 16; // frames per file: two GOPs, about 2 MB at 1440p, so the first sharp frame is one small request away
const SRC = { w: 3838, h: 2160 };
const SHARP = 'unsharp=3:3:0.3:3:3:0'; // the same touch of acutance the AVIF frames get, luma only

/* name: [codec, width, height, crf, portrait] — portrait is cut round the focus track, like the sm frames */
const VARIANTS = {
  'h264-1080': ['h264', 1920, 1080, 17, false],
  'h264-1440': ['h264', 2560, 1440, 17, false],
  'h264-2160': ['h264', 3840, 2160, 19, false],
  'h264-p2160': ['h264', 1216, 2160, 17, true],
  'vp9-1440': ['vp9', 2560, 1440, 22, false],
  'vp9-p2160': ['vp9', 1216, 2160, 22, true],
};

const clips = cfg.clips.map((c) => ({ ...c, file: path.join(ROOT, c.source), n: c.to - c.from + 1 }));
const count = clips.reduce((s, c) => s + c.n, 0);
const focusAt = (frame) => {
  const k = cfg.focus;
  if (frame <= k[0][0]) return k[0][1];
  for (let i = 1; i < k.length; i++) {
    if (frame <= k[i][0]) return k[i - 1][1] + ((k[i][1] - k[i - 1][1]) * (frame - k[i - 1][0])) / (k[i][0] - k[i - 1][0]);
  }
  return k[k.length - 1][1];
};

/** the filter that turns one clip into its part of the tour at w × h */
function filterFor(clip, offset, w, h, portrait) {
  // real timestamps (one frame every 1/fps s): the encoders' rate control depends on them
  const pick = `select='between(n,${clip.from},${clip.to})',setpts=N/(${cfg.fps}*TB)`;
  if (!portrait) return `${pick},scale=${w}:${h}:flags=lanczos,${SHARP}`;
  // the same moving crop as the sm frames: full height, x following the focus track
  const cropW = Math.round((SRC.h * w) / h);
  let expr = String(Math.round(focusAt(offset + clip.n - 1) * SRC.w - cropW / 2));
  for (let i = cfg.focus.length - 1; i > 0; i--) {
    const [f0] = cfg.focus[i - 1];
    const [f1] = cfg.focus[i];
    const a = Math.max(f0, offset) - offset;
    const b = Math.min(f1, offset + clip.n - 1) - offset;
    if (b < a) continue;
    const xa = focusAt(offset + a) * SRC.w - cropW / 2;
    const xb = focusAt(offset + b) * SRC.w - cropW / 2;
    expr = `if(lte(n\\,${b})\\,${xa.toFixed(1)}+(${(xb - xa).toFixed(1)})*(n-${a})/${Math.max(1, b - a)}\\,${expr})`;
  }
  return `${pick},crop=${cropW}:${SRC.h}:min(max(${expr}\\,0)\\,${SRC.w - cropW}):0,scale=${w}:${h}:flags=lanczos,${SHARP}`;
}

const run = (args) =>
  new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: ['ignore', 'inherit', 'inherit'] });
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}`))));
  });

/** Annex B → the NAL units of the stream, in order */
function nals(buf) {
  const out = [];
  let i = 0;
  let start = -1;
  while (i + 3 <= buf.length) {
    const three = buf[i] === 0 && buf[i + 1] === 0 && buf[i + 2] === 1;
    if (three) {
      if (start >= 0) out.push(buf.subarray(start, buf[i - 1] === 0 ? i - 1 : i));
      start = i + 3;
      i += 3;
    } else i++;
  }
  if (start >= 0) out.push(buf.subarray(start));
  return out;
}

/** an H.264 elementary stream → one length-prefixed sample per picture, plus the avcC record */
function packH264(file) {
  const units = nals(readFileSync(file));
  let sps = null;
  let pps = null;
  const samples = [];
  let cur = [];
  for (const u of units) {
    const type = u[0] & 31;
    if (type === 7) sps ??= Buffer.from(u);
    else if (type === 8) pps ??= Buffer.from(u);
    else if (type === 1 || type === 5) {
      // one slice per picture is how x264 is asked to write it (slices=1), so a slice ends a sample
      const len = Buffer.alloc(4);
      len.writeUInt32BE(u.length);
      cur.push(len, u);
      samples.push(Buffer.concat(cur));
      cur = [];
    }
    // SEI, AUD and repeated parameter sets are not needed inside the samples
  }
  if (!sps || !pps) throw new Error('no SPS/PPS in the H.264 stream');
  const avcC = Buffer.concat([
    Buffer.from([1, sps[1], sps[2], sps[3], 0xff, 0xe1, sps.length >> 8, sps.length & 255]), sps,
    Buffer.from([1, pps.length >> 8, pps.length & 255]), pps,
  ]);
  const hex = (n) => n.toString(16).padStart(2, '0');
  return { samples, codec: `avc1.${hex(sps[1])}${hex(sps[2])}${hex(sps[3])}`, description: avcC.toString('base64') };
}

/** an IVF file → its frames */
function packIvf(file) {
  const buf = readFileSync(file);
  const samples = [];
  for (let o = buf.readUInt16LE(6); o + 12 <= buf.length; ) {
    const size = buf.readUInt32LE(o);
    samples.push(buf.subarray(o + 12, o + 12 + size));
    o += 12 + size;
  }
  return samples;
}

async function build(name) {
  const [codec, w, h, crf, portrait] = VARIANTS[name];
  const dir = path.join(OUT, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const tmp = path.join(OUT, `.${name}.${codec === 'h264' ? 'h264' : 'ivf'}`);
  // every clip through its own filter, then one after another into a single encode
  const inputs = clips.flatMap((c) => ['-i', c.file]);
  let offset = 0;
  const chains = clips.map((c, i) => {
    const f = `[${i}:v]${filterFor(c, offset, w, h, portrait)},format=yuv420p[v${i}]`;
    offset += c.n;
    return f;
  });
  const graph = `${chains.join(';')};${clips.map((_, i) => `[v${i}]`).join('')}concat=n=${clips.length}:v=1:a=0[out]`;
  const enc =
    codec === 'h264'
      ? ['-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-g', String(GOP), '-keyint_min', String(GOP), '-bf', '0', '-sc_threshold', '0',
          '-x264-params', 'slices=1:repeat-headers=1:colorprim=bt709:transfer=bt709:colormatrix=bt709', '-pix_fmt', 'yuv420p', '-f', 'h264']
      : ['-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(crf), '-g', String(GOP), '-keyint_min', String(GOP), '-lag-in-frames', '0', '-auto-alt-ref', '0',
          '-row-mt', '1', '-cpu-used', '3', '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-f', 'ivf'];
  const t0 = Date.now();
  await run([...inputs, '-filter_complex', graph, '-map', '[out]', '-r', String(cfg.fps), ...enc, tmp]);
  const packed = codec === 'h264' ? packH264(tmp) : { samples: packIvf(tmp), codec: 'vp09.00.51.08', description: null };
  rmSync(tmp);
  if (packed.samples.length !== count) throw new Error(`${name}: ${packed.samples.length} frames, expected ${count}`);
  let bytes = 0;
  for (let s = 0; s * SEGMENT < count; s++) {
    const part = Buffer.concat(packed.samples.slice(s * SEGMENT, (s + 1) * SEGMENT));
    bytes += part.length;
    writeFileSync(path.join(dir, `${String(s).padStart(3, '0')}.bin`), part);
  }
  console.log(`${name}: ${count} frames, ${(bytes / 1e6).toFixed(1)} MB, ${Math.round(bytes / count / 1024)} KB/frame, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  return { codec: packed.codec, description: packed.description, w, h, portrait, sizes: packed.samples.map((s) => s.length) };
}

const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(VARIANTS);
mkdirSync(OUT, { recursive: true });
const manifestFile = path.join(OUT, 'manifest.json');
const manifest = existsSync(manifestFile) ? JSON.parse(readFileSync(manifestFile, 'utf8')) : { variants: {} };
Object.assign(manifest, { count, fps: cfg.fps, gop: GOP, segment: SEGMENT });
for (const name of wanted) {
  if (!VARIANTS[name]) throw new Error(`unknown variant ${name}`);
  manifest.variants[name] = await build(name);
  writeFileSync(manifestFile, JSON.stringify(manifest));
}
console.log(`manifest: ${(statSync(manifestFile).size / 1024).toFixed(0)} KB`);
