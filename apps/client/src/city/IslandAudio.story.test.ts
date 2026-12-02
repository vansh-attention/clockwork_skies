import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IslandAudio, type IslandAudioOptions, type OneShot, type SoundFrame } from "./IslandAudio";

/**
 * The story's sounds: six short cues, and a story's say over the band and the bells (setStory). Nobody can hear a
 * test, so these check what the sound card is asked for: when, for how long, how loud and at what pitch. The rule
 * guarded above all is that an island never told a story sounds exactly as it did before a story could be told.
 *
 * The sound card is the same stand-in as IslandAudio.test.ts has: every node remembers what was asked of it.
 */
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
  resume = vi.fn(() => Promise.resolve().then(() => { this.state = "running"; }));
  close = vi.fn(async () => {});
  /** The master level is the first gain made. */
  get master() { return this.nodes.find((node) => node.kind === "gain")!; }
}

let contexts: FakeContext[] = [];
beforeEach(() => {
  contexts = [];
  vi.stubGlobal("AudioContext", class extends FakeContext { constructor() { super(); contexts.push(this); } });
});
afterEach(() => vi.unstubAllGlobals());

const frame = (over: Partial<SoundFrame["mix"]> = {}, pets: SoundFrame["pets"] = []): SoundFrame => ({
  mix: { sea: 0, river: 0, garden: 0, market: 0, works: 0, bells: 0, air: 0, music: 0, band: { gain: 0, pan: 0 }, ...over }, pets,
});

const STORY_CUES = ["chime", "beatTick", "bellPull", "quarters", "engine", "farewell"] as const satisfies readonly OneShot[];
const OLD_CUES = ["whoosh", "zoomIn", "zoomOut", "jump", "land", "hover", "click", "paperOpen", "paperClose", "arrive", "select"] as const satisfies readonly OneShot[];
/** The level every envelope starts from and dies away to (IslandAudio.ts, SILENT). */
const SILENT = 0.0001;
const midi = (note: number) => 440 * 2 ** ((note - 69) / 12);
const semitones = (from: number, to: number) => Math.round(12 * Math.log2(to / from));

/** An island with its sound awake, and the sound card it was given. */
function island(options?: IslandAudioOptions) {
  const audio = new IslandAudio(options);
  audio.unlock();
  return { audio, context: contexts[contexts.length - 1]! };
}
/** One short sound played on a fresh island at `now`: everything the sound card was asked to make for it. */
function voiceOf(name: OneShot, now = 0) {
  const { audio, context } = island();
  context.currentTime = now;
  const made = context.nodes.length;
  audio.play(name);
  return { audio, context, voice: context.nodes.slice(made) };
}

/** The four buses, as the file makes them: the gains that play into the master level. */
function busesOf(context: FakeContext) {
  const [ambience, effects, music, ui] = context.nodes.filter((node) => node.kind === "gain" && node.connect.mock.calls.some(([to]) => to === context.master));
  return { ambience: ambience!, effects: effects!, music: music!, ui: ui! };
}
/** What a node plays into. */
const into = (node: FakeNode) => node.connect.mock.calls[0]?.[0];
/** A note made by the file's `tone`: an oscillator playing into its own level, which plays into `out`. */
const noteInto = (node: FakeNode, out: FakeNode) => {
  const level = into(node);
  return node.kind === "oscillator" && level instanceof FakeNode && into(level) === out;
};
const notesInto = (context: FakeContext, out: FakeNode) => context.nodes.filter((node) => noteInto(node, out));
const levelOf = (note: FakeNode) => into(note) as FakeNode;
const startOf = (source: FakeNode) => source.start.mock.calls[0]![0] as number;
const pitchOf = (note: FakeNode) => note.frequency.setValueAtTime.mock.calls[0]![0] as number;
const peakOf = (note: FakeNode) => levelOf(note).gain.linearRampToValueAtTime.mock.calls[0]![0] as number;
/** When a note's level has died away to nothing. */
const diesAt = (note: FakeNode) => levelOf(note).gain.exponentialRampToValueAtTime.mock.calls[0]![1] as number;
/** When the last of a voice has stopped. */
const endOf = (voice: readonly FakeNode[]) => Math.max(...voice.filter((node) => node.start.mock.calls.length > 0).map((node) => {
  const [at, , length] = node.start.mock.calls[0]! as [number, number?, number?];
  return node.stop.mock.calls.length > 0 ? node.stop.mock.calls[0]![0] as number : at + (length ?? Infinity);
}));

type Struck = { at: number; pitch: number; peak: number; dies: number };
/**
 * A voice as the strokes in it: for each instant something pitched was struck, what was struck then, loudest first
 * (so the first of each stroke is its strike note).
 */
function strokesOf(voice: readonly FakeNode[]): Struck[][] {
  const notes = voice.filter((node) => node.kind === "oscillator").map((node) => ({ at: startOf(node), pitch: pitchOf(node), peak: peakOf(node), dies: diesAt(node) }));
  const times = [...new Set(notes.map((note) => note.at))].sort((a, b) => a - b);
  return times.map((at) => notes.filter((note) => note.at === at).sort((a, b) => b.peak - a.peak));
}
/** Seconds from its strike for a note to fall to one `factor`th of its loudest (its level dies away evenly, in decibels). */
const fallsIn = (note: Struck, factor: number) => (note.dies - note.at) * Math.log(factor) / Math.log(note.peak / SILENT);
/** How much of a stroke's sound lies above twice its strike note: the bright top that makes a bell sound far and thin. */
const brightness = (stroke: readonly Struck[]) => {
  const strike = stroke[0]!.pitch;
  const all = stroke.reduce((sum, note) => sum + note.peak, 0);
  return stroke.filter((note) => note.pitch > strike * 2.01).reduce((sum, note) => sum + note.peak, 0) / all;
};

/** The bells' bed, found by walking the listener up to the bells: the gain that is then asked for their level. */
function bellsBedOf(audio: IslandAudio, context: FakeContext): FakeNode {
  audio.update(frame({ bells: 0.77 }));
  return context.nodes.find((node) => node.kind === "gain" && node.gain.setTargetAtTime.mock.calls.some(([level, , ease]) => level === 0.77 && ease === 0.35))!;
}
/** The bandstand's own level: the gain that plays into the band's place between the ears (the first panner made). */
function bandOf(context: FakeContext): FakeNode {
  const place = context.nodes.find((node) => node.kind === "panner")!;
  return context.nodes.find((node) => node.kind === "gain" && node.connect.mock.calls.some(([to]) => to === place))!;
}

describe("the story's short sounds", () => {
  it.each(STORY_CUES)("schedules %s on the sound card, gently, and unhooks it when it has ended", (name) => {
    const now = 3;
    const { audio, context } = island();
    context.currentTime = now;
    const made = context.nodes.length;
    expect(() => audio.play(name)).not.toThrow();
    const voice = context.nodes.slice(made);
    const sources = voice.filter((node) => node.start.mock.calls.length > 0);
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) {
      expect(source.start).toHaveBeenCalledTimes(1);
      expect(startOf(source)).toBeGreaterThanOrEqual(now);
      expect(source.kind === "oscillator" || source.buffer !== null, "a noise source has the noise to play").toBe(true);
    }
    expect(Number.isFinite(endOf(voice)), "everything that starts is told when to stop").toBe(true);
    expect(endOf(voice)).toBeGreaterThan(now);

    // Everything asked of a level, a pitch or a filter is a real number at a real time, from now on; and nothing is
    // asked to die away to (or from) nothing at all, which a sound card refuses.
    for (const node of voice) for (const key of ["gain", "frequency", "Q"] as const) {
      const param = node[key];
      for (const mock of [param.setValueAtTime, param.linearRampToValueAtTime, param.exponentialRampToValueAtTime]) for (const [value, at] of mock.mock.calls) {
        expect(Number.isFinite(value) && Number.isFinite(at), `${name}: ${node.kind}.${key} asked for ${value} at ${at}`).toBe(true);
        expect(at).toBeGreaterThanOrEqual(now);
        expect(value).toBeGreaterThan(0);
      }
      expect(param.exponentialRampToValueAtTime.mock.calls.length === 0 || param.setValueAtTime.mock.calls.length > 0, "a slide has somewhere to start from").toBe(true);
    }

    // It leaves by the buses the other short sounds use, and no louder than they are (the hop's landing asks for 0.22).
    const { effects, ui } = busesOf(context);
    const outputs = voice.filter((node) => node.connect.mock.calls.some(([to]) => to instanceof FakeNode && !voice.includes(to)));
    expect(outputs.length).toBeGreaterThan(0);
    for (const output of outputs) {
      expect(output.kind).toBe("gain");
      expect([effects, ui]).toContain(into(output));
      for (const [level] of output.gain.linearRampToValueAtTime.mock.calls) expect(level).toBeLessThanOrEqual(0.2);
    }

    // When its sources end, nothing of it is left hooked to the sound card.
    for (const node of voice) node.onended?.();
    for (const node of voice) expect(node.disconnect, `${name}: a ${node.kind} left hooked up`).toHaveBeenCalled();
  });

  it("makes none of them while muted or while the page is hidden", () => {
    const quiet = island({ muted: true });
    const made = quiet.context.nodes.length;
    for (const name of STORY_CUES) quiet.audio.play(name);
    expect(quiet.context.nodes.length).toBe(made);

    const { audio, context } = island();
    audio.update(frame());
    audio.setMuted(true);
    const before = context.nodes.length;
    for (const name of STORY_CUES) audio.play(name);
    audio.setMuted(false);
    audio.setVisible(false);
    for (const name of STORY_CUES) audio.play(name);
    expect(context.nodes.length).toBe(before);
    // Heard again, each plays: nothing was held back to burst out afterwards, and nothing was counted as played.
    audio.setVisible(true);
    for (const name of STORY_CUES) {
      const count = context.nodes.length;
      audio.play(name);
      expect(context.nodes.length, name).toBeGreaterThan(count);
    }
  });

  it("will not start one on top of itself", () => {
    for (const name of STORY_CUES) {
      const { audio, context, voice } = voiceOf(name);
      const made = context.nodes.length;
      audio.play(name);
      expect(context.nodes.length, `${name} at once`).toBe(made);
      // The three long ones are still sounding half-way through.
      if (name === "quarters" || name === "engine" || name === "farewell") {
        context.currentTime = (endOf(voice) - 0) * 0.4;
        audio.play(name);
        expect(context.nodes.length, `${name} half-way`).toBe(made);
      }
      context.currentTime = 7;
      audio.play(name);
      expect(context.nodes.length, `${name} later`).toBe(made + voice.length);
    }
  });

  it("keeps one asked for while the sound card wakes, and plays it once awake", async () => {
    vi.stubGlobal("AudioContext", class extends FakeContext { constructor() { super(); this.state = "suspended"; contexts.push(this); } });
    const { audio, context } = island();
    const made = context.nodes.length;
    audio.play("chime"); audio.play("chime");
    expect(context.nodes.length).toBe(made);
    await context.resume.mock.results[0]!.value;
    await Promise.resolve();
    expect(context.nodes.length).toBeGreaterThan(made);
  });

  it("chime: two small notes, the second higher, over in about 0.4 s", () => {
    const { voice } = voiceOf("chime", 2);
    const strokes = strokesOf(voice);
    expect(strokes).toHaveLength(2);
    const [first, second] = strokes as [Struck[], Struck[]];
    expect(second[0]!.at - first[0]!.at).toBeGreaterThan(0.05);
    expect(second[0]!.at - first[0]!.at).toBeLessThan(0.2);
    // Up a fourth, and small: both notes sit above the A the orchestra tunes to, by an octave or more.
    expect(semitones(first[0]!.pitch, second[0]!.pitch)).toBe(5);
    expect(first[0]!.pitch).toBeGreaterThan(880);
    // Brass, not a whistle: each note carries a struck bar's overtones, which are not whole multiples of it.
    for (const stroke of strokes) {
      expect(stroke.length).toBeGreaterThanOrEqual(3);
      const ratios = stroke.slice(1).map((note) => note.pitch / stroke[0]!.pitch);
      expect(ratios.some((ratio) => Math.abs(ratio - Math.round(ratio)) > 0.2)).toBe(true);
    }
    expect(endOf(voice) - 2).toBeGreaterThan(0.3);
    expect(endOf(voice) - 2).toBeLessThan(0.55);
  });

  it("beatTick: one soft wooden tick, gone in a tenth of a second", () => {
    const { voice } = voiceOf("beatTick", 2);
    const sources = voice.filter((node) => node.start.mock.calls.length > 0);
    expect(new Set(sources.map(startOf)).size).toBe(1);
    // Wood: a knock that drops in pitch, with a tap of noise on it.
    const knock = voice.find((node) => node.kind === "oscillator" && node.frequency.exponentialRampToValueAtTime.mock.calls.length > 0)!;
    expect(knock.frequency.exponentialRampToValueAtTime.mock.calls[0]![0]).toBeLessThan(pitchOf(knock));
    expect(sources.some((node) => node.kind === "noise")).toBe(true);
    expect(endOf(voice) - 2).toBeLessThan(0.12);
  });

  it("bellPull: one stroke, nearer and warmer than the far bell", () => {
    // A far bell, as the bells' bed rings it when the listener stands right by the bells.
    const far = island();
    const bed = bellsBedOf(far.audio, far.context);
    far.context.currentTime = 9;
    far.audio.update(frame({ bells: 1 }));
    const farStroke = strokesOf(notesInto(far.context, bed))[0]!;
    const farLevel = farStroke[0]!.peak * 1 * busesOf(far.context).ambience.gain.value;

    const { context, voice } = voiceOf("bellPull", 2);
    const strokes = strokesOf(voice);
    expect(strokes).toHaveLength(1);
    const pull = strokes[0]!;
    const strike = pull[0]!;
    // Nearer: louder at the ear than the far bell ever is, and it rings at least as long.
    expect(strike.peak * busesOf(context).effects.gain.value).toBeGreaterThan(farLevel * 1.5);
    expect(fallsIn(strike, 100)).toBeGreaterThanOrEqual(fallsIn(farStroke[0]!, 100));
    // Warmer: a hum an octave under the strike note, and much less of the bright top.
    expect(pull.some((note) => Math.abs(note.pitch / strike.pitch - 0.5) < 0.01)).toBe(true);
    expect(farStroke.every((note) => note.pitch >= farStroke[0]!.pitch)).toBe(true);
    expect(brightness(pull)).toBeLessThan(brightness(farStroke) * 0.5);
    // It is one of the far bells' own notes: the same bells, from beside the rope.
    expect([196, 220, 261.63].some((pitch) => Math.abs(pitch - strike.pitch) < 0.5)).toBe(true);
  });

  it("quarters: four notes on bells over about 4 s, and nobody else's chime", () => {
    const { voice } = voiceOf("quarters", 2);
    const strokes = strokesOf(voice);
    expect(strokes).toHaveLength(4);
    const strikes = strokes.map((stroke) => stroke[0]!);
    // Evenly rung, the last struck within four seconds and fading into the air about then.
    const gaps = strikes.slice(1).map((note, i) => note.at - strikes[i]!.at);
    for (const gap of gaps) expect(gap).toBeCloseTo(gaps[0]!, 9);
    expect(gaps[0]!).toBeGreaterThan(0.6);
    const last = strikes[3]!;
    expect(last.at - strikes[0]!.at).toBeLessThan(4);
    expect(last.at - strikes[0]!.at + fallsIn(last, 10)).toBeGreaterThan(3.5);
    expect(last.at - strikes[0]!.at + fallsIn(last, 10)).toBeLessThan(5);
    // Bells: every stroke has a bell's overtones, the far bells' own.
    for (const stroke of strokes) {
      expect(stroke.map((note) => note.pitch / stroke[0]!.pitch).sort((a, b) => a - b).map((ratio) => Number(ratio.toFixed(2)))).toEqual([1, 2, 2.76, 4.07, 5.4]);
    }

    // Four different notes, and not the Westminster quarters: none of its five changes, in any key (the steps between
    // the notes do not depend on the key), nor its four notes in another order (they are a different four).
    expect(new Set(strikes.map((note) => Math.round(note.pitch))).size).toBe(4);
    const steps = strikes.slice(1).map((note, i) => semitones(strikes[i]!.pitch, note.pitch));
    const WESTMINSTER = [[-2, -2, -5], [4, -2, -7], [2, 2, -4], [-4, 2, -7], [7, 2, -4]];
    for (const change of WESTMINSTER) expect(steps).not.toEqual(change);
    const classes = strikes.map((note) => ((semitones(440, note.pitch) % 12) + 12) % 12);
    const inSomeKey = (notes: readonly number[]) => Array.from({ length: 12 }, (_, key) => notes.map((note) => (note + key) % 12).sort((a, b) => a - b).join(","));
    expect(inSomeKey([0, 2, 4, 7])).not.toContain([...classes].sort((a, b) => a - b).join(","));
    // And the check can tell: the first Westminster change, written in E, is found among them.
    expect(inSomeKey([0, 2, 4, 7])).toContain([8, 6, 4, 11].sort((a, b) => a - b).join(","));
    // What it is: up a fourth, down a step, up a fifth.
    expect(steps).toEqual([5, -2, 7]);
  });

  it("engine: coughs, catches, runs up and settles to a quiet hum, gone in about 6 s", () => {
    const now = 2;
    const { context, voice } = voiceOf("engine", now);
    /** How long a source runs when it is started and stopped by hand; not a number for anything else. */
    const life = (node: FakeNode) => ((node.stop.mock.calls[0]?.[0] ?? NaN) as number) - ((node.start.mock.calls[0]?.[0] ?? NaN) as number);
    const hum = voice.find((node) => node.kind === "oscillator" && node.type === "sawtooth" && life(node) > 3)!;
    expect(hum, "a sustained hum").toBeDefined();
    // It catches about a second in, after two coughs.
    expect(startOf(hum) - now).toBeGreaterThan(0.6);
    expect(startOf(hum) - now).toBeLessThan(1.5);
    const coughs = new Set(voice.filter((node) => node.start.mock.calls.length > 0 && startOf(node) < startOf(hum) - 0.1).map(startOf));
    expect(coughs.size).toBeGreaterThanOrEqual(2);
    // Its note: too slow to be a note at the catch (separate beats), up as it gathers itself, then down a little.
    const caught = pitchOf(hum);
    const [[ran, ranAt], [settled, settledAt]] = hum.frequency.exponentialRampToValueAtTime.mock.calls as [[number, number], [number, number]];
    expect(caught).toBeLessThan(30);
    expect(ran).toBeGreaterThan(settled);
    expect(settled).toBeGreaterThan(50);
    expect(settled).toBeLessThan(110);
    expect(ranAt).toBeGreaterThan(startOf(hum));
    expect(settledAt).toBeGreaterThan(ranAt);
    // Its level: the one gain of the running engine that plays into the effects bus. Quiet at its loudest, held as a
    // hum for a second or more, then thinned away to nothing by about six seconds.
    const { effects } = busesOf(context);
    const level = voice.find((node) => node.kind === "gain" && into(node) === effects && node.gain.linearRampToValueAtTime.mock.calls.length === 2)!;
    const [[loudest], [humming, hummingAt]] = level.gain.linearRampToValueAtTime.mock.calls as [[number, number], [number, number]];
    expect(loudest).toBeLessThanOrEqual(0.1);
    expect(humming).toBeLessThan(loudest);
    expect(humming).toBeGreaterThan(0.02);
    const [held, heldUntil] = level.gain.setValueAtTime.mock.calls.at(-1)! as [number, number];
    expect(held).toBe(humming);
    expect(heldUntil - hummingAt).toBeGreaterThanOrEqual(1);
    const [silence, goneAt] = level.gain.exponentialRampToValueAtTime.mock.calls.at(-1)! as [number, number];
    expect(silence).toBeLessThanOrEqual(0.001);
    expect(goneAt - now).toBeGreaterThan(5.5);
    expect(goneAt - now).toBeLessThan(7);
    // Nothing of it outlasts that: every source is stopped as the level reaches nothing.
    expect(endOf(voice)).toBeGreaterThanOrEqual(goneAt);
    expect(endOf(voice) - goneAt).toBeLessThan(0.2);
    // The hum reaches the level only through it (so the level alone decides when the engine has gone).
    const reaches = (node: FakeNode, seen = new Set<FakeNode>()): boolean => node.connect.mock.calls.some(([to]) => to === level || (to instanceof FakeNode && voice.includes(to) && !seen.has(to) && reaches(to, seen.add(to))));
    // (The slow wobble, the one plain sine, is not heard itself: it only moves a level.)
    const heard = voice.filter((node) => life(node) > 3 && (node.kind === "noise" || node.type !== "sine"));
    expect(heard.length).toBeGreaterThanOrEqual(3);
    for (const source of heard) expect(reaches(source)).toBe(true);
  });

  it("farewell: three slow bell notes coming down, the last ringing on for about 3 s", () => {
    const { voice } = voiceOf("farewell", 2);
    const strokes = strokesOf(voice);
    expect(strokes).toHaveLength(3);
    const strikes = strokes.map((stroke) => stroke[0]!);
    expect(strikes[1]!.at - strikes[0]!.at).toBeGreaterThan(1.2);
    expect(strikes[2]!.at - strikes[1]!.at).toBeGreaterThan(1.2);
    expect(strikes[1]!.pitch).toBeLessThan(strikes[0]!.pitch);
    expect(strikes[2]!.pitch).toBeLessThan(strikes[1]!.pitch);
    // The last is heard for about three seconds (until it is a hundredth of its loudest), longer than the two before.
    expect(fallsIn(strikes[2]!, 100)).toBeGreaterThan(2.6);
    expect(fallsIn(strikes[2]!, 100)).toBeLessThan(4);
    expect(fallsIn(strikes[2]!, 100)).toBeGreaterThan(fallsIn(strikes[1]!, 100) * 1.2);
    // The warm voice: each note has its hum an octave under it.
    for (const stroke of strokes) expect(stroke.some((note) => Math.abs(note.pitch / stroke[0]!.pitch - 0.5) < 0.01)).toBe(true);
    // It ends on the bell she rang: the rope's note.
    const pull = strokesOf(voiceOf("bellPull").voice)[0]![0]!;
    expect(strikes[2]!.pitch).toBeCloseTo(pull.pitch, 6);
  });

  it("lets no bell in the bed strike across the quarters or the farewell", () => {
    for (const name of ["quarters", "farewell"] as const) {
      // The control: with the bells within earshot, one is due by nine seconds in.
      const plain = island();
      const plainBed = bellsBedOf(plain.audio, plain.context);
      plain.context.currentTime = 9;
      plain.audio.update(frame({ bells: 0.77 }));
      expect(notesInto(plain.context, plainBed).length).toBe(5);

      const { audio, context } = island();
      const bed = bellsBedOf(audio, context);
      context.currentTime = 9;
      audio.play(name);
      const phrase = strokesOf(notesInto(context, busesOf(context).effects).filter((node) => startOf(node) >= 9));
      const lastStrike = phrase.at(-1)![0]!.at;
      audio.update(frame({ bells: 0.77 }));
      context.currentTime = lastStrike + 2;
      audio.update(frame({ bells: 0.77 }));
      expect(notesInto(context, bed), `${name}: a bell struck across it`).toHaveLength(0);
      // Afterwards the bed's bells ring on as ever.
      context.currentTime = lastStrike + 12;
      audio.update(frame({ bells: 0.77 }));
      expect(notesInto(context, bed)).toHaveLength(5);
    }
  });
});

describe("a story's say over the band and the bells", () => {
  const nearBand = frame({ band: { gain: 0.8, pan: 0.3 } });
  const bandTargets = (context: FakeContext) => bandOf(context).gain.setTargetAtTime.mock.calls;

  it("keeps a band that has lost its music silent, where the same frames without a story play it", () => {
    // Without a story: within earshot of the bandstand the tune is scheduled and its level raised.
    const plain = island();
    plain.audio.update(frame());
    plain.audio.update(nearBand);
    expect(notesInto(plain.context, bandOf(plain.context)).length).toBeGreaterThan(0);
    expect(bandTargets(plain.context)).toEqual([[0.8, 0, 0.35]]);

    const { audio, context } = island();
    const said = { band: false, bells: false };
    audio.setStory(said);
    // The story's say was taken as it stood: changing the object afterwards changes nothing.
    said.band = true;
    audio.update(frame());
    for (const now of [0, 0.4, 0.8, 1.2, 5, 9]) {
      context.currentTime = now;
      audio.update(nearBand);
    }
    const band = bandOf(context);
    expect(notesInto(context, band)).toHaveLength(0);
    // No gain: it was built silent and nothing has asked it to be otherwise.
    expect(band.gain.value).toBe(0);
    expect(bandTargets(context)).toEqual([]);
    // Its place between the ears is still kept, ready for when it plays.
    expect(context.nodes.find((node) => node.kind === "panner")!.pan.setTargetAtTime).toHaveBeenLastCalledWith(0.3, 9, 0.1);

    // No story any more: the same frame is today's again.
    audio.setStory(null);
    audio.update(nearBand);
    expect(bandTargets(context)).toEqual([[0.8, 9, 0.35]]);
    expect(notesInto(context, band).length).toBeGreaterThan(0);
  });

  it("fades a playing band out when its music is lost, and starts the waltz from its first bar when it is given back", () => {
    const { audio, context } = island();
    const band = bandOf(context);
    audio.update(frame());
    // It plays for a few bars, as it does today.
    for (let now = 0; now < 3; now += 0.25) { context.currentTime = now; audio.update(nearBand); }
    const played = notesInto(context, band).length;
    expect(played).toBeGreaterThan(10);

    audio.setStory({ band: false, bells: false });
    context.currentTime = 3;
    audio.update(nearBand);
    expect(band.gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 3, 0.35);
    for (let now = 3.25; now < 8; now += 0.25) { context.currentTime = now; audio.update(nearBand); }
    expect(notesInto(context, band).length).toBe(played);

    // band: true plays it as today, from the top: bar one's bass note (the G two octaves under the tune) and its G.
    audio.setStory({ band: true, bells: false });
    context.currentTime = 8;
    audio.update(nearBand);
    expect(band.gain.setTargetAtTime).toHaveBeenLastCalledWith(0.8, 8, 0.35);
    const again = notesInto(context, band).slice(played);
    expect(again.length).toBeGreaterThan(0);
    expect(startOf(again[0]!)).toBeGreaterThan(8);
    expect(again[0]!.type).toBe("triangle");
    expect(pitchOf(again[0]!)).toBeCloseTo(midi(43), 6);
    expect(pitchOf(again[1]!)).toBeCloseTo(midi(67), 6);
  });

  it("lets the bells be heard from anywhere, gently, once the story says so, and leaves them to their places otherwise", () => {
    const { audio, context } = island();
    const bed = bellsBedOf(audio, context);
    const asked = () => bed.gain.setTargetAtTime.mock.lastCall as [number, number, number];
    // She walks away from the bells: without a story their bed falls silent, and no bell is struck for her.
    context.currentTime = 1;
    audio.update(frame());
    expect(asked()).toEqual([0, 1, 0.35]);
    context.currentTime = 9;
    audio.update(frame());
    expect(notesInto(context, bed)).toHaveLength(0);

    audio.setStory({ band: true, bells: true });
    context.currentTime = 9.5;
    audio.update(frame());
    const [level, at, ease] = asked();
    expect(level).toBeGreaterThan(0.2);
    expect(level).toBeLessThanOrEqual(0.5);
    expect([at, ease]).toEqual([9.5, 0.35]);
    // And the bells ring into it: one far bell, as the bed has always rung them.
    expect(notesInto(context, bed)).toHaveLength(5);
    // Beside the bells themselves they are as loud as the place makes them, not held down to the story's level.
    context.currentTime = 10;
    audio.update(frame({ bells: 0.9 }));
    expect(asked()).toEqual([0.9, 10, 0.35]);

    // bells: false, and no story at all, both leave the bells to their own places.
    context.currentTime = 11;
    audio.update(frame());
    expect(asked()[0]).toBe(level);
    audio.setStory({ band: true, bells: false });
    context.currentTime = 12;
    audio.update(frame());
    expect(asked()).toEqual([0, 12, 0.35]);
    audio.setStory({ band: true, bells: true });
    context.currentTime = 13;
    audio.update(frame());
    expect(asked()[0]).toBe(level);
    audio.setStory(null);
    context.currentTime = 14;
    audio.update(frame());
    expect(asked()).toEqual([0, 14, 0.35]);
  });

  it("keeps the story's say through dispose, as it keeps the mute", () => {
    const { audio } = island();
    audio.setStory({ band: false, bells: false });
    audio.dispose();
    audio.unlock();
    const context = contexts[1]!;
    audio.update(frame());
    audio.update(nearBand);
    expect(notesInto(context, bandOf(context))).toHaveLength(0);
  });
});

describe("an island never told a story", () => {
  /** Everything a sound card was asked for, node by node in the order they were made, with nodes named by number. */
  function askedOf(context: FakeContext) {
    const name = (value: unknown) => (value instanceof FakeNode ? `#${context.nodes.indexOf(value)}` : value instanceof FakeParam ? "a level" : value);
    const calls = (mock: { mock: { calls: unknown[][] } }) => mock.mock.calls.map((call) => call.map(name));
    return context.nodes.map((node) => ({
      kind: node.kind, type: node.type, loop: node.loop, noise: node.buffer !== null,
      connect: calls(node.connect), start: calls(node.start), stop: calls(node.stop), disconnect: node.disconnect.mock.calls.length,
      params: (["gain", "frequency", "Q", "pan", "playbackRate"] as const).map((key) => [
        node[key].value, calls(node[key].setValueAtTime), calls(node[key].linearRampToValueAtTime), calls(node[key].exponentialRampToValueAtTime), calls(node[key].setTargetAtTime),
      ]),
    }));
  }
  /** Most of a minute on the island: she walks through every bed, the band and the bells, and plays every old cue. */
  function day(prepare?: (audio: IslandAudio) => void) {
    const { audio, context } = island();
    prepare?.(audio);
    const pets: SoundFrame["pets"] = [{ id: "animal-ginger", species: "cat", heard: { gain: 0.9, pan: -0.2 } }, { id: "animal-corgi", species: "dog", heard: { gain: 0.6, pan: 0.4 } }];
    let now = 0;
    for (let i = 0; i < 900; i += 1) {
      now += i % 7 === 3 ? 0.05 : 1 / 60;
      if (i === 500) now += 61;
      context.currentTime = now;
      const wave = (period: number, phase = 0) => 0.5 + 0.5 * Math.sin(i / period + phase);
      audio.update(frame({
        sea: wave(90), river: wave(70, 1), garden: wave(55, 2), market: wave(40, 3), works: wave(65, 4), bells: i % 400 < 300 ? wave(120, 5) : 0, air: 0.7 + 0.3 * wave(200),
        music: i % 300 < 200 ? 0.55 : 0, band: { gain: i % 250 < 170 ? wave(150, 1) : 0, pan: Math.sin(i / 33) * 0.8 },
      }, i % 200 < 140 ? pets : []));
      if (i % 37 === 0) audio.play(OLD_CUES[(i / 37) % OLD_CUES.length]!);
      if (i % 23 === 0) audio.footstep((["stone", "grass", "deck"] as const)[(i / 23) % 3]!, wave(10), (i / 23) & 1);
      if (i === 620) audio.setMuted(true);
      if (i === 650) audio.setMuted(false);
    }
    return { context, asked: askedOf(context) };
  }

  it("sounds the same whether setStory was never called, was given null, or was told to leave both as they are", () => {
    const never = day();
    // The day has the band, the bells and the music in it, so the comparison is of something.
    expect(notesInto(never.context, bandOf(never.context)).length).toBeGreaterThan(20);
    expect(never.context.nodes.length).toBeGreaterThan(600);
    expect(day((audio) => audio.setStory(null)).asked).toEqual(never.asked);
    expect(day((audio) => audio.setStory({ band: true, bells: false })).asked).toEqual(never.asked);
    // Told and then untold before a sound was made, it is the same again.
    expect(day((audio) => { audio.setStory({ band: false, bells: true }); audio.setStory(null); }).asked).toEqual(never.asked);
    // And the comparison can tell: a story that takes the band's music away is a different day.
    expect(day((audio) => audio.setStory({ band: false, bells: false })).asked).not.toEqual(never.asked);
  });

  it("rings the far bells in their bed as it always has", () => {
    const { audio, context } = island();
    const bed = bellsBedOf(audio, context);
    context.currentTime = 9;
    audio.update(frame({ bells: 0.77 }));
    const partials = notesInto(context, bed);
    expect(partials).toHaveLength(5);
    const strike = pitchOf(partials[0]!);
    expect([196, 220, 261.63]).toContain(strike);
    expect(partials.map(pitchOf)).toEqual([1, 2, 2.76, 4.07, 5.4].map((ratio) => strike * ratio));
    expect(partials.map(peakOf)).toEqual([1, 0.6, 0.35, 0.2, 0.12].map((amount) => 0.12 * amount));
    expect(partials.map((note) => startOf(note))).toEqual([1, 1, 1, 1, 1].map(() => 9 + 0.03));
    expect(partials.map((note) => diesAt(note))).toEqual([3.2, 2.2, 1.6, 1.1, 0.7].map((decay) => 9 + 0.03 + 0.005 + decay));
    expect(partials.every((note) => note.type === "sine")).toBe(true);
  });
});
