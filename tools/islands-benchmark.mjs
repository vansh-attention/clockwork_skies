#!/usr/bin/env node
/**
 * Islands benchmark: does loading more islands make the game lag or stall?
 *
 * Runs the built game on this machine's own graphics card (headless Chromium, not the SwiftShader software renderer the
 * browser tests use) with one island and then with more, and compares them view by view:
 *   load      the first seconds, while the copies are made a slice at a time (worst gap between frames)
 *   title     the title view orbiting the archipelago
 *   street    walking at the spawn street
 *   seaward   standing at the home island's edge looking straight at a copy
 *   visit     the overview flown to a copy, whose people and pets are made on the way (worst gap during the flight)
 * The title, street and seaward views are sampled once the resolution control has settled; load and visit are
 * sampled from their first frame, since what they test is the loading itself.
 * Each view reports frames a second, frame time (median and 95th percentile), the share of late frames, the longest gap
 * between two frames, the graphics card's own time per frame where the browser reports it, and the drawing width (the
 * resolution control lowers it under load). It fails (exit code 1) when the extra islands cost more than the budgets
 * below allow. Runs with one island and with more alternate, and each round's pair is compared, so the laptop warming
 * up or slowing down between rounds weighs on both sides alike; each judgement is the median over rounds.
 *
 * Start a preview of the built game first, then run it:
 *   npm run build:space
 *   npm run preview:space -- --port 4173
 *   npm run bench:islands -- --islands=5
 * Options: --url=http://127.0.0.1:4173/ --islands=5 --seconds=6 --rounds=3 --angle=d3d11 (Windows; or default)
 *   --resolution=fixed keeps the resolution control off (compare GPU time like with like); the default leaves it on,
 *   as players have it, and then also checks that the frames stay smooth and the picture is not made much narrower.
 */
import { chromium } from "@playwright/test";

const args = new Map(process.argv.slice(2).map((arg) => { const [key, value = "true"] = arg.replace(/^--/, "").split("=", 2); return [key, value]; }));
const base = args.get("url") ?? "http://127.0.0.1:4173/";
const islands = Math.max(2, Math.min(9, Number(args.get("islands") ?? 5)));
const seconds = Math.max(2, Number(args.get("seconds") ?? 6));
const rounds = Math.max(1, Number(args.get("rounds") ?? 3));
const angle = args.get("angle") ?? (process.platform === "win32" ? "d3d11" : "default");
const fixed = args.get("resolution") === "fixed";

/**
 * What "no lag" means here. Times are milliseconds.
 * - extraGpuMs: the most the extra islands may add to any view's median GPU time, over the same view with one island.
 * - lateMs, smooth, extraLate: a frame is late past lateMs (a sixty-a-second frame that missed its turn). A view is
 *   smooth while fewer than `smooth` of its frames are late (one in twenty, where the resolution control steps in;
 *   see city/resolution.ts). With the resolution control on, a view with the extra islands must be smooth, or have
 *   no more than `extraLate` more of its frames late than with one island. The share is used rather than the
 *   95th-percentile frame, which at sixty frames a second can only read 16.7 or 33.3 ms and flips between them on a
 *   change of a frame or two in a hundred.
 * - worstGapMs: no gap between two frames longer than this while copies load or while a copy's people are made,
 *   once the page has drawn its first second: a dropped frame or two at 60 Hz, never a visible stall. Two dropped
 *   frames make a 50 ms gap, give or take the clock's jitter; three make 67 ms.
 * - softer: the resolution control may not have to draw any view more than this much narrower than with one island.
 * - sliceP90Ms / sliceMs: nine loading slices in ten must fit the loader's own budget a frame (archipelago.ts, 3 ms),
 *   and none may take half a frame (the first copy of something runs code for the first time and pays for it once:
 *   a copy's first two people take 3 to 6 ms where every later pair takes under one).
 */
const BUDGET = { extraGpuMs: 2.5, lateMs: 17.5, smooth: 0.05, extraLate: 0.03, worstGapMs: 55, softer: 0.1, sliceP90Ms: 3, sliceMs: 8 };

const launch = () => chromium.launch({
  headless: true,
  args: ["--enable-gpu", "--ignore-gpu-blocklist", ...(angle === "default" ? [] : [`--use-angle=${angle}`])],
});

/**
 * In the page: every frame's time and gap, with the drawing width and the GPU time, from the very first frame. The
 * scene's diagnostics are read only every tenth frame (they allocate, and garbage collection is part of what is
 * measured); the GPU reading lags a few frames anyway.
 */
const PROBE = () => {
  const probe = { frames: [] };
  window.__islandsProbe = probe;
  let last = 0;
  let count = 0;
  let gpu = -1, width = 0, loaded = 0;
  const raf = window.requestAnimationFrame.bind(window);
  const tick = (t) => {
    if (count % 10 === 0 || loaded === 0) {
      const d = window.__CLOCKWORK_CITY__?.();
      const canvas = document.querySelector("canvas");
      if (d && canvas) { gpu = d.gpuMs ?? -1; width = canvas.width; loaded = d.islands ? d.islands.loaded : 1; }
    }
    if (loaded > 0) probe.frames.push([t, last ? t - last : 0, gpu, width, loaded]);
    count += 1;
    last = t;
    raf(tick);
  };
  raf(tick);
};

const quantile = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : null);
const round1 = (value) => (value === null || value === undefined ? null : Math.round(value * 10) / 10);
const percent = (share) => `${round1(share * 100)}%`;

/** Frames `[time, gap, gpuMs, width, islandsLoaded]` summed up. */
function summarise(frames) {
  const gaps = frames.map((f) => f[1]).filter((g) => g > 0).sort((a, b) => a - b);
  const widths = frames.map((f) => f[3]).filter((w) => w > 0);
  const gpu = frames.map((f) => f[2]).filter((g) => g > 0).sort((a, b) => a - b);
  const span = frames.length > 1 ? (frames.at(-1)[0] - frames[0][0]) / 1000 : 0;
  return {
    fps: span > 0 ? Math.round((frames.length - 1) / span) : 0,
    p50: round1(quantile(gaps, 0.5)), p95: round1(quantile(gaps, 0.95)), worstGap: round1(gaps.at(-1) ?? null),
    late: gaps.length ? gaps.filter((gap) => gap > BUDGET.lateMs).length / gaps.length : 0,
    gpu: round1(quantile(gpu, 0.5)), width: widths.length ? Math.min(...widths) : 0,
  };
}

/**
 * Wait until the resolution control has left the drawing width alone for `steadyMs` since `since` (the moment the view
 * began, in the page's clock), at most `maxMs`. Each steady view is sampled settled, so the two runs compare pictures,
 * not how far each happened to have got through its adjustments; that takes longer than the control's own reaction
 * (resolution.ts: a two-second warm-up, then two decisions in a row).
 */
async function settle(page, since, steadyMs = 4000, maxMs = 20_000) {
  await page.waitForFunction(({ since: from, steady }) => {
    const frames = window.__islandsProbe.frames;
    const last = frames.at(-1);
    if (!last) return false;
    let i = frames.length - 1;
    while (i > 0 && frames[i - 1][3] === last[3] && frames[i - 1][0] >= from) i -= 1;
    return last[0] - Math.max(from, frames[i][0]) >= steady;
  }, { since, steady: steadyMs }, { timeout: maxMs, polling: 250 }).catch(() => {});
}
const pageNow = (page) => page.evaluate(() => performance.now());
const frameCount = (page) => page.evaluate(() => window.__islandsProbe.frames.length);
const framesFrom = (page, from) => page.evaluate((index) => window.__islandsProbe.frames.slice(index), from);
async function sample(page, ms) {
  const from = await frameCount(page);
  await page.waitForTimeout(ms);
  return summarise(await framesFrom(page, from));
}

/** One run of every view with `count` islands in a fresh browser. */
async function run(count) {
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1.25 });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    await page.addInitScript(PROBE);
    await page.goto(`${base}?debug=1&islands=${count}${fixed ? "&resolution=fixed" : ""}`, { waitUntil: "load" });
    await page.waitForFunction(() => (window.__CLOCKWORK_CITY__?.().calls ?? 0) > 0, null, { timeout: 120_000 });
    const gpuName = await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      const info = gl?.getExtension("WEBGL_debug_renderer_info");
      return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "unknown";
    });
    // Load: from the 20th frame (the first frames compile shaders, with one island or many) until a second after the
    // last copy is shown.
    await page.waitForFunction(() => { const i = window.__CLOCKWORK_CITY__().islands; return i && i.loaded === i.planned && i.pending === 0; }, null, { timeout: 60_000 });
    await page.waitForTimeout(1000);
    const all = await framesFrom(page, 0);
    const shownAt = all.findIndex((f) => f[4] === count);
    const load = summarise(all.slice(20, Math.max(shownAt, 20) + 60));
    const loader = await page.evaluate(() => window.__CLOCKWORK_CITY__().islands);
    const views = { load };
    await settle(page, all[Math.max(shownAt, 0)]?.[0] ?? 0);
    views.title = await sample(page, seconds * 1000);
    await page.getByRole("button", { name: /TAKE A WALK/ }).click();
    await page.waitForFunction(() => window.__CLOCKWORK_CITY__().mode === "play");
    await page.waitForTimeout(1000);
    await settle(page, await pageNow(page));
    views.street = await sample(page, seconds * 1000);
    // At the home island's edge, looking straight out at where the first copy is (open sea with one island).
    const bearing = 0.45;
    await page.evaluate((b) => {
      window.__CLOCKWORK_COURIER__.teleportTo(Math.sin(b) * 150, -Math.cos(b) * 150);
      window.__CLOCKWORK_COURIER__.lookAlong(b);
    }, bearing);
    await page.waitForTimeout(1000);
    await settle(page, await pageNow(page));
    views.seaward = await sample(page, seconds * 1000);
    await page.getByRole("button", { name: /VIEW THE ISLAND/ }).click();
    await page.waitForFunction(() => window.__CLOCKWORK_CITY__().mode === "explore");
    await page.waitForTimeout(2500);
    // Visit: fly the overview to the first copy (home again with one island); its people are made on the way.
    const from = await frameCount(page);
    await page.evaluate((index) => window.__CLOCKWORK_ISLANDS__.focus(index), count > 1 ? 1 : 0);
    await page.waitForTimeout(seconds * 1000);
    views.visit = summarise(await framesFrom(page, from));
    const islandsAfterVisit = await page.evaluate(() => window.__CLOCKWORK_CITY__().islands);
    return {
      count, gpuName, views, loader, peopled: islandsAfterVisit.peopled, errors,
      longestSliceMs: islandsAfterVisit.longestSliceMs, slowestSlice: islandsAfterVisit.slowestSlice, sliceP90Ms: islandsAfterVisit.sliceP90Ms,
    };
  } finally {
    await browser.close();
  }
}

const VIEWS = ["load", "title", "street", "seaward", "visit"];
const median = (values) => {
  const sorted = values.filter((v) => v !== null && v !== undefined).sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;
};
/** Rounds combined: medians (a stall or a slow round counts when it happens in most rounds), and the narrowest width. */
function combine(runs, view) {
  const list = runs.map((r) => r.views[view]);
  return {
    fps: median(list.map((v) => v.fps)), p50: median(list.map((v) => v.p50)), p95: median(list.map((v) => v.p95)),
    late: median(list.map((v) => v.late)),
    worstGap: median(list.map((v) => v.worstGap)), gpu: median(list.map((v) => v.gpu)),
    width: Math.min(...list.map((v) => v.width)),
  };
}

const results = new Map([[1, []], [islands, []]]);
for (let r = 0; r < rounds; r += 1) {
  for (const count of [1, islands]) {
    console.log(`round ${r + 1} of ${rounds}: ${count} island${count === 1 ? "" : "s"}`);
    results.get(count).push(await run(count));
  }
}
const one = Object.fromEntries(VIEWS.map((view) => [view, combine(results.get(1), view)]));
const many = Object.fromEntries(VIEWS.map((view) => [view, combine(results.get(islands), view)]));
const gpuName = results.get(islands)[0].gpuName;

const rows = [];
for (const view of VIEWS) for (const [count, stats] of [[1, one[view]], [islands, many[view]]]) {
  rows.push({ view, islands: count, fps: stats.fps, "p50 ms": stats.p50, "p95 ms": stats.p95, "late %": round1(stats.late * 100), "worst gap ms": stats.worstGap, "GPU ms": stats.gpu, width: stats.width });
}
console.log(`\nGraphics: ${gpuName}\nRounds: ${rounds}, ${seconds} s a view, 1920x1080 at pixel ratio 1.25, resolution control ${fixed ? "off" : "on"}\n`);
console.table(rows);

const failures = [];
if (/swiftshader/i.test(gpuName)) failures.push("ran on the SwiftShader software renderer, not a graphics card: these numbers say nothing about lag");
/** A view with the extra islands against one island, round by round (each pair ran back to back): the median. */
const paired = (view, compare) => median(results.get(islands).map((run, r) => compare(results.get(1)[r].views[view], run.views[view])));
for (const view of ["load", "title", "street", "seaward", "visit"]) {
  const a = one[view], b = many[view];
  const gpu = paired(view, (x, y) => (x.gpu === null || y.gpu === null ? null : y.gpu - x.gpu));
  if (gpu !== null && gpu > BUDGET.extraGpuMs) failures.push(`${view}: GPU time ${a.gpu} ms -> ${b.gpu} ms (${round1(gpu)} ms more, median of rounds), over the ${BUDGET.extraGpuMs} ms allowed`);
  // Without the resolution control, late frames say how near this machine runs to its limit, not what players see.
  if (fixed) continue;
  const late = paired(view, (x, y) => y.late - x.late);
  if (b.late >= BUDGET.smooth && late > BUDGET.extraLate) failures.push(`${view}: ${percent(b.late)} of frames late against ${percent(a.late)} with one island (median of rounds), over ${percent(BUDGET.extraLate)} more`);
  // While copies load, the resolution control is still warming up: the width is the starting one either way.
  if (view === "load") continue;
  const width = paired(view, (x, y) => (x.width > 0 ? y.width / x.width : null));
  if (width !== null && width < 1 - BUDGET.softer) failures.push(`${view}: drawn ${percent(1 - width)} narrower than with one island (median of rounds; resolution lowered under load)`);
}
for (const view of ["load", "visit"]) {
  if (many[view].worstGap > BUDGET.worstGapMs) failures.push(`${view}: a ${many[view].worstGap} ms gap between frames in most rounds, over ${BUDGET.worstGapMs} ms`);
}
for (const runResult of results.get(islands)) {
  if (runResult.loader.loaded !== islands) failures.push(`only ${runResult.loader.loaded} of ${islands} islands were shown`);
  if (runResult.peopled < 1) failures.push("the visited copy's people were never made");
}
// A slice slow in most rounds is the loader's own doing; one slow round alone is the machine (a pause mid-slice).
const slices = results.get(islands).map((r) => ({ ms: r.longestSliceMs, label: r.slowestSlice, p90: r.sliceP90Ms }));
const steadySlice = [...slices].sort((x, y) => x.ms - y.ms)[Math.floor(slices.length / 2)];
const sliceP90 = median(slices.map((slice) => slice.p90));
if (sliceP90 !== null && sliceP90 > BUDGET.sliceP90Ms) failures.push(`nine loading slices in ten took up to ${round1(sliceP90)} ms (median of rounds), over the loader's ${BUDGET.sliceP90Ms} ms a frame`);
if (steadySlice.ms > BUDGET.sliceMs) failures.push(`the slowest loading slice took ${round1(steadySlice.ms)} ms or more in most rounds (${steadySlice.label}), over ${BUDGET.sliceMs} ms`);
for (const runResult of [...results.get(1), ...results.get(islands)]) {
  for (const error of runResult.errors) failures.push(`page error with ${runResult.count} island(s): ${error}`);
}
console.log(`Loading slices in each round, 90th percentile and slowest: ${slices.map((slice) => `${round1(slice.p90)} / ${round1(slice.ms)} ms (${slice.label})`).join(", ")}; budgets ${BUDGET.sliceP90Ms} / ${BUDGET.sliceMs} ms`);
if (failures.length) {
  console.log(`\nFAIL (${failures.length})`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
} else {
  const smoothness = fixed ? "" : `; every view stays smooth (under ${percent(BUDGET.smooth)} of frames late) or within ${percent(BUDGET.extraLate)} of one island, and none is drawn more than ${percent(BUDGET.softer)} narrower`;
  console.log(`\nPASS: ${islands} islands add at most ${BUDGET.extraGpuMs} ms of GPU time to any view${smoothness}; no gap over ${BUDGET.worstGapMs} ms while they load or while a copy's people are made.`);
}
