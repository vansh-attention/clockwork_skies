import { describe, expect, it } from "vitest";
import { GPU_PASSES, GpuTimer, type GpuPass } from "./gpuTimer";
import { MotionProbe } from "./motionProbe";

const EXTENSION = { TIME_ELAPSED_EXT: 0x88bf, GPU_DISJOINT_EXT: 0x8fbb };
const QUERY_RESULT = 0x8866;
const QUERY_RESULT_AVAILABLE = 0x8867;
type Query = { id: number; available: boolean; result: number };

/**
 * A WebGL2 context with the timer extension, as far as GpuTimer uses one. Like a real one it allows a single running
 * TIME_ELAPSED query (a second begin is an error), and a query's time is ready only once `finish` says the GPU is done.
 */
function fakeGl(withExtension = true) {
  const log: string[] = [];
  const errors: string[] = [];
  const live = new Set<Query>();
  let ended: Query[] = [];
  let active: Query | null = null;
  let made = 0;
  let disjoint = false;
  const gl = {
    QUERY_RESULT, QUERY_RESULT_AVAILABLE,
    getExtension: (name: string) => (withExtension && name === "EXT_disjoint_timer_query_webgl2" ? EXTENSION : null),
    createQuery: () => { const query = { id: made, available: false, result: 0 }; made += 1; live.add(query); return query; },
    deleteQuery: (query: Query) => { live.delete(query); },
    beginQuery: (_target: number, query: Query) => {
      if (active) errors.push(`began ${query.id} while ${active.id} was running`);
      if (!live.has(query)) errors.push(`began deleted query ${query.id}`);
      query.available = false;
      active = query;
      log.push(`begin ${query.id}`);
    },
    endQuery: () => {
      if (!active) { errors.push("ended with nothing running"); return; }
      ended.push(active);
      log.push(`end ${active.id}`);
      active = null;
    },
    getQueryParameter: (query: Query, name: number) => (name === QUERY_RESULT_AVAILABLE ? query.available : query.result),
    getParameter: (name: number) => {
      if (name !== EXTENSION.GPU_DISJOINT_EXT) return null;
      const value = disjoint;
      disjoint = false;
      return value;
    },
  };
  return {
    gl: gl as unknown as WebGL2RenderingContext, log, errors, live,
    get made() { return made; },
    /** The GPU finishes every query ended so far; the nth of them (oldest first) took `ms(n)` milliseconds. */
    finish(ms: (index: number) => number) {
      ended.forEach((query, index) => { query.available = true; query.result = ms(index) * 1e6; });
      ended = [];
    },
    /** The GPU's clock jumped (a disjoint event): times taken across it mean nothing. */
    hiccup() { disjoint = true; },
  };
}

describe("GpuTimer: one query a frame (the default)", () => {
  it("times the whole frame with one query and reads it a few frames later, as before", () => {
    const fake = fakeGl();
    const timer = new GpuTimer(fake.gl);
    expect(timer.supported).toBe(true);
    timer.begin();
    timer.end();
    expect(fake.log).toEqual(["begin 0", "end 0"]);
    expect(timer.latest).toBeNull();
    fake.finish(() => 7.5);
    timer.begin();
    timer.end();
    expect(timer.latest).toBe(7.5);
    // The query read is deleted; the frame just timed still waits.
    expect(fake.live.size).toBe(1);
    expect(timer.passes()).toBeNull();
    expect(fake.errors).toEqual([]);
  });

  it("ignores pass reports, and drops frames while eight still wait", () => {
    const fake = fakeGl();
    const timer = new GpuTimer(fake.gl);
    for (let frame = 0; frame < 20; frame += 1) {
      timer.begin(frame);
      timer.pass("painted");
      timer.end();
    }
    expect(fake.log.filter((entry) => entry.startsWith("begin"))).toHaveLength(8);
    expect(fake.live.size).toBe(8);
    expect(fake.errors).toEqual([]);
  });

  it("throws away times taken across a GPU hiccup", () => {
    const fake = fakeGl();
    const timer = new GpuTimer(fake.gl);
    timer.begin();
    timer.end();
    fake.finish(() => 4);
    fake.hiccup();
    timer.begin();
    timer.end();
    expect(timer.latest).toBeNull();
  });

  it("does nothing where the browser cannot time the GPU", () => {
    const fake = fakeGl(false);
    const timer = new GpuTimer(fake.gl, true);
    expect(timer.supported).toBe(false);
    timer.begin(0);
    for (const pass of GPU_PASSES) timer.pass(pass);
    timer.end();
    expect(fake.log).toEqual([]);
    expect(timer.latest).toBeNull();
    expect(new GpuTimer(null).supported).toBe(false);
  });
});

describe("GpuTimer: a query per pass (debug)", () => {
  function rig() {
    const fake = fakeGl();
    const timer = new GpuTimer(fake.gl, true);
    const arrived: Array<[number, number[]]> = [];
    timer.onFrame = (tag, ms) => arrived.push([tag, Array.from(ms)]);
    const frame = (tag: number, passes: readonly GpuPass[] = GPU_PASSES) => {
      timer.begin(tag);
      for (const pass of passes) timer.pass(pass);
      timer.end();
    };
    return { fake, timer, arrived, frame };
  }
  const PASS_MS = [0.5, 6, 2, 1, 0.25];

  it("times each pass with its own query, one after the other, never two at once", () => {
    const { fake, frame } = rig();
    frame(0);
    expect(fake.log).toEqual(["begin 0", "end 0", "begin 1", "end 1", "begin 2", "end 2", "begin 3", "end 3", "begin 4", "end 4"]);
    expect(fake.errors).toEqual([]);
  });

  it("gives the passes' sum as the frame's time, keeps each pass, and names the frame they belong to", () => {
    const { fake, timer, arrived, frame } = rig();
    frame(10);
    expect(timer.latest).toBeNull();
    fake.finish((index) => PASS_MS[index]!);
    frame(11);
    expect(timer.latest).toBe(9.75);
    expect(Array.from(timer.passMs)).toEqual(PASS_MS);
    expect(timer.passes()).toEqual({ prepass: 0.5, painted: 6, line: 2, smooth: 1, overlay: 0.25 });
    expect(arrived).toEqual([[10, PASS_MS]]);
  });

  it("counts a pass that did not run as no time", () => {
    const { fake, timer, frame } = rig();
    frame(0, ["painted", "line"]);
    fake.finish((index) => [5, 1.5][index]!);
    frame(1);
    expect(Array.from(timer.passMs)).toEqual([0, 5, 1.5, 0, 0]);
    expect(timer.latest).toBe(6.5);
  });

  it("waits until every pass of a frame has finished", () => {
    const { fake, timer, arrived, frame } = rig();
    timer.begin(0);
    timer.pass("prepass");
    timer.pass("painted");
    // Only the first pass is done by the time the next frame looks.
    fake.finish(() => 1);
    timer.pass("line");
    timer.end();
    frame(1);
    expect(timer.latest).toBeNull();
    fake.finish(() => 2);
    frame(2);
    expect(arrived).toEqual([[0, [1, 2, 2, 0, 0]], [1, [2, 2, 2, 2, 2]]]);
    expect(timer.latest).toBe(10);
  });

  it("reuses its queries rather than making new ones every frame", () => {
    const { fake, timer, frame } = rig();
    for (let tag = 0; tag < 50; tag += 1) {
      frame(tag);
      fake.finish(() => 1);
    }
    expect(timer.latest).toBe(5);
    expect(fake.made).toBeLessThanOrEqual(8 * GPU_PASSES.length);
    expect(fake.errors).toEqual([]);
  });

  it("throws away frames a GPU hiccup touched", () => {
    const { fake, timer, arrived, frame } = rig();
    frame(1);
    frame(2);
    fake.finish(() => 3);
    fake.hiccup();
    frame(3);
    expect(timer.latest).toBeNull();
    expect(arrived).toEqual([]);
    fake.finish(() => 1);
    frame(4);
    expect(timer.latest).toBe(5);
    expect(arrived.map(([tag]) => tag)).toEqual([3]);
  });

  it("lets at most eight frames' queries wait, so the cap scales with the passes", () => {
    const { fake, timer, arrived, frame } = rig();
    for (let tag = 0; tag < 20; tag += 1) frame(tag);
    expect(fake.log.filter((entry) => entry.startsWith("begin"))).toHaveLength(8 * GPU_PASSES.length);
    expect(fake.live.size).toBe(8 * GPU_PASSES.length);
    fake.finish(() => 1);
    frame(20);
    expect(arrived.map(([tag]) => tag)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    // Timing goes on once the waiting frames are read.
    expect(fake.log.filter((entry) => entry.startsWith("begin"))).toHaveLength(9 * GPU_PASSES.length);
    expect(fake.errors).toEqual([]);
  });

  it("hands each frame's times to the motion probe's row for that frame, wired as the scene wires them", () => {
    const fake = fakeGl();
    const timer = new GpuTimer(fake.gl, true);
    const probe = new MotionProbe({ capacity: 16, passes: true });
    timer.onFrame = (frame, ms) => probe.resolvePasses(frame, ms);
    // What CityScene.animate does each frame.
    const draw = (t: number) => {
      timer.begin(probe.nextFrame);
      for (const pass of GPU_PASSES) timer.pass(pass);
      timer.end();
      probe.row.t = t;
      probe.record(probe.row);
    };
    draw(0);
    probe.start();
    draw(1);
    draw(2);
    // The three frames' passes finish: the first frame's take 1..5 ms, the second's 11..15, the third's 21..25.
    fake.finish((index) => (index % 5) + 1 + Math.floor(index / 5) * 10);
    draw(3);
    const passes = probe.read().passes!;
    expect(probe.read().columns.t).toEqual([1, 2, 3]);
    expect(passes.prepass).toEqual([11, 21, -1]);
    expect(passes.painted).toEqual([12, 22, -1]);
    expect(passes.overlay).toEqual([15, 25, -1]);
  });

  it("ignores passes reported outside a frame and deletes every query on dispose", () => {
    const { fake, timer, frame } = rig();
    timer.pass("painted");
    expect(fake.log).toEqual([]);
    frame(0);
    timer.begin(1);
    timer.pass("prepass");
    timer.dispose();
    expect(fake.live.size).toBe(0);
    expect(fake.errors).toEqual([]);
  });
});
