// Pure logic for scripts/snapshot.mjs (no I/O, no browser). The URL guard and the run folder
// naming are shared with the persona playtest (playtest-lib.mjs).
import { inflateSync } from 'node:zlib';
import { parseTarget as parsePlaytestTarget, runDirName } from './playtest-lib.mjs';

/**
 * Preview (`pr-N-outpost.<account>.workers.dev`), localhost, and the dev staging Worker
 * (`dev-outpost.<account>.workers.dev`, label `dev`). Production and anything else: null.
 * @returns {{ origin: string, label: string } | null}
 */
export function parseTarget(input) {
  const t = parsePlaytestTarget(input);
  if (t) return t;
  let url;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password || url.search || url.hash) {
    return null;
  }
  if (url.pathname !== '/' && url.pathname !== '') return null;
  if (!/^dev-outpost\.[a-z0-9-]+\.workers\.dev$/.test(url.hostname)) return null;
  return { origin: url.origin, label: 'dev' };
}

/** Same Chromium build as the playtest's @playwright/mcp (its playwright dependency). */
export const PLAYWRIGHT_PACKAGE = 'playwright@1.66.0-alpha-2026-11-18';

/** One folder per viewport: neon-art-critique picks the shots per sub folder. */
export const VIEWPORTS = Object.freeze([
  Object.freeze({ name: 'phone', width: 390, height: 844, device: 'iPhone 13' }),
  Object.freeze({ name: 'pc', width: 1280, height: 800, device: null }),
]);

/** @returns {{ url: string, sha: string | null } | null} null = usage error. */
export function parseSnapshotArgs(argv) {
  const [url, sha, ...rest] = argv;
  if (!url || rest.length > 0) return null;
  return { url, sha: sha || null };
}

/** `pr-7-snap-20261127-101500` for a Preview target. */
export function snapshotDirName(label, date) {
  const base = runDirName(label, date); // pr-7-20261127-101500
  return base.replace(/^(.+?)-(\d{8}-\d{6})$/, '$1-snap-$2');
}

/** `01-first.png`, `02-selected.png`: name order is the picking order. */
export function shotName(index, kind) {
  return `${String(index).padStart(2, '0')}-${kind}.png`;
}

/** Click points (fractions of the viewport) swept from the center out to find a module. */
export function sweepPoints(cols = 7, rows = 5) {
  const pts = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) pts.push({ x: (c + 0.5) / cols, y: 0.25 + (0.6 * (r + 0.5)) / rows });
  }
  const d = (p) => (p.x - 0.5) ** 2 + (p.y - 0.55) ** 2;
  return pts.sort((a, b) => d(a) - d(b));
}

/** Run metadata saved as run.json. */
export function snapshotRunInfo({ url, startedAt, sha }) {
  return { url, startedAt: startedAt.toISOString(), sha: sha ?? null, kind: 'snapshot' };
}

/** The same page with the `?perf` HUD on (its scene draw count is read from `data-scene-draws`). */
export function perfUrl(origin) {
  return `${origin}/?perf`;
}

/**
 * Decodes an 8-bit non-interlaced PNG (grey, RGB, grey+alpha or RGBA: what Chromium's
 * screenshots are). Returns the raw pixels, `channels` bytes per pixel. Throws on anything else.
 * @returns {{ width: number, height: number, channels: number, data: Uint8Array }}
 */
export function decodePng(buf) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (buf.length < 8 || sig.some((b, i) => buf[i] !== b)) throw new Error('PNG 서명이 아니다');
  let off = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    const body = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body[8];
      const color = body[9];
      const interlace = body[12];
      channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[color] ?? 0;
      if (depth !== 8 || !channels || interlace !== 0) {
        throw new Error(`지원하지 않는 PNG(depth ${depth}, color ${color}, interlace ${interlace})`);
      }
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (!width || !height) throw new Error('IHDR가 없다');
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) throw new Error('PNG 데이터가 짧다');
  const out = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[row + x - channels] : 0;
      const b = y > 0 ? out[row - stride + x] : 0;
      const c = x >= channels && y > 0 ? out[row - stride + x - channels] : 0;
      let pred = 0;
      if (filter === 1) pred = a;
      else if (filter === 2) pred = b;
      else if (filter === 3) pred = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`알 수 없는 PNG 필터 ${filter}`);
      out[row + x] = (raw[src + x] + pred) & 0xff;
    }
  }
  return { width, height, channels, data: out };
}

/** Share of pixels (0..1) that have the single most common colour (alpha ignored). */
export function dominantColorShare(img) {
  const { data, channels } = img;
  const n = data.length / channels;
  if (n === 0) return 1;
  const counts = new Map();
  let best = 0;
  for (let i = 0; i < data.length; i += channels) {
    const key = channels >= 3 ? (data[i] << 16) | (data[i + 1] << 8) | data[i + 2] : data[i];
    const c = (counts.get(key) ?? 0) + 1;
    counts.set(key, c);
    if (c > best) best = c;
  }
  return best / n;
}

/**
 * A canvas-only shot counts as blank when one colour covers this share of it. A rendered base has
 * sky, ground, modules and light on them; a cleared or dead canvas is one colour.
 */
export const BLANK_SHARE = 0.98;

/**
 * Problems with the render, in Korean, one per line; empty = the canvas rendered.
 * @param {{ hasCanvas: boolean, hasContext: boolean, contextLost: boolean, pageErrors: string[], blankShare: number | null }} r
 */
export function renderProblems(r) {
  const out = [];
  if (!r.hasCanvas) out.push('canvas가 없다');
  else if (!r.hasContext) out.push('WebGL 컨텍스트가 없다');
  else if (r.contextLost) out.push('WebGL 컨텍스트를 잃었다(isContextLost)');
  for (const e of r.pageErrors) out.push(`페이지 오류: ${String(e).split('\n')[0].slice(0, 200)}`);
  if (r.hasCanvas && r.blankShare !== null && r.blankShare >= BLANK_SHARE) {
    out.push(`캔버스가 단색이다(한 색이 ${(r.blankShare * 100).toFixed(1)}%)`);
  }
  return out;
}

/** Parses the HUD's `data-scene-draws` value; null when missing or not a whole number. */
export function parseSceneDraws(attr) {
  if (attr === null || attr === undefined || !/^\d+$/.test(String(attr).trim())) return null;
  return Number(String(attr).trim());
}

/**
 * Fallback for builds without `data-scene-draws`: the open HUD's `57 draws` line (scene only; the
 * post passes are on their own `+N post` line). null when the line is not there (HUD folded).
 */
export function sceneDrawsFromHudText(text) {
  const m = /^(\d+) draws$/m.exec(text ?? '');
  return m ? Number(m[1]) : null;
}

/**
 * The draw call gate: a problem line when the scene's draw calls (post-processing excluded) are
 * over the limit or could not be read; null when within it.
 */
export function drawCallProblem(draws, limit) {
  if (draws === null) return '장면 드로우콜을 읽지 못했다(?perf의 data-scene-draws)';
  if (draws > limit) {
    return `장면 드로우콜 ${draws} > 상한 ${limit}. 이유를 PR 본문에 적고 scripts/snapshot.mjs 상단 상수를 조정한다`;
  }
  return null;
}
