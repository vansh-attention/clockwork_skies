import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IslandAudio, type SoundFrame } from "./IslandAudio";

class FakeParam {
  value = 0;
  setValueAtTime = vi.fn(); linearRampToValueAtTime = vi.fn(); exponentialRampToValueAtTime = vi.fn(); setTargetAtTime = vi.fn();
}
class FakeNode {
  type = "sine"; buffer: unknown = null; loop = false; onended: (() => void) | null = null;
  gain = new FakeParam(); frequency = new FakeParam(); Q = new FakeParam(); pan = new FakeParam(); playbackRate = new FakeParam();
  threshold = new FakeParam(); knee = new FakeParam(); ratio = new FakeParam(); attack = new FakeParam(); release = new FakeParam();
  connect = vi.fn((node: unknown) => node); disconnect = vi.fn(); start = vi.fn(); stop = vi.fn();
  constructor(readonly kind: string) {}
}
class FakeContext {
  currentTime = 0; sampleRate = 8000; state = "running"; destination = new FakeNode("destination");
  nodes: FakeNode[] = [];
  private make(kind: string) { const node = new FakeNode(kind); this.nodes.push(node); return node; }
  createGain = () => this.make("gain");
  createOscillator = () => this.make("oscillator");
  createBiquadFilter = () => this.make("filter");
  createBufferSource = () => this.make("noise");
  createStereoPanner = () => this.make("panner");
  createDynamicsCompressor = () => this.make("compressor");
  createBuffer = (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) });
  /** As in a browser, the sound card is awake only once the promise settles. */
  resume = vi.fn(() => Promise.resolve().then(() => { this.state = "running"; }));
  close = vi.fn(async () => {});
  count(kind: string) { return this.nodes.filter((node) => node.kind === kind).length; }
  /** The master level is the first gain made. */
  get master() { return this.nodes.find((node) => node.kind === "gain")!; }
}

let contexts: FakeContext[] = [];
/** Whether a newly made sound card starts awake. */
let awake = true;
beforeEach(() => {
  contexts = []; awake = true;
  vi.stubGlobal("AudioContext", class extends FakeContext { constructor() { super(); if (!awake) this.state = "suspended"; contexts.push(this); } });
});
afterEach(() => vi.unstubAllGlobals());

const frame = (over: Partial<SoundFrame["mix"]> = {}, pets: SoundFrame["pets"] = []): SoundFrame => ({
  mix: { sea: 0, river: 0, garden: 0, market: 0, works: 0, bells: 0, air: 0, music: 0, band: { gain: 0, pan: 0 }, ...over }, pets,
});
/** Every level ever asked of any gain, as [level, when, ease]. */
const targets = (context: FakeContext) => context.nodes.filter((node) => node.kind === "gain").flatMap((node) => node.gain.setTargetAtTime.mock.calls);

it("makes no sound before the first press, and one sound card however many presses follow", () => {
  const audio = new IslandAudio();
  audio.play("click");
  audio.update(frame({ sea: 1 }));
  audio.footstep("stone");
  expect(contexts).toHaveLength(0);
  audio.unlock(); audio.unlock();
  expect(contexts).toHaveLength(1);
  expect(contexts[0]!.master.gain.value).toBe(0);
});

it("stays silent, without failing, where the browser has no Web Audio", () => {
  vi.stubGlobal("AudioContext", undefined);
  const audio = new IslandAudio();
  expect(() => { audio.unlock(); audio.play("click"); audio.update(frame()); audio.dispose(); }).not.toThrow();
});

it("eases the master level in on the first frame of sound", () => {
  const audio = new IslandAudio({ volume: 0.5 });
  audio.unlock();
  const context = contexts[0]!;
  expect(context.master.gain.setTargetAtTime).not.toHaveBeenCalled();
  audio.update(frame());
  expect(context.master.gain.setTargetAtTime).toHaveBeenCalledTimes(1);
  const [level, , ease] = context.master.gain.setTargetAtTime.mock.calls[0]!;
  expect(level).toBeCloseTo(0.425);
  expect(ease).toBeCloseTo(2 / 3);
});

it("moves a bed only when its level changes", () => {
  const audio = new IslandAudio();
  audio.unlock();
  const context = contexts[0]!;
  audio.update(frame({ sea: 1 }));
  const sea = () => targets(context).filter(([level, , ease]) => level === 1 && ease === 0.35).length;
  expect(sea()).toBe(1);
  audio.update(frame({ sea: 1 }));
  audio.update(frame({ sea: 1.002 }));
  expect(sea()).toBe(1);
  audio.update(frame({ sea: 0.5 }));
  expect(targets(context).some(([level, , ease]) => level === 0.5 && ease === 0.35)).toBe(true);
});

it("will not repeat a short sound within its least gap", () => {
  const audio = new IslandAudio();
  audio.unlock();
  const context = contexts[0]!;
  const before = context.count("oscillator");
  audio.play("hover"); audio.play("hover");
  expect(context.count("oscillator")).toBe(before + 1);
  context.currentTime = 0.1;
  audio.play("hover");
  expect(context.count("oscillator")).toBe(before + 2);
});

it("fades out when muted or hidden, makes nothing meanwhile, and fades back", () => {
  const audio = new IslandAudio();
  audio.unlock();
  const context = contexts[0]!;
  audio.update(frame());
  audio.setMuted(true);
  expect(context.master.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 0, 1 / 3);
  const made = context.nodes.length;
  audio.play("whoosh"); audio.footstep("grass"); audio.update(frame({ music: 1, garden: 1 }));
  expect(context.nodes.length).toBe(made);
  audio.setMuted(false);
  expect(context.master.gain.setTargetAtTime.mock.lastCall![0]).toBeCloseTo(0.85);
  audio.setVisible(false);
  expect(context.master.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 0, 0.5);
  audio.setVisible(true);
  expect(context.master.gain.setTargetAtTime.mock.lastCall![2]).toBeCloseTo(2 / 3);
});

it("starts muted when asked to", () => {
  const audio = new IslandAudio({ muted: true });
  audio.unlock();
  audio.update(frame());
  expect(audio.isMuted).toBe(true);
  expect(contexts[0]!.master.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 0, expect.any(Number));
});

it("keeps a sound asked for while the sound card wakes, and plays it once awake", async () => {
  awake = false;
  const audio = new IslandAudio();
  audio.unlock();
  const context = contexts[0]!;
  const before = context.count("noise");
  audio.play("whoosh"); audio.play("whoosh");
  expect(context.count("noise")).toBe(before);
  await context.resume.mock.results[0]!.value;
  await Promise.resolve();
  expect(context.count("noise")).toBe(before + 1);
});

it("makes a footstep for each kind of ground, a little to one side", () => {
  const audio = new IslandAudio();
  audio.unlock();
  const context = contexts[0]!;
  for (const ground of ["stone", "grass", "deck"] as const) {
    const made = context.nodes.length;
    audio.footstep(ground, 1, 1);
    expect(context.nodes.length).toBeGreaterThan(made);
  }
  expect(context.nodes.filter((node) => node.kind === "panner").some((node) => node.pan.value === 0.1)).toBe(true);
});

it("plays music a little ahead of time, and never a backlog after a long pause", () => {
  const audio = new IslandAudio();
  audio.unlock();
  const context = contexts[0]!;
  const plucks = () => context.nodes.filter((node) => node.kind === "oscillator" && node.type === "triangle").length;
  audio.update(frame({ music: 1 }));
  expect(plucks()).toBe(0);
  context.currentTime = 2.2;
  audio.update(frame({ music: 1 }));
  expect(plucks()).toBe(1);
  // A minute hidden: the music picks up from now.
  context.currentTime = 62;
  audio.update(frame({ music: 1 }));
  expect(plucks()).toBeLessThan(4);
  const starts = context.nodes.filter((node) => node.kind === "oscillator" && node.type === "triangle").map((node) => node.start.mock.calls[0]![0] as number);
  expect(Math.min(...starts.slice(1))).toBeGreaterThan(62);
});

it("plays the bandstand's tune only within earshot of it", () => {
  const audio = new IslandAudio();
  audio.unlock();
  const context = contexts[0]!;
  audio.update(frame());
  const quiet = context.count("oscillator");
  audio.update(frame({ band: { gain: 0.8, pan: 0.3 } }));
  expect(context.count("oscillator")).toBeGreaterThan(quiet);
  expect(context.nodes.filter((node) => node.kind === "panner")[0]!.pan.setTargetAtTime).toHaveBeenLastCalledWith(0.3, 0, 0.1);
});

it("lets a pet call only after it has been near a while, and not again at once", () => {
  const audio = new IslandAudio();
  audio.unlock();
  const context = contexts[0]!;
  const near = frame({}, [{ id: "animal-ginger", species: "cat", heard: { gain: 0.9, pan: 0 } }, { id: "animal-corgi", species: "dog", heard: { gain: 0, pan: 0 } }]);
  audio.update(near);
  const saws = () => context.nodes.filter((node) => node.kind === "oscillator" && node.type === "sawtooth").length;
  const standing = saws();
  audio.update(near);
  expect(saws()).toBe(standing);
  context.currentTime = 6;
  audio.update(near);
  expect(saws()).toBe(standing + 1);
  context.currentTime = 6.5;
  audio.update(near);
  expect(saws()).toBe(standing + 1);
});

it("unhooks a finished voice", () => {
  const audio = new IslandAudio();
  audio.unlock();
  const context = contexts[0]!;
  const made = context.nodes.length;
  audio.play("click");
  const voice = context.nodes.slice(made);
  for (const node of voice) node.onended?.();
  for (const node of voice) expect(node.disconnect).toHaveBeenCalled();
});

it("stops everything on dispose and can start again", () => {
  const audio = new IslandAudio();
  audio.unlock();
  const context = contexts[0]!;
  const standing = context.nodes.filter((node) => node.start.mock.calls.length > 0);
  expect(standing.length).toBeGreaterThan(10);
  audio.dispose(); audio.dispose();
  expect(context.close).toHaveBeenCalledTimes(1);
  for (const node of standing) expect(node.stop).toHaveBeenCalledTimes(1);
  expect(context.master.disconnect).toHaveBeenCalled();
  audio.unlock();
  expect(contexts).toHaveLength(2);
});
