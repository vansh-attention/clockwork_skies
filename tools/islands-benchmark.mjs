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
 * between two frames, the graphics card's own time per frame where the browser reports it, and the pixel ratio (the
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
 *
 * It is also the one benchmark for frame pacing and movement; like the views, it only reads the ?debug=1 hooks:
 *   --motion   instead of the views, a scripted walk read from the motion probe (window.__CLOCKWORK_MOTION__,
 *              city/motionProbe.ts): stand 2 s, hold W 10 s, W and Shift 8 s, let go 2 s, drag the view round 6 s,
 *              stand 2 s. Each part reports the refresh period, its gaps between frames counted in whole refreshes,
 *              the share on its commonest cadence, the 95th-percentile miss from a whole refresh, late frames, hitches
 *              and stalls, and (walking and running) how evenly she moves on screen from frame to frame. The walk as
 *              a whole reports the worst gap in the 3 s after TAKE A WALK, resolution switches a minute, GPU time
 *              (each pass's too where the probe times them), shader programs built after the walk began, long
 *              animation frames, and what was seen at each stall over 50 ms: the probe's readings, and the scripts
 *              of any long animation frame over it (a React re-render among them).
 *   --headed   the installed Chrome, fullscreen on this screen at its own size and pixel ratio, so frames keep to the
 *              panel's real vertical sync. It takes over the screen while it runs.
 *   --ab="<urlA>|<urlB>"  the views, or --motion, on two addresses in turn (A, B, A, B: --rounds pairs, each run in a
 *              fresh browser), printed as medians side by side: two builds on two ports, or one with other switches.
 *   --trace    with --motion, one more walk apart from the timed rounds, under a Chrome trace saved next to the
 *              report; the frames the trace shows reaching the screen are counted the same way, by presentation time.
 *   --report=<path>  the JSON report; by default artifacts/bench/motion-<date-time>.json for --motion (motion-ab-...
 *              with --ab), and islands-ab-<date-time>.json for the views with --ab; the views alone write one when asked.
 *   --query="a=1&b=2"  switches added to every address (an address's own win); --refresh-hz=144 the panel's rate,
 *              for when the frames cannot tell it (a game drawing on every second refresh looks like a slower panel).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

/** `--key=value`, `--key value` or a bare `--flag`. Only the first "=" splits, so a value may be an address with a query. */
const args = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
  const arg = process.argv[i], next = process.argv[i + 1], at = arg.indexOf("=");
  if (!arg.startsWith("--")) continue;
  if (at > 0) args.set(arg.slice(2, at), arg.slice(at + 1));
  else if (next !== undefined && !next.startsWith("--")) { args.set(arg.slice(2), next); i += 1; }
  else args.set(arg.slice(2), "true");
}
const base = args.get("url") ?? "http://127.0.0.1:4173/";
const islands = Math.max(2, Math.min(9, Number(args.get("islands") ?? 5)));
const seconds = Math.max(2, Number(args.get("seconds") ?? 6));
const rounds = Math.max(1, Number(args.get("rounds") ?? 3));
const angle = args.get("angle") ?? (process.platform === "win32" ? "d3d11" : "default");
const fixed = args.get("resolution") === "fixed";
const flag = (name) => args.has(name) && args.get(name) !== "false";
const headed = flag("headed");
const motion = flag("motion");
const tracing = flag("trace");
const query = args.get("query") ?? "";
const refreshHz = args.has("refresh-hz") ? Number(args.get("refresh-hz")) : null;
const ab = args.has("ab") ? args.get("ab").split("|").map((address) => address.trim()) : null;
/** Islands for --motion and --ab: only when --islands is given; otherwise each address asks for its own. */
const islandsAsked = args.has("islands") ? Math.max(1, Math.min(9, Number(args.get("islands")))) : null;
if (ab && (ab.length !== 2 || ab.some((address) => !/^https?:\/\//.test(address)))) throw new Error('--ab takes two addresses joined by "|", for example --ab="http://127.0.0.1:4173/|http://127.0.0.1:4174/"');
if (refreshHz !== null && !(refreshHz >= 20 && refreshHz <= 500)) throw new Error("--refresh-hz takes the panel's refresh rate in hertz, for example --refresh-hz=144");
if (tracing && !motion) throw new Error("--trace records the scripted walk: add --motion");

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

/**
 * Headless Chromium on the graphics card; with --headed, the installed Chrome, fullscreen, so frames are paced by the
 * panel's own vertical sync, and told not to slow down a page it might take for hidden.
 */
const launch = () => chromium.launch(headed ? {
  channel: "chrome", headless: false,
  args: ["--start-fullscreen", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--enable-gpu", "--ignore-gpu-blocklist", ...(angle === "default" ? [] : [`--use-angle=${angle}`])],
} : {
  headless: true,
  args: ["--enable-gpu", "--ignore-gpu-blocklist", ...(angle === "default" ? [] : [`--use-angle=${angle}`])],
});

/**
 * A fresh page: headless, 1920x1080 at pixel ratio 1.25 (the laptop's own); headed, the window's own size and the
 * screen's own ratio, with the window made fullscreen (--start-fullscreen may not reach a window opened later for a
 * new context).
 */
async function openPage(browser) {
  if (!headed) return browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1.25 });
  const context = await browser.newContext({ viewport: null });
  const page = await context.newPage();
  try {
    const session = await context.newCDPSession(page);
    const { windowId } = await session.send("Browser.getWindowForTarget");
    await session.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "fullscreen" } });
    await session.detach();
  } catch (error) {
    console.warn(`The window could not be made fullscreen (${error.message}); measuring it as it is.`);
  }
  await page.bringToFront();
  return page;
}

/**
 * The address a page opens: always with ?debug=1 (the probes live behind it) and `forced`; the shared switches
 * (--query, --resolution=fixed) wherever the address does not set them itself, so each side of an A/B keeps its own.
 * The motion probe's on-screen strip of frame intervals is left off (strip=0) unless asked for: players never draw it.
 */
function pageUrl(address, forced = {}) {
  const url = new URL(address);
  url.searchParams.set("debug", "1");
  for (const [key, value] of Object.entries(forced)) url.searchParams.set(key, String(value));
  const shared = new URLSearchParams(query);
  if (fixed) shared.set("resolution", "fixed");
  if (!shared.has("strip")) shared.set("strip", "0");
  for (const [key, value] of shared) if (!url.searchParams.has(key)) url.searchParams.set(key, value);
  return url.href;
}
const gpuNameOf = (page) => page.evaluate(() => {
  const gl = document.createElement("canvas").getContext("webgl2");
  const info = gl?.getExtension("WEBGL_debug_renderer_info");
  return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "unknown";
});
const viewportOf = (page) => page.evaluate(() => ({ width: innerWidth, height: innerHeight, pixelRatio: devicePixelRatio }));

/**
 * In the page: every frame's time and gap, with the pixel ratio and the GPU time, from the very first frame. The
 * scene's diagnostics allocate, and garbage collection is part of what is measured, so they are read sparingly: every
 * tenth frame (every frame until the scene first reports an island) while copies are still being made, so the loading
 * view still ends within ten frames of the last copy being shown, and then at most once a second (the GPU reading lags
 * a few frames anyway, and the resolution control steps seconds apart). Frames go into typed arrays that only grow, by
 * doubling, so the probe makes no garbage of its own from frame to frame. Where the game has its motion probe
 * (city/motionProbe.ts), it is started on sight, so the loading view can also take every frame's GPU time and pixel
 * ratio from it (see summarise).
 */
const PROBE = () => {
  const probe = { length: 0, columns: [0, 1, 2, 3, 4].map(() => new Float64Array(1 << 14)) };
  window.__islandsProbe = probe;
  let last = 0, count = 0;
  let readAt = -Infinity;
  let gpu = -1, ratio = 0, loaded = 0, loading = true;
  let motionStarted = false;
  const raf = window.requestAnimationFrame.bind(window);
  const tick = (t) => {
    if (!motionStarted && window.__CLOCKWORK_MOTION__) {
      motionStarted = true;
      try { window.__CLOCKWORK_MOTION__.start(); } catch { /* the diagnostics' readings stand in */ }
    }
    if (window.__CLOCKWORK_CITY__ && (loading ? loaded === 0 || count % 10 === 0 : t - readAt >= 1000)) {
      const d = window.__CLOCKWORK_CITY__();
      gpu = d.gpuMs ?? -1; ratio = d.pixelRatio ?? 0; loaded = d.islands ? d.islands.loaded : 1;
      loading = d.islands ? d.islands.loaded < d.islands.planned : false;
      readAt = t;
    }
    if (loaded > 0) {
      if (probe.length === probe.columns[0].length) probe.columns = probe.columns.map((column) => { const grown = new Float64Array(column.length * 2); grown.set(column); return grown; });
      const c = probe.columns, i = probe.length;
      c[0][i] = t; c[1][i] = last ? t - last : 0; c[2][i] = gpu; c[3][i] = ratio; c[4][i] = loaded;
      probe.length = i + 1;
    }
    count += 1;
    last = t;
    raf(tick);
  };
  raf(tick);
};

const quantile = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : null);
const round1 = (value) => (value === null || value === undefined ? null : Math.round(value * 10) / 10);
const percent = (share) => `${round1(share * 100)}%`;

/**
 * Frames `[time, gap, gpuMs, pixelRatio, islandsLoaded]` summed up. With the motion probe's rows for the same stretch
 * (motionRows), the GPU time and pixel ratio come from those instead: every frame's, not one reading a second.
 */
function summarise(frames, rows = null) {
  const gaps = frames.map((f) => f[1]).filter((g) => g > 0).sort((a, b) => a - b);
  const from = frames[0]?.[0] ?? 0, to = frames.at(-1)?.[0] ?? 0;
  const inside = rows ? rows.t.flatMap((t, i) => (t >= from && t <= to ? [i] : [])) : [];
  const own = inside.length > 1;
  const ratios = own ? inside.map((i) => rows.ratio[i]).filter((r) => r > 0) : frames.map((f) => f[3]).filter((r) => r > 0);
  const gpu = (own ? inside.map((i) => rows.gpu[i]) : frames.map((f) => f[2])).filter((g) => g > 0).sort((a, b) => a - b);
  const span = frames.length > 1 ? (frames.at(-1)[0] - frames[0][0]) / 1000 : 0;
  return {
    fps: span > 0 ? Math.round((frames.length - 1) / span) : 0,
    p50: round1(quantile(gaps, 0.5)), p95: round1(quantile(gaps, 0.95)), worstGap: round1(gaps.at(-1) ?? null),
    late: gaps.length ? gaps.filter((gap) => gap > BUDGET.lateMs).length / gaps.length : 0,
    gpu: round1(quantile(gpu, 0.5)), ratio: ratios.length ? Math.min(...ratios) : 0,
  };
}

/**
 * Wait until the resolution control has left the pixel ratio alone for `steadyMs` since `since` (the moment the view
 * began, in the page's clock), at most `maxMs`. Each steady view is sampled settled, so the two runs compare pictures,
 * not how far each happened to have got through its adjustments; that takes longer than the control's own reaction
 * (resolution.ts: a two-second warm-up, then two decisions in a row).
 */
async function settle(page, since, steadyMs = 4000, maxMs = 20_000) {
  await page.waitForFunction(({ since: from, steady }) => {
    const { length, columns } = window.__islandsProbe;
    const [time, , , ratio] = columns;
    if (length === 0) return false;
    let i = length - 1;
    while (i > 0 && ratio[i - 1] === ratio[length - 1] && time[i - 1] >= from) i -= 1;
    return time[length - 1] - Math.max(from, time[i]) >= steady;
  }, { since, steady: steadyMs }, { timeout: maxMs, polling: 250 }).catch(() => {});
}
const pageNow = (page) => page.evaluate(() => performance.now());
const frameCount = (page) => page.evaluate(() => window.__islandsProbe.length);
/** Frames from index `from` on, as `[time, gap, gpuMs, pixelRatio, islandsLoaded]`, copied out of the page a column at a time. */
async function framesFrom(page, from) {
  const columns = await page.evaluate((index) => { const probe = window.__islandsProbe; return probe.columns.map((column) => Array.from(column.subarray(index, probe.length))); }, from);
  return columns[0].map((_, i) => columns.map((column) => column[i]));
}
/** Restarts the motion probe's record, where the game has one, at the start of a stretch to be summed up. */
const restartMotion = (page) => page.evaluate(() => { try { window.__CLOCKWORK_MOTION__?.start(); } catch { /* none to restart */ } });
/** The motion probe's frame stamps, GPU times and pixel ratios since it was last started, or null without one. */
const motionRows = (page) => page.evaluate(() => {
  try {
    const probe = window.__CLOCKWORK_MOTION__;
    if (!probe) return null;
    probe.stop();
    const { columns } = probe.read();
    return columns?.t && columns.gpuMs && columns.ratio ? { t: Array.from(columns.t), gpu: Array.from(columns.gpuMs), ratio: Array.from(columns.ratio) } : null;
  } catch {
    return null;
  }
});
async function sample(page, ms) {
  const from = await frameCount(page);
  await restartMotion(page);
  await page.waitForTimeout(ms);
  return summarise(await framesFrom(page, from), await motionRows(page));
}

/** One run of every view in a fresh browser, with `count` islands (or, when null, as many as the address asks for). */
async function run(count, address = base) {
  const browser = await launch();
  try {
    const page = await openPage(browser);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    await page.addInitScript(PROBE);
    const url = pageUrl(address, count === null ? {} : { islands: count });
    await page.goto(url, { waitUntil: "load" });
    // Waits poll four times a second rather than every frame: the diagnostics they read allocate (see PROBE).
    await page.waitForFunction(() => (window.__CLOCKWORK_CITY__?.().calls ?? 0) > 0, null, { timeout: 120_000, polling: 250 });
    const gpuName = await gpuNameOf(page);
    const viewport = await viewportOf(page);
    const planned = count ?? await page.evaluate(() => window.__CLOCKWORK_CITY__().islands?.planned ?? 1);
    // Load: from the 20th frame (the first frames compile shaders, with one island or many) until a second after the
    // last copy is shown.
    await page.waitForFunction(() => { const i = window.__CLOCKWORK_CITY__().islands; return i && i.loaded === i.planned && i.pending === 0; }, null, { timeout: 60_000, polling: 250 });
    await page.waitForTimeout(1000);
    const all = await framesFrom(page, 0);
    const shownAt = all.findIndex((f) => f[4] === planned);
    const load = summarise(all.slice(20, Math.max(shownAt, 20) + 60), await motionRows(page));
    const loader = await page.evaluate(() => window.__CLOCKWORK_CITY__().islands);
    const views = { load };
    await settle(page, all[Math.max(shownAt, 0)]?.[0] ?? 0);
    views.title = await sample(page, seconds * 1000);
    await page.getByRole("button", { name: /TAKE A WALK/ }).click();
    await page.waitForFunction(() => window.__CLOCKWORK_CITY__().mode === "play", null, { polling: 250 });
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
    await page.waitForFunction(() => window.__CLOCKWORK_CITY__().mode === "explore", null, { polling: 250 });
    await page.waitForTimeout(2500);
    // Visit: fly the overview to the first copy (home again with one island); its people are made on the way.
    const from = await frameCount(page);
    await restartMotion(page);
    await page.evaluate((index) => window.__CLOCKWORK_ISLANDS__.focus(index), planned > 1 ? 1 : 0);
    await page.waitForTimeout(seconds * 1000);
    views.visit = summarise(await framesFrom(page, from), await motionRows(page));
    const islandsAfterVisit = await page.evaluate(() => window.__CLOCKWORK_CITY__().islands);
    return {
      count: planned, url, gpuName, viewport, views, loader, peopled: islandsAfterVisit.peopled, errors,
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
/** Rounds combined: medians (a stall or a slow round counts when it happens in most rounds), and the lowest pixel ratio. */
function combine(runs, view) {
  const list = runs.map((r) => r.views[view]);
  return {
    fps: median(list.map((v) => v.fps)), p50: median(list.map((v) => v.p50)), p95: median(list.map((v) => v.p95)),
    late: median(list.map((v) => v.late)),
    worstGap: median(list.map((v) => v.worstGap)), gpu: median(list.map((v) => v.gpu)),
    ratio: Math.min(...list.map((v) => v.ratio)),
  };
}

const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
/** Local date and time for file names, as 2026-11-27-143005. */
const STAMP = (() => {
  const d = new Date(), two = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
})();
/** --report, else artifacts/bench/<name>-<date-time>.json at the repository root (artifacts/ is not tracked). */
const reportFile = (name) => path.resolve(args.has("report") && args.get("report") !== "true" ? args.get("report") : path.join(REPO, "artifacts", "bench", `${name}-${STAMP}.json`));
/** A trace is saved next to its report, as <report>-trace.json (or -trace-A.json and -trace-B.json). */
const traceFile = (report, side = "") => report.replace(/(\.json)?$/i, `-trace${side ? `-${side}` : ""}.json`);
const options = () => ({ url: base, ab, motion, headed, rounds, seconds, islands: islandsAsked, query, resolution: fixed ? "fixed" : "auto", angle, refreshHz, trace: tracing });
/**
 * The report as JSON, each list of numbers kept on one line so the probe's columns stay easy to page through (a list
 * opens with a line break, which no string in the JSON can hold, so text is never touched).
 */
function writeReport(file, report) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(report, null, 1).replace(/\[\n[\d\s,.eE+\-nul]*\]/g, (list) => list.replace(/\s+/g, "")));
  console.log(`\nReport: ${file}`);
}

/** One island against `islands`, view by view and round by round: the table, then the judgement against BUDGET. */
async function benchIslands() {
  const results = new Map([[1, []], [islands, []]]);
  for (let r = 0; r < rounds; r += 1) {
    for (const count of [1, islands]) {
      console.log(`round ${r + 1} of ${rounds}: ${count} island${count === 1 ? "" : "s"}`);
      results.get(count).push(await run(count));
    }
  }
  const one = Object.fromEntries(VIEWS.map((view) => [view, combine(results.get(1), view)]));
  const many = Object.fromEntries(VIEWS.map((view) => [view, combine(results.get(islands), view)]));
  const { gpuName, viewport } = results.get(islands)[0];

  const rows = [];
  for (const view of VIEWS) for (const [count, stats] of [[1, one[view]], [islands, many[view]]]) {
    rows.push({ view, islands: count, fps: stats.fps, "p50 ms": stats.p50, "p95 ms": stats.p95, "late %": round1(stats.late * 100), "worst gap ms": stats.worstGap, "GPU ms": stats.gpu, ratio: stats.ratio });
  }
  console.log(`\nGraphics: ${gpuName}\nRounds: ${rounds}, ${seconds} s a view, ${viewport.width}x${viewport.height} at pixel ratio ${viewport.pixelRatio}, resolution control ${fixed ? "off" : "on"}\n`);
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
    // While copies load, the resolution control is still warming up: the pixel ratio is the starting one either way.
    if (view === "load") continue;
    const ratio = paired(view, (x, y) => (x.ratio > 0 ? y.ratio / x.ratio : null));
    if (ratio !== null && ratio < 1 - BUDGET.softer) failures.push(`${view}: drawn ${percent(1 - ratio)} narrower than with one island (median of rounds; resolution lowered under load)`);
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
  if (args.has("report")) writeReport(reportFile("islands"), { kind: "islands", when: new Date().toISOString(), options: options(), one, many, failures, runs: [...results.values()].flat() });
}

// --- frame pacing and movement: --motion, --ab, --trace ---------------------------------------------------------------

/** The motion probe's columns and per-pass GPU timers (city/motionProbe.ts), and the parts of the scripted walk in order. */
const COLUMNS = ["t", "rawDt", "dt", "steps", "alpha", "scriptMs", "gpuMs", "ratio", "programs", "mode", "x", "y", "z", "heading", "speed", "grounded", "intent", "camX", "camY", "camZ", "camYaw", "camPitch", "camDist"];
const PASSES = ["prepass", "painted", "line", "smooth", "overlay"];
const PARTS = ["walk-start", "stand", "walk", "run", "release", "drag", "rest"];
/** A stall is a gap over STALL_MS whatever the cadence; gaps are counted in whole refreshes up to BUCKETS. */
const STALL_MS = 50;
const BUCKETS = 8;
const TRACE_CATEGORIES = ["-*", "devtools.timeline", "disabled-by-default-devtools.timeline.frame", "viz", "gpu", "benchmark", "blink.user_timing", "v8"];
const round2 = (value) => (Number.isFinite(value) ? Math.round(value * 100) / 100 : null);
const pct = (share) => (Number.isFinite(share) ? round1(share * 100) : null);
const bucket = (k) => (k === 0 ? "<0.5" : k >= BUCKETS ? `${BUCKETS}+` : String(k));
const lowestThird = (gaps) => { const sorted = gaps.slice().sort((a, b) => a - b); return quantile(sorted.slice(0, Math.ceil(sorted.length / 3)), 0.5); };
/** The share of gaps within 15% of a whole number of `ms` periods. */
const onGrid = (gaps, ms) => (gaps.length ? gaps.filter((gap) => Math.abs(gap - Math.max(1, Math.round(gap / ms)) * ms) <= 0.15 * ms).length / gaps.length : null);

/**
 * The refresh period (ms): --refresh-hz, else the median of the lowest third of the gaps between frames. A game drawn
 * on every second refresh shows gaps of two and three refreshes, and the lowest third then reads two; so where a half,
 * third or quarter of that puts clearly more gaps (a tenth more) on whole multiples, that is taken instead. `fitPct`
 * is that share for the period chosen: well under 80% means no steady refresh to keep to (a variable refresh rate, or
 * no vertical sync).
 */
function refreshPeriod(gaps) {
  const sorted = gaps.filter((gap) => gap > 0).sort((a, b) => a - b);
  if (refreshHz) return { ms: 1000 / refreshHz, hz: refreshHz, source: "--refresh-hz", fitPct: pct(onGrid(sorted, 1000 / refreshHz)) };
  if (sorted.length < 10) return { ms: null, hz: null, source: "too few frames to tell", fitPct: null };
  const lowest = lowestThird(sorted);
  let best = { ms: lowest, fit: onGrid(sorted, lowest) };
  for (const divisor of [2, 3, 4]) {
    const ms = lowest / divisor;
    if (ms < 2) break;
    const fit = onGrid(sorted, ms);
    if (fit >= best.fit + 0.1) best = { ms, fit };
  }
  const source = best.ms === lowest ? "the lowest third of the gaps" : `the lowest third of the gaps, divided by ${Math.round(lowest / best.ms)}`;
  return { ms: best.ms, hz: round1(1000 / best.ms), source, fitPct: pct(best.fit) };
}

/**
 * How evenly gaps between frames keep to the refresh. Each gap counts as its nearest whole number of refreshes and the
 * commonest is the cadence; a gap is on cadence within 20% of it, late past 1.5 times it, a hitch at twice it or more,
 * and a stall past STALL_MS whatever the cadence. Late and hitch go by the whole number of refreshes: on a steady
 * panel a gap of three refreshes against a cadence of two sits exactly on the 1.5 line, and the stamps' own noise
 * would otherwise decide it. The miss is how far a gap falls from a whole number of refreshes.
 */
function cadence(gaps, periodMs) {
  if (!gaps.length || !(periodMs > 0)) return null;
  const counts = new Array(BUCKETS + 1).fill(0);
  const refreshes = [], misses = [];
  for (const gap of gaps) {
    const k = Math.round(gap / periodMs);
    counts[Math.min(BUCKETS, k)] += 1;
    refreshes.push(k);
    misses.push(Math.abs(gap - Math.max(1, k) * periodMs));
  }
  let dominant = 1;
  for (let k = 2; k <= BUCKETS; k += 1) if (counts[k] > counts[dominant]) dominant = k;
  const beat = dominant * periodMs;
  const sorted = gaps.slice().sort((a, b) => a - b);
  const hitches = refreshes.filter((k) => k >= 2 * dominant).length;
  const minutes = gaps.reduce((sum, gap) => sum + gap, 0) / 60_000;
  return {
    frames: gaps.length, periodMs: round2(periodMs), cadence: dominant,
    histogram: Object.fromEntries(counts.map((count, k) => [bucket(k), count])),
    onCadencePct: pct(gaps.filter((gap) => Math.abs(gap - beat) <= 0.2 * beat).length / gaps.length),
    p95ResidualMs: round2(quantile(misses.sort((a, b) => a - b), 0.95)), p50Ms: round2(quantile(sorted, 0.5)), worstMs: round1(sorted.at(-1)),
    late: refreshes.filter((k) => k > 1.5 * dominant).length, hitches, stalls: gaps.filter((gap) => gap > STALL_MS).length,
    hitchesPerMinute: minutes > 0 ? round1(hitches / minutes) : null,
  };
}

/**
 * How evenly she moves on screen at a steady pace, for walking and running. From a second into the part (she reaches
 * full speed in about half a second, walker.ts WALK), frames on the ground within 3% of the part's steady speed; for
 * each two such frames in a row, her drawn ground speed: the distance between them over the gap between their
 * timestamps. Its coefficient of variation is nought when every frame moves her by exactly the time it is shown for.
 */
function steadiness(c, from, to) {
  const start = c.t[from];
  const settled = (i) => c.t[i] - start >= 1000 && c.grounded[i] === 1 && Number.isFinite(c.speed[i]);
  const speeds = [];
  for (let i = from; i < to; i += 1) if (settled(i)) speeds.push(c.speed[i]);
  const steady = median(speeds);
  if (speeds.length < 30 || !(steady > 0.1)) return { steadySpeed: round2(steady), frames: 0, cvPct: null, note: "she was not moving steadily: held up, or the keys did not reach the game" };
  const even = (i) => settled(i) && Math.abs(c.speed[i] - steady) <= 0.03 * steady;
  const drawn = [];
  for (let i = from + 1; i < to; i += 1) {
    const gap = (c.t[i] - c.t[i - 1]) / 1000;
    if (gap > 0 && even(i) && even(i - 1)) drawn.push(Math.hypot(c.x[i] - c.x[i - 1], c.z[i] - c.z[i - 1]) / gap);
  }
  if (drawn.length < 30) return { steadySpeed: round2(steady), frames: drawn.length, cvPct: null, note: "too few frames at a steady pace" };
  const mean = drawn.reduce((sum, v) => sum + v, 0) / drawn.length;
  const sd = Math.sqrt(drawn.reduce((sum, v) => sum + (v - mean) ** 2, 0) / drawn.length);
  return { steadySpeed: round2(steady), drawnSpeed: round2(mean), frames: drawn.length, sharePct: pct(drawn.length / (to - from)), cvPct: round2((sd / mean) * 100) };
}

/**
 * The motion probe's read() summed up. Each mark starts a part that runs to the next mark ("end" closes the last);
 * gaps are between the frames' requestAnimationFrame stamps, and the refresh period comes from all of the walk's gaps
 * together, since the panel's refresh does not change between parts (each part also reports its own lowest third).
 * Every stall over STALL_MS is listed with what the probe saw around it, and with the scripts of any long animation
 * frame over it where the benchmark's own observer caught them (`longFrames`, see LONG_FRAME_SCRIPTS).
 */
function analyseMotion(data, longFrames = null) {
  const list = (values) => (Array.isArray(values) ? values : ArrayBuffer.isView(values) ? Array.from(values) : null);
  for (const name of COLUMNS) if (data?.columns) data.columns[name] = list(data.columns[name]);
  const lacking = COLUMNS.filter((name) => !data?.columns?.[name]);
  if (lacking.length) throw new Error(`The motion probe's read() has no ${lacking.join(", ")} column${lacking.length === 1 ? "" : "s"}; it does not match the contract this benchmark reads`);
  const c = data.columns, n = data.rows;
  if (!(n > 1)) throw new Error("The motion probe recorded no frames between start() and stop()");
  // Marks count rows from the oldest row read, or from the first ever recorded once the ring has wrapped; "end" was
  // marked as the last row was written, so its row says which.
  const end = (data.marks ?? []).findLast((m) => m.label === "end");
  const shift = end ? Math.max(0, end.row - n) : 0;
  const marks = (data.marks ?? []).map((m) => ({ label: m.label, t: m.t, row: Math.max(0, Math.min(n, m.row - shift)) }));
  const walkStart = marks.find((m) => m.label === "walk-start") ?? { label: "walk-start", t: c.t[0], row: 0 };
  const gap = (i) => c.t[i] - c.t[i - 1];
  const from = Math.max(1, walkStart.row);
  const gaps = [];
  for (let i = from; i < n; i += 1) gaps.push(gap(i));
  const period = refreshPeriod(gaps);

  const parts = {};
  for (let m = 0; m < marks.length - 1; m += 1) {
    const { label, row: first } = marks[m], next = marks[m + 1].row;
    if (label === "end" || next - first < 2) continue;
    const own = [], misses = [];
    let distance = 0, turned = 0, switches = 0;
    for (let i = Math.max(1, first); i < next; i += 1) {
      own.push(gap(i));
      misses.push(Math.abs(c.dt[i] * 1000 - gap(i)));
      const step = Math.hypot(c.x[i] - c.x[i - 1], c.z[i] - c.z[i - 1]);
      if (Number.isFinite(step)) distance += step;
      const yaw = c.camYaw[i] - c.camYaw[i - 1];
      if (Number.isFinite(yaw)) turned += Math.abs(Math.atan2(Math.sin(yaw), Math.cos(yaw)));
      if (c.ratio[i] !== c.ratio[i - 1]) switches += 1;
    }
    parts[label] = {
      seconds: round2((c.t[next - 1] - c.t[first]) / 1000), ...cadence(own, period.ms), lowestThirdMs: round2(lowestThird(own)),
      dtMissP95Ms: round2(quantile(misses.sort((a, b) => a - b), 0.95)), resolutionSwitches: switches, distance: round2(distance), viewTurned: round2(turned),
      ...(label === "walk" || label === "run" ? { pace: steadiness(c, first, next) } : {}),
    };
  }

  let worst = { ms: 0, atS: null };
  for (let i = from; i < n && c.t[i] <= walkStart.t + 3000; i += 1) if (gap(i) > worst.ms) worst = { ms: gap(i), atS: (c.t[i] - walkStart.t) / 1000 };
  let switches = 0;
  for (let i = from; i < n; i += 1) if (c.ratio[i] !== c.ratio[i - 1]) switches += 1;
  const minutes = (c.t[n - 1] - c.t[walkStart.row]) / 60_000;
  const gpu = c.gpuMs.slice(walkStart.row).filter((ms) => ms >= 0).sort((a, b) => a - b);
  const passes = data.passes ? Object.fromEntries(PASSES.map((name) => [name, round2(median(Array.from(data.passes[name] ?? []).slice(walkStart.row).filter((ms) => ms >= 0)))])) : null;
  const after = c.t.findIndex((t) => t >= walkStart.t + 500);
  const loaf = (data.loaf ?? []).filter((frame) => frame.start >= walkStart.t);
  const partOf = (row) => marks.filter((m) => m.row <= row && m.label !== "end").at(-1)?.label ?? null;
  // A stall's likely causes come from the frame before the long gap: the probe writes each row as its frame ends, so
  // a shader build or a resolution switch shows on the frame that made it. A switch one frame earlier counts too,
  // since the first frame at a new size allocates its render targets.
  const switched = (j) => j >= 1 && c.ratio[j] !== c.ratio[j - 1];
  const stalls = [];
  for (let i = from; i < n; i += 1) {
    if (gap(i) <= STALL_MS) continue;
    const causes = [];
    if (switched(i - 1) || switched(i - 2)) causes.push("resolution switch");
    const built = i >= 2 ? c.programs[i - 1] - c.programs[i - 2] : 0;
    if (built > 0) causes.push(`${built} shader program${built === 1 ? "" : "s"} built`);
    if (c.scriptMs[i - 1] >= 10) causes.push(`script ${round1(c.scriptMs[i - 1])} ms in the frame before`);
    // The benchmark's own long frames name their longest scripts (a React re-render among them); the probe's give
    // only their times, so they stand in where the browser offered no scripts. A long frame counts toward the gap it
    // spends at least half its length in: it can start a little before the gap (an input task ahead of the frame's
    // callbacks) and end a little after the next frame's stamp, so it also grazes the gaps on either side.
    const over = (frame) => Math.min(frame.start + frame.duration, c.t[i]) - Math.max(frame.start, c.t[i - 1]) >= frame.duration / 2;
    if (longFrames) {
      for (const frame of longFrames.filter(over)) {
        const scripts = frame.scripts.filter((script) => script.ms >= 1).sort((a, b) => b.ms - a.ms).slice(0, 3).map(whoRan);
        causes.push(`long animation frame ${round1(frame.duration)} ms (${round1(frame.blocking)} ms blocking)${scripts.length ? `: ${scripts.join(", ")}` : ""}`);
      }
    } else for (const frame of (data.loaf ?? []).filter(over)) causes.push(`long animation frame ${round1(frame.duration)} ms (${round1(frame.blockingDuration)} ms blocking)`);
    stalls.push({ atS: round2((c.t[i] - walkStart.t) / 1000), ms: round1(gap(i)), part: partOf(i), t: c.t[i], causes });
  }
  return {
    period, parts, stalls, ringFull: n >= data.capacity,
    overall: {
      cadence: cadence(gaps, period.ms),
      worstAfterWalkStart: { ms: round1(worst.ms), atS: round2(worst.atS) },
      resolutionSwitches: switches, switchesPerMinute: minutes > 0 ? round1(switches / minutes) : null,
      gpu: { median: round2(quantile(gpu, 0.5)), p95: round2(quantile(gpu, 0.95)) }, passes,
      programs: { atWalkStart: c.programs[walkStart.row] ?? null, halfSecondIn: after >= 0 ? c.programs[after] : null, atEnd: c.programs[n - 1] },
      programsGained: after >= 0 ? c.programs[n - 1] - c.programs[after] : null,
      loaf: { count: loaf.length, blockingMs: round1(loaf.reduce((sum, frame) => sum + frame.blockingDuration, 0)), longestMs: round1(Math.max(0, ...loaf.map((frame) => frame.duration))) },
    },
  };
}

/**
 * In the page, for --motion: the scripts behind each long animation frame (Chrome's Long Animation Frames API), which
 * the motion probe leaves out. The browser reports only frames over 50 ms, so this runs rarely and allocates only then;
 * the last 256 are kept. React renders outside the scene's animate(), so their time never shows in the probe's
 * scriptMs: here they show as the MessagePort task React's scheduler posts for a render (see whoRan).
 */
const LONG_FRAME_SCRIPTS = () => {
  const kept = [];
  window.__benchLongFrames = kept;
  if (typeof PerformanceObserver === "undefined" || !PerformanceObserver.supportedEntryTypes?.includes("long-animation-frame")) return;
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      if (entry.duration <= 50) continue;
      const scripts = (entry.scripts ?? []).map((s) => ({ invoker: s.invoker, type: s.invokerType, source: s.sourceURL, fn: s.sourceFunctionName, start: s.startTime, ms: s.duration }));
      kept.push({ start: entry.startTime, duration: entry.duration, blocking: entry.blockingDuration ?? 0, scripts });
      if (kept.length > 256) kept.shift();
    }
  }).observe({ type: "long-animation-frame", buffered: true });
};
/**
 * A long frame's script in a few words: a MessagePort task is how React's scheduler runs a render (nothing else in the
 * game posts them), so it is named a React re-render; anything else by what invoked it and from which file.
 */
const whoRan = (script) => {
  const file = String(script.source ?? "").split(/[/\\]/).pop() || "no file";
  const fn = script.fn ? ` ${script.fn}()` : "";
  return /MessagePort|onmessage/.test(String(script.invoker)) ? `React re-render (scheduler task in ${file}${fn}) ${round1(script.ms)} ms` : `${script.invoker || script.type || "script"} in ${file}${fn} ${round1(script.ms)} ms`;
};

/** The probe's rows as read, at eight significant digits (NaN is written as null), kept in the report for later study. */
const precise = (value) => (Number.isFinite(value) ? Number(value.toPrecision(8)) : null);
const rawOf = (data) => ({
  rows: data.rows, capacity: data.capacity, marks: data.marks, loaf: data.loaf,
  columns: Object.fromEntries(Object.entries(data.columns).map(([name, values]) => [name, Array.from(values ?? [], precise)])),
  passes: data.passes ? Object.fromEntries(Object.entries(data.passes).map(([name, values]) => [name, Array.from(values ?? [], precise)])) : null,
});

/**
 * Before the walk: wait until the resolution control has left the pixel ratio alone for `steadyMs` (at most `maxMs`),
 * read from the diagnostics twice a second from outside the page, so every round starts from a settled title view.
 */
async function settleRatio(page, steadyMs = 4000, maxMs = 20_000) {
  const start = performance.now();
  let ratio = null, since = start;
  while (performance.now() - start < maxMs) {
    const now = await page.evaluate(() => window.__CLOCKWORK_CITY__().pixelRatio ?? 0);
    if (now !== ratio) { ratio = now; since = performance.now(); }
    else if (performance.now() - since >= steadyMs) return;
    await page.waitForTimeout(500);
  }
}

/** Marks a part's start in the motion probe, and as a user-timing mark that lines a trace up with the page's clock. */
const markPart = (page, label) => page.evaluate((name) => {
  window.__CLOCKWORK_MOTION__.mark(name);
  return performance.mark(`motion:${name}`).startTime;
}, label);

/**
 * A steady orbit: the left button pressed at the middle of the game's canvas (the largest on the page; a debug strip
 * may have its own small one) and moved right a few pixels at a time, at an even 100 pixels a second (less on a narrow
 * window, so it never leaves the canvas), for `ms`.
 */
async function orbitDrag(page, ms) {
  const box = await page.evaluate(() => {
    const largest = [...document.querySelectorAll("canvas")].map((canvas) => canvas.getBoundingClientRect()).sort((a, b) => b.width * b.height - a.width * a.height)[0];
    return { x: largest.x, y: largest.y, width: largest.width, height: largest.height };
  });
  const x0 = box.x + box.width / 2, y = box.y + box.height / 2;
  const rate = Math.min(100, (box.width / 2 - 24) / (ms / 1000));
  await page.mouse.move(x0, y);
  await page.mouse.down();
  const start = performance.now();
  let x = x0;
  try {
    for (let elapsed = 0; elapsed < ms; elapsed = performance.now() - start) {
      const next = x0 + (rate * elapsed) / 1000;
      if (next - x < 1) { await page.waitForTimeout(8); continue; }
      await page.mouse.move(next, y, { steps: Math.ceil((next - x) / 3) });
      x = next;
    }
  } finally {
    await page.mouse.up();
  }
}

/** The scripted walk once she is walking, each part marked as it begins: stand, walk, run, let go, drag the view, stand. */
async function walkScript(page, mark) {
  await mark("stand");
  await page.waitForTimeout(2000);
  await mark("walk");
  await page.keyboard.down("w");
  await page.waitForTimeout(10_000);
  await mark("run");
  await page.keyboard.down("Shift");
  await page.waitForTimeout(8000);
  await mark("release");
  await page.keyboard.up("w");
  await page.keyboard.up("Shift");
  await page.waitForTimeout(2000);
  await mark("drag");
  await orbitDrag(page, 6000);
  await mark("rest");
  await page.waitForTimeout(2000);
}

/**
 * One scripted walk in a fresh browser, read from the motion probe once, at the end. The title is left to settle first
 * (every island shown, the pixel ratio left alone for 4 s), so each round starts the walk from the same state. With
 * `trace`, the walk runs under a Chrome trace, which is saved there and read for presented frames.
 */
async function runMotion(address, trace = null) {
  const url = pageUrl(address, islandsAsked === null ? {} : { islands: islandsAsked });
  const browser = await launch();
  let result, traced = null;
  try {
    const page = await openPage(browser);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
    await page.addInitScript(LONG_FRAME_SCRIPTS);
    await page.goto(url, { waitUntil: "load" });
    await page.waitForFunction(() => (window.__CLOCKWORK_CITY__?.().calls ?? 0) > 0, null, { timeout: 120_000, polling: 250 });
    const lacking = await page.evaluate(() => {
      const probe = window.__CLOCKWORK_MOTION__;
      return probe ? ["start", "stop", "mark", "read"].filter((name) => typeof probe[name] !== "function") : null;
    });
    if (lacking === null) throw new Error(`No motion probe at ${url}: window.__CLOCKWORK_MOTION__ is missing. It comes with apps/client/src/city/motionProbe.ts and only under ?debug=1, so build and serve a tree that has it (npm run build:space, then npm run preview:space -- --port 4173).`);
    if (lacking.length) throw new Error(`The motion probe at ${url} has no ${lacking.map((name) => `${name}()`).join(", ")}`);
    const gpuName = await gpuNameOf(page);
    const viewport = await viewportOf(page);
    await page.waitForFunction(() => { const i = window.__CLOCKWORK_CITY__().islands; return !i || (i.loaded === i.planned && i.pending === 0); }, null, { timeout: 60_000, polling: 250 });
    const button = page.getByRole("button", { name: /TAKE A WALK/ });
    await button.waitFor({ state: "visible", timeout: 60_000 });
    await settleRatio(page);
    const pageMarks = {};
    const mark = async (label) => { pageMarks[label] = await markPart(page, label); };
    if (trace) await browser.startTracing(page, { categories: TRACE_CATEGORIES });
    try {
      const started = await page.evaluate(() => {
        const probe = window.__CLOCKWORK_MOTION__;
        probe.start();
        probe.mark("walk-start");
        // Long frames from loading and the title are not the walk's.
        if (window.__benchLongFrames) window.__benchLongFrames.length = 0;
        return { recording: probe.recording, at: performance.mark("motion:walk-start").startTime };
      });
      if (started.recording === false) throw new Error("The motion probe's start() did not start recording");
      pageMarks["walk-start"] = started.at;
      await button.click();
      // Reading the scene's state allocates, so nothing is read until the 3 s after walk-start that the worst gap is
      // measured over have passed; then a look four times a second until she walks (the walk is built lazily).
      await page.waitForTimeout(3000);
      await page.waitForFunction(() => window.__CLOCKWORK_CITY__().courier?.mode === "walk", null, { timeout: 60_000, polling: 250 });
      await walkScript(page, mark);
      pageMarks.end = await page.evaluate(() => {
        const probe = window.__CLOCKWORK_MOTION__;
        probe.mark("end");
        probe.stop();
        return performance.mark("motion:end").startTime;
      });
    } finally {
      if (trace) traced = await browser.stopTracing();
    }
    const data = await page.evaluate(() => window.__CLOCKWORK_MOTION__.read());
    const longFrames = await page.evaluate(() => window.__benchLongFrames ?? null);
    result = { url, gpuName, viewport, errors, pageMarks, ...analyseMotion(data, longFrames), raw: rawOf(data), longFrames };
  } finally {
    await browser.close();
  }
  if (traced) {
    fs.mkdirSync(path.dirname(trace), { recursive: true });
    fs.writeFileSync(trace, traced);
    result.trace = { file: trace, ...readTrace(traced, result) };
  }
  return result;
}

/**
 * The frames a Chrome trace shows reaching the screen, summed up like the probe's. The page's own compositor writes a
 * PipelineReporter slice a frame, ending at presentation; those presented with the page's update count. Failing them,
 * the display compositor's Graphics.Pipeline.DrawAndSwap or DisplayFrame slices count instead (every frame on the
 * screen, whoever drew it). The user-timing marks written with each part (motion:<part>) put them on the page's clock
 * and name the page's process; its compositor's BeginFrame events give the refresh period. Garbage collection in the
 * page during one of the round's stalls is added to that stall's causes.
 */
function readTrace(buffer, run) {
  let events;
  try {
    const parsed = JSON.parse(buffer.toString("utf8"));
    events = Array.isArray(parsed) ? parsed : parsed.traceEvents ?? [];
  } catch (error) {
    return { found: false, note: `The trace could not be read (${error.message}).` };
  }
  const offsets = [];
  let pid = null;
  for (const e of events) {
    if (typeof e.name !== "string" || !e.name.startsWith("motion:") || !String(e.cat).includes("blink.user_timing")) continue;
    const at = run.pageMarks[e.name.slice("motion:".length)];
    if (at === undefined) continue;
    offsets.push(e.ts / 1000 - at);
    pid ??= e.pid;
  }
  const aligned = offsets.length > 0;
  const offset = aligned ? median(offsets) : 0;
  const ended = (e) => (e.ph === "X" ? e.ts + (e.dur ?? 0) : e.ts) / 1000 - offset;
  // A trace lists events thread buffer by thread buffer, not in time order: sorted, each slice's start comes first.
  const open = new Map(), byProcess = new Map();
  for (const e of events.filter((event) => event.name === "PipelineReporter").sort((a, b) => a.ts - b.ts)) {
    const key = `${e.pid}:${e.id ?? e.id2?.local ?? e.id2?.global}`;
    if (e.ph === "b") { open.set(key, e); continue; }
    if (e.ph !== "e" && e.ph !== "X") continue;
    const begin = e.ph === "e" ? open.get(key) : e;
    open.delete(key);
    const state = String(begin?.args?.chrome_frame_reporter?.state ?? e.args?.chrome_frame_reporter?.state ?? "");
    const tally = byProcess.get(e.pid) ?? { presented: [], partial: 0, dropped: 0 };
    byProcess.set(e.pid, tally);
    if (state === "STATE_PRESENTED_ALL" || state === "1") tally.presented.push(ended(e));
    else if (state === "STATE_PRESENTED_PARTIAL" || state === "2") tally.partial += 1;
    else if (state === "STATE_DROPPED" || state === "3") tally.dropped += 1;
  }
  // Without the marks, the page is taken to be the process with the most presented frames.
  pid ??= [...byProcess.entries()].sort((a, b) => b[1].presented.length - a[1].presented.length)[0]?.[0] ?? null;
  const own = byProcess.get(pid);
  let source = "PipelineReporter: the page's frames that reached the screen with its update";
  let times = own?.presented ?? [];
  if (times.length < 10) {
    const endings = new Set(["e", "X", "E", "I", "i", "n"]);
    source = "Graphics.Pipeline.DrawAndSwap or DisplayFrame: every frame on the screen, whoever drew it";
    times = events.filter((e) => (e.name === "Graphics.Pipeline.DrawAndSwap" || e.name === "DisplayFrame") && endings.has(e.ph)).map(ended);
  }
  if (times.length < 10) return { found: false, aligned, note: "The trace shows no presented frames (no PipelineReporter, Graphics.Pipeline.DrawAndSwap or DisplayFrame events), so only the probe's frame times are reported." };
  times.sort((a, b) => a - b);
  const begins = events.filter((e) => e.name === "BeginFrame" && e.pid === pid).map((e) => e.ts / 1000).sort((a, b) => a - b);
  const beats = begins.slice(1).map((t, i) => t - begins[i]).filter((beat) => beat > 0.5);
  const vsyncMs = beats.length > 10 ? median(beats) : null;
  const walkStart = run.pageMarks["walk-start"], walkEnd = run.pageMarks.end ?? Infinity;
  const gaps = [];
  for (let j = 1; j < times.length; j += 1) if (!aligned || (times[j] >= walkStart && times[j] <= walkEnd)) gaps.push(times[j] - times[j - 1]);
  const period = !refreshHz && vsyncMs >= 2 && vsyncMs <= 50
    ? { ms: vsyncMs, hz: round1(1000 / vsyncMs), source: "the page's BeginFrame interval in the trace", fitPct: pct(onGrid(gaps, vsyncMs)) }
    : refreshPeriod(gaps);
  const parts = {};
  let worst = null;
  if (aligned) {
    const bounds = Object.entries(run.pageMarks).sort((a, b) => a[1] - b[1]);
    for (let m = 0; m < bounds.length - 1; m += 1) {
      const [label, from] = bounds[m], to = bounds[m + 1][1];
      const partGaps = [];
      for (let j = 1; j < times.length; j += 1) if (times[j] >= from && times[j] < to) partGaps.push(times[j] - times[j - 1]);
      if (partGaps.length) parts[label] = cadence(partGaps, period.ms);
    }
    for (let j = 1; j < times.length; j += 1) if (times[j] >= walkStart && times[j] <= walkStart + 3000) worst = Math.max(worst ?? 0, times[j] - times[j - 1]);
    const collections = events.filter((e) => e.pid === pid && e.ph === "X" && (e.name === "MajorGC" || e.name === "MinorGC"));
    for (const stall of run.stalls) {
      let ms = 0;
      for (const e of collections) {
        const from = e.ts / 1000 - offset, to = from + (e.dur ?? 0) / 1000;
        if (from < stall.t && to > stall.t - stall.ms) ms += to - from;
      }
      if (ms > 0) stall.causes.push(`garbage collection ${round1(ms)} ms (trace)`);
    }
  } else parts.all = cadence(gaps, period.ms);
  return {
    found: true, source, aligned, presented: times.length, partial: own?.partial ?? null, dropped: own?.dropped ?? null, vsyncMs: round2(vsyncMs),
    period, parts, overall: { cadence: cadence(gaps, period.ms), worstAfterWalkStartMs: round1(worst) },
  };
}

/** The columns of a part's row in the printed tables, each read from one run's summary of that part. */
const bucketPct = (part, from, to = from) => {
  if (!part?.histogram) return null;
  let count = 0;
  for (let k = from; k <= to; k += 1) count += part.histogram[bucket(k)] ?? 0;
  return pct(count / part.frames);
};
const PART_COLUMNS = [
  ["frames", (p) => p.frames], ["cadence", (p) => p.cadence], ["on cadence %", (p) => p.onCadencePct],
  ["1x %", (p) => bucketPct(p, 1)], ["2x %", (p) => bucketPct(p, 2)], ["3x %", (p) => bucketPct(p, 3)], ["4x+ %", (p) => bucketPct(p, 4, BUCKETS)],
  ["p95 miss ms", (p) => p.p95ResidualMs], ["late", (p) => p.late], ["hitches", (p) => p.hitches], ["stalls", (p) => p.stalls], ["worst ms", (p) => p.worstMs],
  ["dt miss p95 ms", (p) => p.dtMissP95Ms ?? null], ["speed CV %", (p) => p.pace?.cvPct ?? null],
];
/** One row per part; each cell is the median over the runs given (one summary of parts a run). */
const partTable = (summaries) => [...PARTS, "all"].filter((label) => summaries.some((parts) => parts?.[label]))
  .map((label) => Object.fromEntries([["part", label], ...PART_COLUMNS.map(([name, read]) => [name, median(summaries.map((parts) => (parts?.[label] ? read(parts[label]) : null)))])]));
/** The walk as a whole: [name, read from one run's result]. */
const OVERALL_METRICS = [
  ["refresh Hz", (r) => r.period.hz], ["gaps on whole refreshes %", (r) => r.period.fitPct],
  ["worst gap in 3 s after walk-start ms", (r) => r.overall.worstAfterWalkStart.ms],
  ["hitches a minute", (r) => r.overall.cadence?.hitchesPerMinute ?? null], ["stalls over 50 ms", (r) => r.overall.cadence?.stalls ?? null],
  ["resolution switches a minute", (r) => r.overall.switchesPerMinute],
  ["GPU ms median", (r) => r.overall.gpu.median], ["GPU ms p95", (r) => r.overall.gpu.p95],
  ...PASSES.map((name) => [`GPU ms ${name} (median)`, (r) => r.overall.passes?.[name] ?? null]),
  ["shader programs gained after 0.5 s", (r) => r.overall.programsGained],
  ["long animation frames", (r) => r.overall.loaf.count], ["blocking ms", (r) => r.overall.loaf.blockingMs],
];
const overallTable = (runs) => OVERALL_METRICS.map(([metric, read]) => ({ metric, median: median(runs.map(read)), rounds: runs.map((r) => read(r) ?? "-").join(" / ") })).filter((row) => row.median !== null);

/** Every stall over STALL_MS in a round, with what was seen around it. */
function printStalls(label, r) {
  if (!r?.stalls.length) return;
  console.log(`Stalls over ${STALL_MS} ms, ${label}:`);
  for (const stall of r.stalls) console.log(`  ${stall.atS} s after walk-start (${stall.part}): ${stall.ms} ms; ${stall.causes.length ? stall.causes.join("; ") : "nothing the probe saw (garbage collection or the browser itself: --trace can tell)"}`);
}
/** Things that make a round's numbers mean less: page errors, a full ring, a walk that went nowhere, a drag that turned nothing. */
function printNotes(runs, label = "") {
  runs.forEach((r, i) => {
    const where = `${label}round ${i + 1}`;
    for (const error of r.errors) console.log(`  ${where}: page error: ${error}`);
    if (r.ringFull) console.log(`  ${where}: the probe's ring was full, so the walk's first rows may have been overwritten`);
    for (const part of ["walk", "run"]) if (r.parts[part]?.pace?.note) console.log(`  ${where}: ${part}: ${r.parts[part].pace.note}`);
    if (r.parts.drag && !(r.parts.drag.viewTurned >= 0.1)) console.log(`  ${where}: the drag turned the view by only ${r.parts.drag.viewTurned ?? 0} rad`);
  });
}
/** The walk's tables: one row a part, then the walk as a whole, as medians over the rounds. */
function printMotion(runs) {
  const [first] = runs;
  console.log(`\nGraphics: ${first.gpuName}\n${headed ? "Headed Chrome" : "Headless Chromium"}, ${first.viewport.width}x${first.viewport.height} at pixel ratio ${first.viewport.pixelRatio}; ${runs.length} round${runs.length === 1 ? "" : "s"}, medians`);
  console.log(`Refresh: ${runs.map((r) => `${r.period.hz ?? "?"} Hz (${r.period.source}; ${r.period.fitPct ?? "?"}% of gaps on whole refreshes)`).join(", ")}\n`);
  console.table(partTable(runs.map((r) => r.parts)));
  console.table(overallTable(runs));
  runs.forEach((r, i) => printStalls(`round ${i + 1}`, r));
  printNotes(runs);
}
/** The trace round: what the trace shows reaching the screen, part by part, or why it shows nothing. */
function printTrace(label, traced) {
  const trace = traced?.trace;
  if (!trace) return;
  if (!trace.found) { console.log(`\nTrace${label}: ${trace.note} Saved to ${trace.file}`); return; }
  const states = trace.partial === null ? "" : `; ${trace.partial} presented without the page's update, ${trace.dropped} dropped`;
  const worst = trace.aligned ? `; worst presented gap in the 3 s after walk-start ${trace.overall.worstAfterWalkStartMs} ms` : "; no user-timing marks found, so not split into parts";
  console.log(`\nTrace${label}, a round of its own timed under tracing: ${trace.presented} frames presented (${trace.source})${states}; refresh ${trace.period.hz} Hz from ${trace.period.source}${worst}.\nSaved to ${trace.file}`);
  console.table(partTable([trace.parts]));
  printStalls(`trace round${label}`, traced);
}

/** --motion alone: --rounds walks on --url, then the trace round if asked for; the tables, and the report. */
async function benchMotion() {
  const file = reportFile("motion");
  const runs = [];
  for (let r = 0; r < rounds; r += 1) {
    console.log(`round ${r + 1} of ${rounds}: the scripted walk`);
    runs.push(await runMotion(base));
  }
  let traced = null;
  if (tracing) {
    console.log("trace round: the scripted walk under a Chrome trace");
    traced = await runMotion(base, traceFile(file));
  }
  console.log(`\nAddress: ${runs[0].url}`);
  printMotion(runs);
  printTrace("", traced);
  writeReport(file, { kind: "motion", when: new Date().toISOString(), options: options(), summary: { parts: partTable(runs.map((r) => r.parts)), overall: overallTable(runs) }, runs, trace: traced });
  if (runs.some((r) => r.errors.length)) process.exitCode = 1;
}

const VIEW_METRICS = VIEWS.flatMap((view) => [
  [`${view}: fps`, (r) => r.views[view].fps], [`${view}: p50 ms`, (r) => r.views[view].p50], [`${view}: p95 ms`, (r) => r.views[view].p95],
  [`${view}: late %`, (r) => pct(r.views[view].late)], [`${view}: worst gap ms`, (r) => r.views[view].worstGap],
  [`${view}: GPU ms`, (r) => r.views[view].gpu], [`${view}: pixel ratio`, (r) => r.views[view].ratio],
]);
const AB_PART_COLUMNS = ["on cadence %", "p95 miss ms", "late", "hitches", "stalls", "dt miss p95 ms", "speed CV %"];
const MOTION_METRICS = [
  ...PARTS.flatMap((part) => PART_COLUMNS.filter(([name]) => AB_PART_COLUMNS.includes(name)).map(([name, read]) => [`${part}: ${name}`, (r) => (r.parts[part] ? read(r.parts[part]) : null)])),
  ...OVERALL_METRICS,
];

/** --ab: the chosen scenario on A and B in turn for --rounds pairs; each metric's medians, and B - A paired round by round. */
async function benchAB() {
  const file = reportFile(motion ? "motion-ab" : "islands-ab");
  const sides = { A: ab[0], B: ab[1] };
  const runs = { A: [], B: [] };
  for (let r = 0; r < rounds; r += 1) {
    for (const side of ["A", "B"]) {
      console.log(`round ${r + 1} of ${rounds}: ${side}, ${sides[side]}`);
      runs[side].push(motion ? await runMotion(sides[side]) : await run(islandsAsked, sides[side]));
    }
  }
  const traces = {};
  if (tracing) {
    for (const side of ["A", "B"]) {
      console.log(`trace round: ${side}`);
      traces[side] = await runMotion(sides[side], traceFile(file, side));
    }
  }
  const known = (value) => value !== null && value !== undefined;
  const table = (motion ? MOTION_METRICS : VIEW_METRICS).map(([metric, read]) => {
    const differences = runs.A.map((a, r) => { const x = read(a), y = read(runs.B[r]); return known(x) && known(y) ? y - x : null; });
    return { metric, A: median(runs.A.map(read)), B: median(runs.B.map(read)), "B - A (paired)": round2(median(differences)) };
  }).filter((row) => row.A !== null || row.B !== null);
  const { gpuName, viewport } = runs.A[0];
  console.log(`\nA: ${runs.A[0].url}\nB: ${runs.B[0].url}\nGraphics: ${gpuName}; ${headed ? "headed Chrome" : "headless Chromium"}, ${viewport.width}x${viewport.height} at pixel ratio ${viewport.pixelRatio}; ${rounds} pair${rounds === 1 ? "" : "s"}: medians, and B - A paired round by round\n`);
  console.table(table);
  for (const side of ["A", "B"]) {
    if (motion) {
      runs[side].forEach((r, i) => printStalls(`${side} round ${i + 1}`, r));
      printNotes(runs[side], `${side} `);
    } else for (const r of runs[side]) for (const error of r.errors) console.log(`  ${side}: page error: ${error}`);
  }
  for (const side of ["A", "B"]) printTrace(` ${side}`, traces[side]);
  writeReport(file, { kind: motion ? "motion-ab" : "islands-ab", when: new Date().toISOString(), options: options(), table, runs, traces });
  if ([...runs.A, ...runs.B].some((r) => r.errors.length)) process.exitCode = 1;
}

/** --headed takes the screen over: say so and for about how long, and leave a moment to stop it. */
async function warnHeaded() {
  const each = motion ? 75 : 40 + 4 * seconds + 30;
  const count = (motion && !ab ? 1 : 2) * rounds + (tracing ? (ab ? 2 : 1) : 0);
  console.warn(`--headed: Chrome takes over the whole screen, fullscreen, for about ${Math.ceil((count * each) / 60)} minutes (${count} runs, each in a fresh window).\nHands off the keyboard and mouse; mains power, best-performance mode, other apps closed. Starting in 5 s (Ctrl+C stops it).`);
  await new Promise((resolve) => setTimeout(resolve, 5000));
}

if (headed) await warnHeaded();
await (ab ? benchAB() : motion ? benchMotion() : benchIslands());
