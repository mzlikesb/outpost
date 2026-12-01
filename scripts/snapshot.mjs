// Headless screenshots of a Preview for the neon art critique (no persona, no model).
// Usage: node scripts/snapshot.mjs <preview-url> [sha]. Last stdout line is the result folder.
// Playwright is installed outside the repo (no repo dependency): ~/.cache/outpost-snapshot.
// Per viewport it also checks that the scene rendered (a canvas, a live WebGL context, no page
// errors, a canvas that is not one colour) and, after the clean shots, that the scene's draw calls
// under `?perf` (post-processing excluded) are within SCENE_DRAW_CALL_LIMIT. On any problem the
// problems go to stderr, run.json keeps the readings, nothing goes to stdout and it exits 1.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import {
  PLAYWRIGHT_PACKAGE,
  VIEWPORTS,
  decodePng,
  dominantColorShare,
  drawCallProblem,
  parseSceneDraws,
  parseSnapshotArgs,
  parseTarget,
  perfUrl,
  renderProblems,
  sceneDrawsFromHudText,
  shotName,
  snapshotDirName,
  snapshotRunInfo,
  sweepPoints,
} from './snapshot-lib.mjs';

/**
 * Scene draw calls (post-processing passes excluded): the performance budget in AGENTS.md. A PR
 * that goes over writes why in its body and changes this number in the same PR.
 */
const SCENE_DRAW_CALL_LIMIT = 100;

const fail = (msg) => {
  console.error(`snapshot: ${msg}`);
  process.exit(2);
};

const args = parseSnapshotArgs(process.argv.slice(2));
if (!args) fail('usage: scripts/snapshot.mjs <preview-url> [sha]');
const target = parseTarget(args.url);
if (!target)
  fail(
    'production·알 수 없는 URL은 거절한다. Preview(https://pr-N-outpost.<계정>.workers.dev), dev staging, localhost만 쓴다',
  );

const toolDir = process.env.SNAPSHOT_TOOL_DIR ?? join(homedir(), '.cache', 'outpost-snapshot');
if (!existsSync(join(toolDir, 'node_modules', 'playwright'))) {
  mkdirSync(toolDir, { recursive: true });
  const r = spawnSync('npm', ['install', '--no-save', '--prefix', toolDir, PLAYWRIGHT_PACKAGE], { stdio: 'inherit' });
  if (r.status !== 0) fail('playwright 설치에 실패했다');
  const c = spawnSync('npx', ['playwright', 'install', 'chromium'], { cwd: toolDir, stdio: 'inherit' });
  if (c.status !== 0) fail('Chromium 준비에 실패했다');
}
const { chromium, devices } = createRequire(join(toolDir, 'x.js'))('playwright');

const runsDir = process.env.SNAPSHOT_RUNS_DIR ?? join(homedir(), '.local', 'share', 'outpost-playtests');
const runDir = join(runsDir, snapshotDirName(target.label, new Date()));
mkdirSync(runDir, { recursive: true });
const runInfo = snapshotRunInfo({ url: args.url, startedAt: new Date(), sha: args.sha });
const writeRunInfo = (extra) =>
  writeFileSync(join(runDir, 'run.json'), `${JSON.stringify({ ...runInfo, ...extra }, null, 2)}\n`);
writeRunInfo({});

/** Loads a page and waits for the loading overlay to leave (models and the first snapshot are in). */
async function open(page, url) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForSelector('.loading.loading-done', { state: 'attached', timeout: 60_000 }).catch(() => {});
  await page.waitForTimeout(1500);
}

/** Canvas and WebGL context, and a canvas-only shot (every other element hidden) for the one-colour check. */
async function readRender(page) {
  const gl = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    if (!c) return { hasCanvas: false, hasContext: false, contextLost: false };
    // Hands back the context three.js already made when the type matches.
    const ctx = c.getContext('webgl2') ?? c.getContext('webgl');
    return { hasCanvas: true, hasContext: !!ctx, contextLost: ctx ? ctx.isContextLost() : false };
  });
  let blankShare = null;
  if (gl.hasCanvas) {
    const style = await page.addStyleTag({
      content: 'body * { visibility: hidden !important; } canvas { visibility: visible !important; }',
    });
    const shot = await page.screenshot();
    await style.evaluate((n) => n.remove());
    blankShare = dominantColorShare(decodePng(shot));
  }
  return { ...gl, blankShare };
}

/** The highest scene draw count over a few HUD refreshes (the HUD writes twice a second). */
async function readSceneDraws(page) {
  const hud = page.locator('.perf-hud-text');
  await hud.waitFor({ state: 'attached', timeout: 20_000 }).catch(() => {});
  if ((await hud.count()) === 0) return null; // no HUD: unreadable, without waiting on each read
  let best = null;
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(600);
    let draws = parseSceneDraws(await hud.getAttribute('data-scene-draws').catch(() => null));
    if (draws === null) {
      // A build from before the attribute: open the HUD (folded on phones) and read its text.
      const unfold = page.getByRole('button', { name: '펼치기' });
      if (await unfold.count()) await unfold.click().catch(() => {});
      draws = sceneDrawsFromHudText(await hud.textContent().catch(() => null));
    }
    if (draws !== null) best = Math.max(best ?? 0, draws);
  }
  return best;
}

const browser = await chromium.launch();
let shots = 0;
const problems = [];
const checks = {};
try {
  for (const vp of VIEWPORTS) {
    const base = vp.device ? devices[vp.device] : {};
    const ctx = await browser.newContext({ ...base, viewport: { width: vp.width, height: vp.height } });
    const pageErrors = [];
    const newPage = async () => {
      const p = await ctx.newPage();
      p.on('pageerror', (e) => pageErrors.push(e?.message ?? String(e)));
      return p;
    };
    const page = await newPage();
    const dir = join(runDir, vp.name);
    mkdirSync(dir, { recursive: true });
    await open(page, target.origin);
    const render = await readRender(page);
    await page.screenshot({ path: join(dir, shotName(1, 'first')) });
    shots++;

    // Look for a faulty module: tap points from the center out until a warn panel opens.
    let found = false;
    for (const p of sweepPoints()) {
      await page.mouse.click(Math.round(p.x * vp.width), Math.round(p.y * vp.height));
      await page.waitForTimeout(250);
      if (await page.locator('aside.panel .status.warn').count()) {
        found = true;
        break;
      }
    }
    if (found) {
      await page.waitForTimeout(600);
      await page.screenshot({ path: join(dir, shotName(2, 'selected')) });
      shots++;
    } else {
      console.error(`snapshot: ${vp.name}: 고장 모듈을 찾지 못했다(고장이 없거나 클릭이 빗나감). 첫 화면만 남긴다`);
    }

    // Draw calls on a fresh `?perf` page, after the clean shots (the HUD stays out of them).
    const perfPage = await newPage();
    await open(perfPage, perfUrl(target.origin));
    const sceneDraws = await readSceneDraws(perfPage);

    // Page errors from every page of this viewport count (the sweep and the ?perf load too).
    const vpProblems = renderProblems({ ...render, pageErrors });
    const drawProblem = drawCallProblem(sceneDraws, SCENE_DRAW_CALL_LIMIT);
    if (drawProblem) vpProblems.push(drawProblem);
    for (const p of vpProblems) problems.push(`${vp.name}: ${p}`);
    checks[vp.name] = {
      canvas: render.hasCanvas,
      contextLost: render.contextLost,
      pageErrors: pageErrors.length,
      blankShare: render.blankShare === null ? null : Number(render.blankShare.toFixed(4)),
      sceneDraws,
      sceneDrawLimit: SCENE_DRAW_CALL_LIMIT,
    };
    console.error(
      `snapshot: ${vp.name}: 한 색 비율 ${checks[vp.name].blankShare ?? '-'}, 장면 드로우콜 ${sceneDraws ?? '-'}/${SCENE_DRAW_CALL_LIMIT}`,
    );
    await ctx.close();
  }
} finally {
  await browser.close();
}
writeRunInfo({ checks, problems });
if (problems.length > 0) {
  for (const p of problems) console.error(`snapshot: 실패: ${p}`);
  console.error(`snapshot: 결과 폴더(검사 실패): ${runDir}`);
  process.exit(1);
}
if (shots === 0) fail('스크린샷이 없다');
console.log(runDir);
