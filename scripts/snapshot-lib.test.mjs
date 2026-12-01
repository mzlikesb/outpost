// Tests for scripts/snapshot-lib.mjs (node:test). No browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import {
  BLANK_SHARE,
  decodePng,
  dominantColorShare,
  drawCallProblem,
  parseSceneDraws,
  perfUrl,
  renderProblems,
  sceneDrawsFromHudText,
  parseSnapshotArgs,
  parseTarget,
  shotName,
  snapshotDirName,
  snapshotRunInfo,
  sweepPoints,
  VIEWPORTS,
} from './snapshot-lib.mjs';

test('URL guard: Preview and localhost pass, production and others are rejected', () => {
  assert.equal(parseTarget('https://pr-64-outpost.mintzzzzz42.workers.dev')?.label, 'pr-64');
  assert.equal(parseTarget('http://localhost:8787')?.label, 'local');
  assert.equal(parseTarget('https://outpost.mintzzzzz42.workers.dev'), null);
  assert.equal(parseTarget('https://example.com'), null);
  assert.equal(parseTarget('nonsense'), null);
});

test('URL guard: dev staging passes as "dev", look-alikes do not', () => {
  assert.deepEqual(parseTarget('https://dev-outpost.mintzzzzz42.workers.dev'), {
    origin: 'https://dev-outpost.mintzzzzz42.workers.dev',
    label: 'dev',
  });
  assert.equal(parseTarget('https://dev-outpost.mintzzzzz42.workers.dev/')?.label, 'dev');
  assert.equal(parseTarget('http://dev-outpost.mintzzzzz42.workers.dev'), null);
  assert.equal(parseTarget('https://dev-outpost.mintzzzzz42.workers.dev/?perf'), null);
  assert.equal(parseTarget('https://dev-outpost.mintzzzzz42.workers.dev/x'), null);
  assert.equal(parseTarget('https://xdev-outpost.mintzzzzz42.workers.dev'), null);
  assert.equal(parseTarget('https://dev-outpost.mintzzzzz42.workers.dev.evil.com'), null);
  assert.equal(parseTarget('https://dev-outpost.mintzzzzz42.workers.dev:8443'), null);
});

test('perf URL adds ?perf to the origin', () => {
  assert.equal(perfUrl('https://pr-1-outpost.a.workers.dev'), 'https://pr-1-outpost.a.workers.dev/?perf');
});

test('args: url and optional sha only', () => {
  assert.deepEqual(parseSnapshotArgs(['u']), { url: 'u', sha: null });
  assert.deepEqual(parseSnapshotArgs(['u', 'abc']), { url: 'u', sha: 'abc' });
  assert.equal(parseSnapshotArgs([]), null);
  assert.equal(parseSnapshotArgs(['u', 'a', 'b']), null);
});

test('result folder name carries -snap-', () => {
  assert.equal(snapshotDirName('pr-64', new Date(2026, 10, 27, 10, 15, 0)), 'pr-64-snap-20261127-101500');
});

test('shot names sort in capture order', () => {
  assert.deepEqual([shotName(1, 'first'), shotName(2, 'selected')], ['01-first.png', '02-selected.png']);
});

test('viewports are the phone and the pc size', () => {
  assert.deepEqual(
    VIEWPORTS.map((v) => [v.name, v.width, v.height]),
    [
      ['phone', 390, 844],
      ['pc', 1280, 800],
    ],
  );
});

test('sweep starts at the center, stays in the viewport', () => {
  const pts = sweepPoints();
  assert.equal(pts.length, 35);
  assert.ok(Math.abs(pts[0].x - 0.5) < 0.1);
  for (const p of pts) assert.ok(p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1);
});

test('run.json records sha and kind', () => {
  const info = snapshotRunInfo({ url: 'u', startedAt: new Date(0), sha: 'abc' });
  assert.equal(info.sha, 'abc');
  assert.equal(info.kind, 'snapshot');
});

// Minimal PNG encoder for the tests: 8-bit, one filter per row.
function png(width, height, channels, pixels, filters = []) {
  const color = { 1: 0, 2: 4, 3: 2, 4: 6 }[channels];
  const chunk = (type, body) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    const tb = Buffer.concat([Buffer.from(type, 'latin1'), body]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(tb) >>> 0);
    return Buffer.concat([len, tb, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = color;
  const stride = width * channels;
  const rows = [];
  for (let y = 0; y < height; y++) {
    const f = filters[y] ?? 0;
    const row = Buffer.alloc(stride + 1);
    row[0] = f;
    for (let x = 0; x < stride; x++) {
      const cur = pixels[y * stride + x];
      const a = x >= channels ? pixels[y * stride + x - channels] : 0;
      const b = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? pixels[(y - 1) * stride + x - channels] : 0;
      let pred = 0;
      if (f === 1) pred = a;
      else if (f === 2) pred = b;
      else if (f === 3) pred = (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      row[x + 1] = (cur - pred) & 0xff;
    }
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function noise(n, seed = 7) {
  const out = new Uint8Array(n);
  let s = seed;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    out[i] = (s >> 16) & 0xff;
  }
  return out;
}

test('decodePng: every row filter round-trips, RGB and RGBA', () => {
  for (const channels of [3, 4]) {
    const w = 6;
    const h = 5;
    const px = noise(w * h * channels, channels);
    const img = decodePng(png(w, h, channels, px, [0, 1, 2, 3, 4]));
    assert.equal(img.width, w);
    assert.equal(img.height, h);
    assert.equal(img.channels, channels);
    assert.deepEqual(Array.from(img.data), Array.from(px));
  }
});

test('decodePng: rejects non-PNG and 16-bit input', () => {
  assert.throws(() => decodePng(Buffer.from('not a png at all')));
  const bad = png(1, 1, 3, new Uint8Array(3));
  bad[8 + 8 + 8] = 16; // IHDR bit depth
  assert.throws(() => decodePng(bad), /지원하지 않는 PNG/);
});

test('dominant colour share: one colour is 1, a noisy image is low', () => {
  const solid = { width: 4, height: 4, channels: 4, data: new Uint8Array(64).fill(20) };
  assert.equal(dominantColorShare(solid), 1);
  const varied = { width: 32, height: 32, channels: 3, data: noise(32 * 32 * 3) };
  assert.ok(dominantColorShare(varied) < 0.05);
  // Alpha does not split a colour.
  const alpha = { width: 2, height: 1, channels: 4, data: new Uint8Array([1, 2, 3, 0, 1, 2, 3, 255]) };
  assert.equal(dominantColorShare(alpha), 1);
});

test('blank threshold: just under passes, at and over is blank', () => {
  const base = { hasCanvas: true, hasContext: true, contextLost: false, pageErrors: [] };
  assert.deepEqual(renderProblems({ ...base, blankShare: BLANK_SHARE - 0.001 }), []);
  assert.equal(renderProblems({ ...base, blankShare: BLANK_SHARE }).length, 1);
  assert.match(renderProblems({ ...base, blankShare: 1 })[0], /단색/);
  assert.deepEqual(renderProblems({ ...base, blankShare: null }), []);
});

test('render problems: canvas, context, lost context and page errors', () => {
  const ok = { hasCanvas: true, hasContext: true, contextLost: false, pageErrors: [], blankShare: 0.3 };
  assert.deepEqual(renderProblems(ok), []);
  assert.deepEqual(renderProblems({ ...ok, hasCanvas: false, hasContext: false, blankShare: null }), ['canvas가 없다']);
  assert.match(renderProblems({ ...ok, hasContext: false })[0], /컨텍스트가 없다/);
  assert.match(renderProblems({ ...ok, contextLost: true })[0], /isContextLost/);
  const errs = renderProblems({ ...ok, pageErrors: ['TypeError: x\n  at y', 'E2'] });
  assert.deepEqual(errs, ['페이지 오류: TypeError: x', '페이지 오류: E2']);
});

test('scene draws attribute: whole numbers only', () => {
  assert.equal(parseSceneDraws('57'), 57);
  assert.equal(parseSceneDraws(' 0 '), 0);
  assert.equal(parseSceneDraws(null), null);
  assert.equal(parseSceneDraws(''), null);
  assert.equal(parseSceneDraws('12.5'), null);
  assert.equal(parseSceneDraws('-1'), null);
  assert.equal(parseSceneDraws('NaN'), null);
});

test('draw call gate: at the limit passes, one over fails, unreadable fails', () => {
  assert.equal(drawCallProblem(99, 100), null);
  assert.equal(drawCallProblem(100, 100), null);
  assert.match(drawCallProblem(101, 100), /101 > 상한 100/);
  assert.match(drawCallProblem(null, 100), /읽지 못했다/);
});

test('HUD text fallback: the scene line only, not the post line', () => {
  assert.equal(sceneDrawsFromHudText('60 fps  interval 16.7 ms\n57 draws\n+6 post\n1200 tris'), 57);
  assert.equal(sceneDrawsFromHudText('60 fps\n48 draws\n900 tris'), 48);
  assert.equal(sceneDrawsFromHudText('60 fps  interval 16.7 ms\nGPU 3.1 ms'), null);
  assert.equal(sceneDrawsFromHudText(null), null);
});
