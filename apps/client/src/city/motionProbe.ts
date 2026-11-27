import { GPU_PASSES, type GpuPass } from "./gpuTimer";

/**
 * The motion probe (debug only, `?debug=1`): a row of numbers for every frame the scene draws, kept in a ring of typed
 * arrays so that recording allocates nothing, and read out once at the end as plain data (window.__CLOCKWORK_MOTION__).
 * It is how hitches get pinned down: when each frame began, how long its script and its GPU work took, how far the
 * fixed-step clock ran, where she was drawn and where the camera stood. The long animation frames the browser reports
 * are kept beside the rows, and a strip of the latest frame intervals is drawn on screen (`?strip=0` hides it).
 */

/** The numbers in each row, in the ring's column order (MotionRead says what each one means). */
export const MOTION_COLUMNS = [
  "t", "rawDt", "dt", "steps", "alpha", "scriptMs", "gpuMs", "ratio", "programs", "mode",
  "x", "y", "z", "heading", "speed", "grounded", "intent", "camX", "camY", "camZ", "camYaw", "camPitch", "camDist",
] as const;
export type MotionColumn = (typeof MOTION_COLUMNS)[number];
/** One frame's numbers. */
export type MotionRow = Record<MotionColumn, number>;
/** A moment the reader named (see MotionHandle.mark). */
export type MotionMark = { label: string; row: number; t: number };
/** A long animation frame the browser reported: when it started, how long it ran and how long it held up input (ms). */
export type LongFrame = { start: number; duration: number; blockingDuration: number };

/**
 * What read() gives, as plain data. Rows run oldest first, one number per row in each column:
 * - t: the requestAnimationFrame timestamp the frame was drawn for (ms); rawDt: seconds since the frame before, as the
 *   loop measured them, before clamping; dt: the clamped seconds the frame used.
 * - steps: the courier's fixed 60 Hz steps this frame; alpha: how far she then stood between two (both 0 outside play).
 * - scriptMs: milliseconds of script in the frame; gpuMs: the GPU timer's latest finished frame (a few frames behind;
 *   -1 without one); ratio: the drawing resolution as the frame ends (a change shows on the frame that made it, and the
 *   next frame draws at it); programs: shader programs built so far.
 * - mode: 0 title, 1 explore, 2 play.
 * - x, y, z, heading, speed, grounded (1 or 0): the courier as drawn (NaN outside play); intent: 0 none, 1 keys.
 * - camX, camY, camZ: where the camera stands; camYaw, camPitch, camDist: the follow camera in play (NaN otherwise).
 * A mark's row is the index of the first row recorded after it (negative once the ring has written over that row).
 * passes holds each row's GPU milliseconds per composer pass where the browser can time them (-1 until that row's
 * arrive, a few frames late), and is null where it cannot.
 */
export type MotionRead = {
  rows: number; capacity: number;
  columns: Record<MotionColumn, number[]>;
  marks: MotionMark[];
  loaf: LongFrame[];
  passes: Record<GpuPass, number[]> | null;
};

/** What the page offers as window.__CLOCKWORK_MOTION__ under `?debug=1`. */
export type MotionHandle = {
  /** Forget what was recorded (rows, marks and long frames) and record a row for every frame from now on. */
  start(): void;
  /** Stop recording; what was recorded stays to be read. */
  stop(): void;
  /** Name this moment (at most MAX_MARKS a recording). */
  mark(label: string): void;
  read(): MotionRead;
  readonly recording: boolean;
};

/** Rows the ring keeps: nearly two minutes at 144 frames a second. */
export const MOTION_CAPACITY = 16384;
const MAX_MARKS = 64;
const MAX_LONG_FRAMES = 64;

export class MotionProbe {
  readonly capacity: number;
  /** The frame being recorded: the scene fills it in place and hands it to record() (one object, reused every frame). */
  readonly row = Object.fromEntries(MOTION_COLUMNS.map((name) => [name, 0])) as MotionRow;
  /** What the page offers as window.__CLOCKWORK_MOTION__. */
  readonly handle: MotionHandle;
  /** The ring: a column per MOTION_COLUMNS entry, and one per composer pass when those are timed. */
  private readonly columns: Float64Array[];
  private readonly passColumns: Float64Array[] | null;
  private active = false;
  /** Rows recorded since start(); the ring holds the last `capacity` of them. */
  private count = 0;
  /** Every frame record() has seen, recording or not, and the first of them recorded since start(). */
  private frames = 0;
  private firstFrame = 0;
  private readonly marks: MotionMark[] = [];
  /** The long animation frames since start(), a ring of the last MAX_LONG_FRAMES. */
  private readonly longStart = new Float64Array(MAX_LONG_FRAMES);
  private readonly longDuration = new Float64Array(MAX_LONG_FRAMES);
  private readonly longBlocking = new Float64Array(MAX_LONG_FRAMES);
  private longCount = 0;
  private readonly observer: PerformanceObserver | null;
  private readonly strip: IntervalStrip | null;

  /**
   * `passes`: keep each row's GPU time per composer pass (the GPU timer hands them to resolvePasses as they arrive).
   * `strip`: the document to show the on-screen strip of frame intervals in, or none.
   */
  constructor(options: { capacity?: number; passes?: boolean; strip?: Document | null } = {}) {
    this.capacity = Math.max(1, Math.floor(options.capacity ?? MOTION_CAPACITY));
    this.columns = MOTION_COLUMNS.map(() => new Float64Array(this.capacity));
    this.passColumns = options.passes ? GPU_PASSES.map(() => new Float64Array(this.capacity).fill(-1)) : null;
    this.observer = observeLongFrames((start, duration, blocking) => this.longFrame(start, duration, blocking));
    this.strip = options.strip ? new IntervalStrip(options.strip) : null;
    const recording = () => this.active;
    this.handle = {
      start: () => this.start(), stop: () => this.stop(), mark: (label) => this.mark(label), read: () => this.read(),
      get recording() { return recording(); },
    };
  }

  get recording(): boolean { return this.active; }

  /** The number record() will give the frame being drawn now: the GPU timer tags that frame's times with it. */
  get nextFrame(): number { return this.frames; }

  start(): void {
    this.active = true;
    this.count = 0;
    this.firstFrame = this.frames;
    this.marks.length = 0;
    this.longCount = 0;
  }

  stop(): void { this.active = false; }

  mark(label: string): void {
    if (this.marks.length >= MAX_MARKS) return;
    this.marks.push({ label: String(label), row: this.count, t: performance.now() });
  }

  /**
   * A frame has been drawn: its interval goes to the strip (recording or not), and while recording its numbers (`row`,
   * normally this.row) go into the ring. Allocates nothing.
   */
  record(row: Readonly<MotionRow>): void {
    this.frames += 1;
    this.strip?.push(row.t);
    if (!this.active) return;
    const slot = this.count % this.capacity;
    const columns = this.columns;
    for (let i = 0; i < columns.length; i += 1) columns[i]![slot] = row[MOTION_COLUMNS[i]!];
    const passes = this.passColumns;
    if (passes) for (let i = 0; i < passes.length; i += 1) passes[i]![slot] = -1;
    this.count += 1;
  }

  /** A frame's GPU time per pass has arrived (in GPU_PASSES order, tagged with its nextFrame): onto its row, if recorded. */
  resolvePasses(frame: number, ms: ArrayLike<number>): void {
    const passes = this.passColumns;
    const row = frame - this.firstFrame;
    if (!passes || frame < 0 || row < 0 || row >= this.count || row < this.count - this.capacity) return;
    const slot = row % this.capacity;
    for (let i = 0; i < passes.length; i += 1) passes[i]![slot] = ms[i] ?? 0;
  }

  /** A long animation frame the browser reported (the observer feeds them in). */
  longFrame(start: number, duration: number, blockingDuration: number): void {
    const slot = this.longCount % MAX_LONG_FRAMES;
    this.longStart[slot] = start;
    this.longDuration[slot] = duration;
    this.longBlocking[slot] = blockingDuration;
    this.longCount += 1;
  }

  /** Everything recorded, as plain data (built here, once, so recording never allocates). */
  read(): MotionRead {
    const rows = Math.min(this.count, this.capacity);
    const first = this.count - rows;
    const ordered = (column: Float64Array) => Array.from({ length: rows }, (_, i) => column[(first + i) % this.capacity]!);
    const columns = Object.fromEntries(MOTION_COLUMNS.map((name, i) => [name, ordered(this.columns[i]!)])) as Record<MotionColumn, number[]>;
    const passColumns = this.passColumns;
    const passes = passColumns
      ? Object.fromEntries(GPU_PASSES.map((pass, i) => [pass, ordered(passColumns[i]!)])) as Record<GpuPass, number[]>
      : null;
    const longs = Math.min(this.longCount, MAX_LONG_FRAMES);
    const loaf = Array.from({ length: longs }, (_, i) => {
      const slot = (this.longCount - longs + i) % MAX_LONG_FRAMES;
      return { start: this.longStart[slot]!, duration: this.longDuration[slot]!, blockingDuration: this.longBlocking[slot]! };
    });
    const marks = this.marks.map((mark) => ({ label: mark.label, row: mark.row - first, t: mark.t }));
    return { rows, capacity: this.capacity, columns, marks, loaf, passes };
  }

  dispose(): void {
    this.active = false;
    this.observer?.disconnect();
    this.strip?.dispose();
  }
}

/** A frame without her (the title and the overview): NaN where she has nothing to give, 0 for her steps and intent. */
export function withoutCourier(row: MotionRow): MotionRow {
  row.x = NaN; row.y = NaN; row.z = NaN; row.heading = NaN; row.speed = NaN; row.grounded = NaN;
  row.steps = 0; row.alpha = 0; row.intent = 0;
  row.camYaw = NaN; row.camPitch = NaN; row.camDist = NaN;
  return row;
}

/** Watch for long animation frames where the browser reports them (Chrome's Long Animation Frames API); null elsewhere. */
function observeLongFrames(note: (start: number, duration: number, blockingDuration: number) => void): PerformanceObserver | null {
  if (typeof PerformanceObserver === "undefined" || !PerformanceObserver.supportedEntryTypes?.includes("long-animation-frame")) return null;
  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        note(entry.startTime, entry.duration, (entry as PerformanceEntry & { blockingDuration?: number }).blockingDuration ?? 0);
      }
    });
    observer.observe({ type: "long-animation-frame" });
    return observer;
  } catch {
    return null;
  }
}

/** The strip: the last `frames` frame intervals as bars, its size in CSS pixels, and how often (ms) its label is rewritten. */
const STRIP = { frames: 180, width: 260, height: 56, labelEvery: 250 } as const;
/** Its colours: steady frames, slow ones (over 1.5 times the median), hitches (over 2.5 times), the guides and the text. */
const STRIP_INK = {
  back: "rgba(14, 20, 26, 0.78)", steady: "#8fd3a8", slow: "#f2c14e", hitch: "#ef6f5e", guide: "rgba(255, 255, 255, 0.4)", text: "#f4efe3",
} as const;
/** Refresh rates screens commonly run at (Hz), for the strip's guess. */
const REFRESH_RATES = [24, 30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 175, 180, 200, 240, 360] as const;

/** The common refresh rate nearest to a frame interval of `ms` (the strip's guess at the screen's), or 0 without one. */
export function refreshGuess(ms: number): number {
  if (!(ms > 0)) return 0;
  const hz = 1000 / ms;
  let best: number = REFRESH_RATES[0];
  for (const rate of REFRESH_RATES) if (Math.abs(rate - hz) < Math.abs(best - hz)) best = rate;
  return best;
}

/**
 * The on-screen strip: the latest frame intervals as bars (oldest on the left), guides at one, two and three times
 * their median, and a label with the median and a guess at the screen's refresh rate. It is drawn in the screen's own
 * pixels, so it stays sharp, and redrawn every frame without allocating; only the label is rewritten, at most four
 * times a second. It sits in a closed shadow root, so tools and tests that look for the page's canvas still find only
 * the game's.
 */
class IntervalStrip {
  private readonly host: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D | null;
  /** The intervals (ms) as a ring, NaN where none has come yet, and a copy to sort for the median. */
  private readonly intervals = new Float64Array(STRIP.frames).fill(NaN);
  private readonly sorted = new Float64Array(STRIP.frames);
  private next = 0;
  private filled = 0;
  private last = NaN;
  private median = NaN;
  private label = "measuring frames";
  private labelAt = -Infinity;
  /** Screen pixels to a CSS pixel, as the canvas was last sized. */
  private scale = 1;

  constructor(doc: Document) {
    this.host = doc.createElement("div");
    this.host.setAttribute("aria-hidden", "true");
    this.host.style.cssText = `position:fixed;left:8px;bottom:8px;width:${STRIP.width}px;height:${STRIP.height}px;pointer-events:none;z-index:2147483000`;
    this.canvas = doc.createElement("canvas");
    this.canvas.style.cssText = "display:block;width:100%;height:100%;border-radius:4px";
    (this.host.attachShadow?.({ mode: "closed" }) ?? this.host).appendChild(this.canvas);
    doc.body.appendChild(this.host);
    this.context = this.canvas.getContext("2d");
    this.fit();
  }

  push(t: number): void {
    const last = this.last;
    this.last = t;
    // The first frame (and any timestamp that does not move forward) has no interval to show.
    if (t > last) {
      this.intervals[this.next] = t - last;
      this.next = (this.next + 1) % STRIP.frames;
      if (this.filled < STRIP.frames) this.filled += 1;
    }
    if (t - this.labelAt >= STRIP.labelEvery) this.relabel(t);
    this.draw();
  }

  dispose(): void { this.host.remove(); }

  /** Size the canvas to the screen's own pixels, so bars and text stay sharp. */
  private fit(): void {
    this.scale = globalThis.devicePixelRatio || 1;
    this.canvas.width = Math.round(STRIP.width * this.scale);
    this.canvas.height = Math.round(STRIP.height * this.scale);
    // Resizing a canvas resets its drawing state, the font with it.
    if (this.context) this.context.font = `${Math.round(10 * this.scale)}px ui-monospace, Consolas, monospace`;
  }

  /** The median and the refresh guess, from a sorted copy of the intervals (NaN, where none has come yet, sorts last). */
  private relabel(t: number): void {
    this.labelAt = t;
    if ((globalThis.devicePixelRatio || 1) !== this.scale) this.fit();
    const n = this.filled;
    if (n === 0) return;
    const sorted = this.sorted;
    sorted.set(this.intervals);
    sorted.sort();
    this.median = n % 2 === 1 ? sorted[(n - 1) / 2]! : (sorted[n / 2 - 1]! + sorted[n / 2]!) / 2;
    // The quickest tenth of the frames took one refresh each, even where most take two.
    const refresh = refreshGuess(sorted[Math.floor((n - 1) * 0.1)]!);
    this.label = `median ${this.median.toFixed(1)} ms · ~${refresh} Hz`;
  }

  private draw(): void {
    const context = this.context;
    if (!context) return;
    const { width, height } = this.canvas;
    const scale = this.scale;
    context.clearRect(0, 0, width, height);
    context.fillStyle = STRIP_INK.back;
    context.fillRect(0, 0, width, height);
    const median = this.median;
    if (median > 0) {
      // The bars rise from the bottom through the space under the label, which spans 3.5 times the median.
      const plot = height - Math.round(14 * scale);
      const full = median * 3.5;
      const n = this.filled;
      let ink = "";
      for (let i = 0; i < n; i += 1) {
        const interval = this.intervals[(this.next - n + i + STRIP.frames) % STRIP.frames]!;
        const left = Math.round((STRIP.frames - n + i) * width / STRIP.frames);
        const right = Math.round((STRIP.frames - n + i + 1) * width / STRIP.frames);
        const tall = Math.max(1, Math.round(Math.min(1, interval / full) * plot));
        const colour = interval > median * 2.5 ? STRIP_INK.hitch : interval > median * 1.5 ? STRIP_INK.slow : STRIP_INK.steady;
        if (colour !== ink) { context.fillStyle = colour; ink = colour; }
        context.fillRect(left, height - tall, Math.max(1, right - left), tall);
      }
      context.fillStyle = STRIP_INK.guide;
      const line = Math.max(1, Math.round(scale));
      for (let k = 1; k <= 3; k += 1) context.fillRect(0, height - Math.round(plot * k / 3.5), width, line);
    }
    context.fillStyle = STRIP_INK.text;
    context.fillText(this.label, Math.round(5 * scale), Math.round(11 * scale));
  }
}
