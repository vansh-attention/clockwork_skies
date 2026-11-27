/**
 * How long the GPU spends drawing a frame, where the browser can tell us (EXT_disjoint_timer_query_webgl2: desktop
 * Chrome and Edge). A frame's time arrives a few frames late, and never blocks. Where the extension is missing,
 * `latest` stays null and callers fall back to the frame rate.
 *
 * The frame rate alone hides the load behind vertical sync: a frame that takes 9 ms and one that takes 13 ms both
 * show as 72 frames a second on a 144 Hz screen. This reads the real cost, so the resolution can follow it.
 *
 * Per pass (`perPass`, the debug view): WebGL allows only one timer query at a time, so a query per composer pass
 * cannot sit inside the frame's. Instead each pass gets its own, begun as the last one ends (see
 * IllustratedComposer.setPassHook), and their sum stands for the frame: `latest` means the same either way.
 */
type TimerExtension = { readonly TIME_ELAPSED_EXT: number; readonly GPU_DISJOINT_EXT: number };

/** The composer's passes in drawing order (IllustratedComposer.setPassHook); per-pass times are kept in this order. */
export const GPU_PASSES = ["prepass", "painted", "line", "smooth", "overlay"] as const;
export type GpuPass = (typeof GPU_PASSES)[number];
const PASS_INDEX: Readonly<Record<GpuPass, number>> = { prepass: 0, painted: 1, line: 2, smooth: 3, overlay: 4 };
const PASSES = GPU_PASSES.length;

/** Queries still waiting for their result are dropped beyond this many (a stalled driver must not grow the list). */
const MAX_PENDING = 8;

export class GpuTimer {
  /** The most recent finished frame, in milliseconds; null until one arrives, and always null when unsupported. */
  latest: number | null = null;
  /** Per pass: the most recent finished frame's milliseconds for each pass, in GPU_PASSES order (0 for one it skipped). */
  readonly passMs = new Float64Array(PASSES);
  /** Per pass: called as each frame's times arrive, with the tag its begin() was given (passMs is reused: copy what is kept). */
  onFrame: ((tag: number, passMs: Float64Array) => void) | null = null;
  private readonly extension: TimerExtension | null;
  private active: WebGLQuery | null = null;
  private pending: WebGLQuery[] = [];
  /**
   * Per pass: a ring of MAX_PENDING frames waiting for their times, each with a query per pass (made once and reused,
   * so timing allocates nothing), which pass each query timed, how many a frame used and its tag. The cap counts
   * frames here, so it scales with the passes: up to MAX_PENDING times GPU_PASSES.length queries wait at once.
   */
  private readonly passQueries: (WebGLQuery | null)[];
  private readonly passOf = new Uint8Array(MAX_PENDING * PASSES);
  private readonly passesUsed = new Uint8Array(MAX_PENDING);
  private readonly frameTags = new Float64Array(MAX_PENDING);
  private readonly frameMs = new Float64Array(PASSES);
  private oldest = 0;
  private waiting = 0;
  /** Per pass: the frame being timed now (its place in the ring), or -1. */
  private open = -1;

  constructor(private readonly gl: WebGL2RenderingContext | null | undefined, readonly perPass = false) {
    let extension: TimerExtension | null = null;
    try {
      extension = (gl?.getExtension?.("EXT_disjoint_timer_query_webgl2") as TimerExtension | null) ?? null;
    } catch {
      extension = null;
    }
    this.extension = extension;
    this.passQueries = perPass ? new Array<WebGLQuery | null>(MAX_PENDING * PASSES).fill(null) : [];
  }

  get supported(): boolean { return this.extension !== null; }

  /** Call before the frame's first draw. Per pass, `tag` names the frame to onFrame when its times arrive. */
  begin(tag = -1): void {
    const { gl, extension } = this;
    if (!gl || !extension || this.active) return;
    if (this.perPass) { this.openFrame(tag); return; }
    this.collect();
    if (this.pending.length >= MAX_PENDING) return;
    const query = gl.createQuery();
    if (!query) return;
    gl.beginQuery(extension.TIME_ELAPSED_EXT, query);
    this.active = query;
  }

  /** Per pass: the composer is starting `pass`, so the last pass's query ends and this one's begins (never two at once). */
  pass(pass: GpuPass): void {
    const { gl, extension, open } = this;
    if (!gl || !extension || open < 0) return;
    const used = this.passesUsed[open]!;
    // A frame that reports more passes than there are keeps timing its last one.
    if (used >= PASSES) return;
    if (this.active) gl.endQuery(extension.TIME_ELAPSED_EXT);
    this.active = null;
    const slot = open * PASSES + used;
    const query = this.passQueries[slot] ??= gl.createQuery();
    if (!query) return;
    gl.beginQuery(extension.TIME_ELAPSED_EXT, query);
    this.active = query;
    this.passOf[slot] = PASS_INDEX[pass];
    this.passesUsed[open] = used + 1;
  }

  /** Call after the frame's last draw. */
  end(): void {
    if (this.perPass) { this.closeFrame(); return; }
    const { gl, extension } = this;
    if (!gl || !extension || !this.active) return;
    gl.endQuery(extension.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
  }

  /** Per pass: the latest finished frame's milliseconds by pass, as a new object (for diagnostics); null until one arrives. */
  passes(): Record<GpuPass, number> | null {
    if (!this.perPass || this.latest === null) return null;
    return Object.fromEntries(GPU_PASSES.map((pass, index) => [pass, this.passMs[index]!])) as Record<GpuPass, number>;
  }

  /** Per pass: read what has arrived, then take the next place in the ring, unless MAX_PENDING frames still wait. */
  private openFrame(tag: number): void {
    this.collectPasses();
    this.open = -1;
    if (this.waiting >= MAX_PENDING) return;
    const frame = (this.oldest + this.waiting) % MAX_PENDING;
    this.passesUsed[frame] = 0;
    this.frameTags[frame] = tag;
    this.open = frame;
  }

  /** Per pass: end the last pass's query; a frame that timed anything joins the ring to wait for its times. */
  private closeFrame(): void {
    const { gl, extension, open } = this;
    this.open = -1;
    if (!gl || !extension || open < 0) return;
    if (this.active) gl.endQuery(extension.TIME_ELAPSED_EXT);
    this.active = null;
    if (this.passesUsed[open]! > 0) this.waiting += 1;
  }

  /**
   * Per pass: take every frame whose passes have all finished, oldest first. A GPU hiccup (disjoint) since the last
   * look spoils every frame still waiting (each was being timed across it), so those are thrown away.
   */
  private collectPasses(): void {
    const { gl, extension } = this;
    if (!gl || !extension) return;
    if (gl.getParameter(extension.GPU_DISJOINT_EXT) as boolean) {
      this.oldest = (this.oldest + this.waiting) % MAX_PENDING;
      this.waiting = 0;
      return;
    }
    const ms = this.frameMs;
    while (this.waiting > 0) {
      const frame = this.oldest;
      const used = this.passesUsed[frame]!;
      const first = frame * PASSES;
      for (let i = 0; i < used; i += 1) {
        if (!gl.getQueryParameter(this.passQueries[first + i]!, gl.QUERY_RESULT_AVAILABLE)) return;
      }
      ms.fill(0);
      let total = 0;
      for (let i = 0; i < used; i += 1) {
        const nanoseconds = gl.getQueryParameter(this.passQueries[first + i]!, gl.QUERY_RESULT) as number;
        if (!Number.isFinite(nanoseconds) || nanoseconds < 0) { total = NaN; break; }
        const pass = this.passOf[first + i]!;
        ms[pass] = ms[pass]! + nanoseconds / 1e6;
        total += nanoseconds / 1e6;
      }
      this.oldest = (frame + 1) % MAX_PENDING;
      this.waiting -= 1;
      if (Number.isNaN(total)) continue;
      this.passMs.set(ms);
      this.latest = total;
      this.onFrame?.(this.frameTags[frame]!, this.passMs);
    }
  }

  /** Read every finished query, oldest first; a result taken across a GPU hiccup (disjoint) is thrown away. */
  private collect(): void {
    const { gl, extension } = this;
    if (!gl || !extension) return;
    const disjoint = gl.getParameter(extension.GPU_DISJOINT_EXT) as boolean;
    while (this.pending.length > 0) {
      const query = this.pending[0]!;
      if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
      if (!disjoint) {
        const nanoseconds = gl.getQueryParameter(query, gl.QUERY_RESULT) as number;
        if (Number.isFinite(nanoseconds) && nanoseconds >= 0) this.latest = nanoseconds / 1e6;
      }
      gl.deleteQuery(query);
      this.pending.shift();
    }
  }

  dispose(): void {
    const { gl, extension } = this;
    if (!gl) return;
    if (this.active && extension) {
      try { gl.endQuery(extension.TIME_ELAPSED_EXT); } catch { /* the context may already be gone */ }
      // Per pass, the running query is one of the ring's, deleted with them below.
      if (!this.perPass) gl.deleteQuery(this.active);
    }
    for (const query of this.pending) gl.deleteQuery(query);
    for (const query of this.passQueries) if (query) gl.deleteQuery(query);
    this.passQueries.fill(null);
    this.active = null;
    this.pending = [];
    this.waiting = 0;
    this.open = -1;
  }
}
