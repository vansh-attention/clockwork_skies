import type { GroundKind, Heard, SoundMix, ZoneId } from "./soundscape";

/**
 * The island's sound. Its design follows the reference game's: one bed of air that never stops; beds that belong to
 * places, all running from the start at no volume and mixed by where the listener is (soundscape.ts); footsteps tied
 * to the stride; short sounds for the camera and the interface, each with a least time between plays; one tune that
 * sits in the world; and a master level that eases in on the first touch, out when the page is hidden and back when
 * it returns.
 *
 * Every sound is made here from noise and oscillators: nothing is recorded, and nothing is taken from the reference.
 * No sound exists before the player's first click or key (browsers allow none), and a browser without Web Audio simply
 * stays silent.
 */

/**
 * The short sounds: camera moves, the courier's hop, the interface, and the story's own.
 * - chime: a step of an errand is done. beatTick: the bell rope's beat. bellPull: one pull on it, on the beat.
 * - quarters: the bells' answer across the island. engine: the mail plane's engine catching. farewell: the last bells.
 */
export type OneShot = "whoosh" | "zoomIn" | "zoomOut" | "jump" | "land" | "hover" | "click" | "paperOpen" | "paperClose" | "arrive" | "select"
  | "chime" | "beatTick" | "bellPull" | "quarters" | "engine" | "farewell";
/**
 * What a story told on the island asks of two of its sounds (setStory).
 * - band: false keeps the bandstand's waltz silent wherever the listener stands; true plays it as ever.
 * - bells: true lets the bells be heard from anywhere, gently; false leaves them to their own places.
 */
export type StorySound = { band: boolean; bells: boolean };
export type PetVoice = { id: string; species: "cat" | "dog"; heard: Heard };
/** What one frame sounds like: the continuous levels and the pets within earshot. */
export type SoundFrame = { mix: SoundMix; pets: readonly PetVoice[] };
export type IslandAudioOptions = {
  muted?: boolean;
  /** 0 to 1. */
  volume?: number;
  /** Numbers in [0, 1) for the variation between one footstep, birdcall or phrase and the next; seeded by default. */
  random?: () => number;
};

type BedId = ZoneId | "air";
type BusId = "ambience" | "effects" | "music" | "ui";
type ToneSpec = { type?: OscillatorType; from: number; to?: number; attack?: number; decay: number; level: number; then?: () => void };
type BurstSpec = { type: BiquadFilterType; from: number; to?: number; q?: number; attack?: number; decay: number; level: number };

/** Seconds for the master level to arrive: on the first touch, when the page hides or returns, and on mute. */
const MASTER = { level: 0.85, first: 2, hide: 1.5, show: 2, mute: 1, volume: 0.2 } as const;
const BUS: Readonly<Record<BusId, number>> = { ambience: 0.5, effects: 0.9, music: 0.32, ui: 0.6 };
/** The least seconds between two plays of the same short sound. */
const GAP: Readonly<Record<OneShot, number>> = {
  whoosh: 0.4, zoomIn: 0.25, zoomOut: 0.25, jump: 0.1, land: 0.1, hover: 0.06, click: 0.05, paperOpen: 0.2, paperClose: 0.2, arrive: 1, select: 0.15,
  // The story's: the three long ones cannot start again on top of themselves.
  chime: 0.15, beatTick: 0.1, bellPull: 0.25, quarters: 4, engine: 6, farewell: 6,
};
/** Beds ease to a new level over about three of these (seconds). */
const BED_EASE = 0.35;
/** A level change smaller than this is not worth a new instruction to the sound card. */
const LEVEL_STEP = 0.004;
const BEDS: readonly BedId[] = ["air", "sea", "river", "garden", "market", "works", "bells"];
const SILENT = 0.0001;

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
/** The wandering music: D major's five-note scale over two octaves, and the notes its slow chords sit on. */
const SCALE = [62, 64, 66, 69, 71, 74, 76, 78, 81].map(hz);
const CHORD_ROOTS = [50, 55, 47, 45].map(hz);
const MUSIC_BEAT = 60 / 66;
/** The bandstand's tune: an eight-bar waltz in G, one entry a beat (0 is a rest), over one bass note a bar. */
const BAND_TUNE = [67, 71, 74, 76, 74, 71, 72, 76, 79, 78, 74, 0, 76, 72, 69, 74, 71, 67, 69, 72, 71, 67, 0, 0].map((note) => (note ? hz(note) : 0));
const BAND_BASS = [43, 43, 48, 50, 48, 43, 50, 43].map(hz);
const BAND_BEAT = 0.44;
/** Notes are handed to the sound card this far ahead, so a slow frame never makes the music stumble. */
const AHEAD = 0.4;

/** A bell's voice, as [pitch against the strike note, share of the level, seconds to die away] for each overtone. */
type BellVoice = readonly (readonly [ratio: number, amount: number, decay: number])[];
/** A bell across the town: the strike note and the brighter, sooner-dying overtones above it. */
const FAR_BELL: BellVoice = [[1, 1, 3.2], [2, 0.6, 2.2], [2.76, 0.35, 1.6], [4.07, 0.2, 1.1], [5.4, 0.12, 0.7]];
/**
 * The same bell from beside its rope: a hum an octave under the strike note and a minor third within it, both slow to
 * die, and much less of the bright top. That is what makes it nearer and warmer.
 */
const NEAR_BELL: BellVoice = [[0.5, 0.45, 4], [1, 1, 3.4], [1.2, 0.3, 2.4], [2, 0.5, 2], [2.76, 0.18, 1.2], [4.07, 0.08, 0.7]];
/** The bell on the rope: the G below middle C, the lowest of the far bells' three notes. */
const ROPE_BELL = hz(55);
/**
 * The bells' answer when the quarters are rung: the island's own four notes, B E D A in the waltz's key of G. Up a
 * fourth, down a step, then up a fifth and left hanging on the note above home. It is nobody else's chime: the
 * Westminster quarters ring the first, second, third and fifth notes of a scale, and these four are not those notes
 * in any key, so no order of them can be one of the Westminster changes.
 */
const QUARTERS = [59, 64, 62, 69].map(hz);
const QUARTERS_BEAT = 0.9;
/** The farewell takes up the note the quarters were left on and comes home by two falling fifths: A, D, G. */
const FAREWELL = [69, 62, 55].map(hz);
const FAREWELL_BEAT = 1.6;
/** With `bells` asked for by the story, the bells' bed is at least this loud wherever the listener is. */
const STORY_BELLS = 0.4;
/**
 * The mail plane's engine, in seconds from the first cough: when it catches, is running, has settled, thins, is gone.
 * `hum` is its note at the first three of those: firing too slowly to be a note at all, then up, then down a little.
 */
const ENGINE = { catches: 1, runs: 1.8, settles: 3.1, thins: 4.6, gone: 6.2, hum: { catches: 22, runs: 84, settles: 66 } } as const;

/** A small seeded generator, so the island's variation is the same from one visit to the next. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class IslandAudio {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private buses: Record<BusId, GainNode> | null = null;
  private beds: Partial<Record<BedId, GainNode>> = {};
  private bedLevel: Partial<Record<BedId, number>> = {};
  private music: GainNode | null = null;
  private musicLevel = 0;
  private band: GainNode | null = null;
  private bandPan: StereoPannerNode | null = null;
  private bandLevel = 0;
  private noise: AudioBuffer | null = null;
  /** Everything that runs for as long as the sound does, to stop and unhook on dispose. */
  private sources: AudioScheduledSourceNode[] = [];
  private nodes: AudioNode[] = [];
  private readonly random: () => number;
  private muted: boolean;
  private volume: number;
  private visible = true;
  private started = false;
  private lastPlayed = new Map<string, number>();
  /** Short sounds asked for while the sound card was still waking; played once it has. */
  private pending: OneShot[] = [];
  private nextBird = 0;
  private nextFarBird = 0;
  private nextBell = 0;
  private nextNote = 0;
  private phraseLeft = 0;
  private scaleAt = 4;
  private chord = 0;
  private nextBandBeat = 0;
  private bandStep = 0;
  private petNext = new Map<string, number>();
  /** What a story asks of the band and the bells; null when no story is being told. */
  private story: StorySound | null = null;

  constructor(options: IslandAudioOptions = {}) {
    this.muted = options.muted ?? false;
    this.volume = Math.min(1, Math.max(0, options.volume ?? 1));
    this.random = options.random ?? seeded(0x50a4d);
  }

  get isMuted(): boolean { return this.muted; }

  /**
   * Make the sound card ahead of the first press, asleep (browsers only let a press wake it). Opening the sound device
   * can hold the page for most of a second on Windows; done while the title is idle, the first press only wakes it.
   * Silent either way. Safe to call more than once, or not at all.
   */
  prepare(): void {
    if (this.context || typeof AudioContext === "undefined") return;
    try {
      this.build(new AudioContext());
    } catch {
      // No sound is better than no island.
      this.dispose();
    }
  }

  /** Call from a click, touch or key: makes the sound (once) and wakes it. Safe to call on every one. */
  unlock(): void {
    if (!this.context) {
      this.prepare();
      if (!this.context) return;
    }
    const context = this.context;
    if (context && context.state !== "running") void context.resume().then(() => this.flush()).catch(() => {});
  }

  setMuted(muted: boolean): void {
    if (muted === this.muted) return;
    this.muted = muted;
    this.fade(MASTER.mute);
  }

  setVolume(volume: number): void {
    const next = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 1));
    if (next === this.volume) return;
    this.volume = next;
    this.fade(MASTER.volume);
  }

  /** The page was hidden or shown again. */
  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    this.fade(visible ? MASTER.show : MASTER.hide);
  }

  /**
   * A story's say over the band and the bells (StorySound), from the next update() on; each eases in or out as a bed
   * does. `null`, which is how the island starts, leaves both exactly as they are without a story. Like the mute and
   * the volume, it is kept through dispose().
   */
  setStory(state: StorySound | null): void {
    // A band given its music back begins the waltz at its first bar, not where it was when the pages blew away.
    if (this.story && !this.story.band && (!state || state.band)) this.bandStep = 0;
    this.story = state ? { band: state.band, bells: state.bells } : null;
  }

  /** Once a frame: move every bed toward its level and hand the sound card the next birds, bells and notes. */
  update(frame: SoundFrame): void {
    const context = this.context;
    if (!context || context.state !== "running" || !this.buses) return;
    const now = context.currentTime;
    if (!this.started) {
      this.started = true;
      this.nextNote = now + 2.5;
      this.nextBell = now + 3 + this.random() * 5;
      this.nextFarBird = now + 2 + this.random() * 4;
      this.fade(MASTER.first);
    }
    // Nothing can be heard: leave the beds where they are and schedule nothing.
    if (this.muted || !this.visible) return;
    const { mix } = frame;
    // A story's say (setStory): a band without its music is silent wherever she stands, and the bells, once she has
    // rung them, carry to wherever she is. With no story both are the frame's own levels, untouched.
    const story = this.story;
    const bandGain = story && !story.band ? 0 : mix.band.gain;
    const bellsLevel = story?.bells ? Math.max(mix.bells, STORY_BELLS) : mix.bells;
    for (const id of BEDS) this.setBed(id, id === "bells" ? bellsLevel : mix[id], now);
    if (this.music && Math.abs(mix.music - this.musicLevel) >= LEVEL_STEP) {
      this.musicLevel = mix.music;
      this.music.gain.setTargetAtTime(mix.music, now, BED_EASE);
    }
    if (this.band && Math.abs(bandGain - this.bandLevel) >= LEVEL_STEP) {
      this.bandLevel = bandGain;
      this.band.gain.setTargetAtTime(bandGain, now, BED_EASE);
    }
    this.bandPan?.pan.setTargetAtTime(mix.band.pan, now, 0.1);

    const garden = this.beds.garden, air = this.beds.air, bells = this.beds.bells;
    if (garden && mix.garden > 0.03 && now >= this.nextBird) {
      this.chirp(garden, now + 0.03, 0.2);
      this.nextBird = now + 0.5 + this.random() * 2.8;
    }
    if (air && now >= this.nextFarBird) {
      this.chirp(air, now + 0.03, 0.05);
      this.nextFarBird = now + 5 + this.random() * 11;
    }
    if (bells && bellsLevel > 0.03 && now >= this.nextBell) {
      this.bell(bells, now + 0.03);
      this.nextBell = now + 12 + this.random() * 14;
    }
    if (mix.music > 0.01) this.scheduleMusic(now);
    if (bandGain > 0.01) this.scheduleBand(now);
    for (const pet of frame.pets) {
      if (pet.heard.gain <= 0.02) continue;
      const due = this.petNext.get(pet.id);
      if (due === undefined) { this.petNext.set(pet.id, now + 1 + this.random() * 4); continue; }
      if (now < due) continue;
      this.petNext.set(pet.id, now + 7 + this.random() * 9);
      if (pet.species === "cat") this.meow(pet.heard, now + 0.03); else this.bark(pet.heard, now + 0.03);
    }
  }

  /** Play a short sound now, unless it played a moment ago. */
  play(name: OneShot): void {
    const context = this.context;
    if (!context || this.muted || !this.visible) return;
    if (context.state !== "running") {
      if (this.pending.length < 4 && !this.pending.includes(name)) this.pending.push(name);
      return;
    }
    const now = context.currentTime;
    if (now - (this.lastPlayed.get(name) ?? -Infinity) < GAP[name]) return;
    this.lastPlayed.set(name, now);
    this.shot(name, now + 0.005);
  }

  /** One foot coming down on `ground`; `run` (0 to 1) makes it firmer, `foot` (0 or 1) sets it a little to one side. */
  footstep(ground: GroundKind, run = 0, foot = 0): void {
    const context = this.context;
    if (!context || context.state !== "running" || !this.buses || this.muted || !this.visible) return;
    const at = context.currentTime + 0.005;
    const r = this.random;
    const level = 0.25 * (0.8 + 0.4 * r()) * (1 + 0.35 * Math.min(1, Math.max(0, run)));
    const out = this.placed({ gain: 1, pan: foot ? 0.1 : -0.1 }, 0.2);
    if (ground === "grass") {
      this.burst(out, at, { type: "lowpass", from: 900 + 300 * r(), attack: 0.006, decay: 0.09, level: level * 1.5 });
      this.burst(out, at, { type: "highpass", from: 3500, attack: 0.004, decay: 0.05, level: level * 0.35 });
    } else if (ground === "deck") {
      this.tone(out, at, { from: 170 + 30 * r(), to: 110, decay: 0.09, level: level * 0.9 });
      this.burst(out, at, { type: "bandpass", from: 800 + 200 * r(), q: 1.2, decay: 0.03, level: level * 0.5 });
    } else {
      this.burst(out, at, { type: "bandpass", from: 1500 + 500 * r(), q: 1.4, attack: 0.002, decay: 0.045, level });
      this.tone(out, at, { from: 120, to: 70, decay: 0.05, level: level * 0.5 });
    }
  }

  /** Stop and free everything. The same object can be unlocked again afterwards. */
  dispose(): void {
    for (const source of this.sources) { try { source.stop(); } catch { /* never started */ } }
    for (const node of this.nodes) node.disconnect();
    this.sources = [];
    this.nodes = [];
    if (this.context) void this.context.close().catch(() => {});
    this.context = null; this.master = null; this.buses = null; this.music = null; this.band = null; this.bandPan = null; this.noise = null;
    this.beds = {}; this.bedLevel = {};
    this.musicLevel = 0; this.bandLevel = 0;
    this.started = false;
    this.pending = [];
    this.lastPlayed.clear();
    this.petNext.clear();
  }

  // ---- the standing parts ----

  private build(context: AudioContext): void {
    this.context = context;
    const master = this.master = this.keep(context.createGain());
    master.gain.value = 0;
    // A gentle ceiling, so a busy moment (a landing by the sea with the bells going) cannot clip.
    const ceiling = this.keep(context.createDynamicsCompressor());
    ceiling.threshold.value = -12; ceiling.knee.value = 12; ceiling.ratio.value = 6; ceiling.attack.value = 0.005; ceiling.release.value = 0.2;
    master.connect(ceiling).connect(context.destination);
    const bus = (id: BusId) => this.gain(BUS[id], master);
    this.buses = { ambience: bus("ambience"), effects: bus("effects"), music: bus("music"), ui: bus("ui") };

    const length = Math.floor(context.sampleRate * 4);
    const noise = this.noise = context.createBuffer(1, length, context.sampleRate);
    const samples = noise.getChannelData(0);
    const white = seeded(0x9e3779b9);
    for (let i = 0; i < length; i += 1) samples[i] = white() * 2 - 1;

    for (const id of BEDS) { this.beds[id] = this.gain(0, this.buses.ambience); this.bedLevel[id] = 0; }
    const { air, sea, river, market, works } = this.beds as Record<BedId, GainNode>;

    // Air: a low breath of wind that swells and thins.
    // Two filters in a row take the hiss off the top; the swell is slower than a breath, so it never pulses.
    const airTone = this.filter("lowpass", 300, 0.5);
    const airSwell = this.gain(0.24, air);
    this.loopNoise(0.5).connect(airTone).connect(this.filter("lowpass", 420, 0.5)).connect(airSwell);
    this.lfo(0.021, 50, airTone.frequency);
    this.lfo(0.033, 0.045, airSwell.gain);

    // Sea: slow waves with a little foam on each.
    const wave = this.gain(0.36, sea);
    this.loopNoise(1).connect(this.filter("lowpass", 850, 0.5)).connect(this.filter("highpass", 90, 0.5)).connect(wave);
    this.lfo(0.105, 0.26, wave.gain);
    this.lfo(0.031, 0.08, wave.gain);
    const foam = this.gain(0.035, sea);
    this.loopNoise(1.4).connect(this.filter("bandpass", 3200, 0.6)).connect(foam);
    this.lfo(0.105, 0.03, foam.gain);

    // River: a quicker, brighter run of water.
    const run = this.filter("bandpass", 1150, 0.9);
    const runLevel = this.gain(0.26, river);
    this.loopNoise(1.25).connect(run).connect(runLevel);
    this.lfo(2.7, 220, run.frequency);
    this.lfo(0.37, 0.07, runLevel.gain);
    this.loopNoise(0.9).connect(this.filter("highpass", 2600, 0.5)).connect(this.gain(0.05, river));

    // Market: the murmur of a crowd, two bands of it rising and falling out of step.
    const low = this.gain(0.34, market);
    this.loopNoise(0.7).connect(this.filter("bandpass", 430, 1.3)).connect(low);
    this.lfo(0.71, 0.12, low.gain);
    const talk = this.filter("bandpass", 1250, 1.6);
    const high = this.gain(0.14, market);
    this.loopNoise(1.1).connect(talk).connect(high);
    this.lfo(1.13, 0.07, high.gain);
    this.lfo(0.23, 120, talk.frequency);

    // Works: the power station's hum.
    const hum = this.gain(0.06, works);
    this.drone("sawtooth", 55).connect(this.filter("lowpass", 170, 0.7)).connect(hum);
    this.lfo(5.5, 0.008, hum.gain);
    this.drone("sine", 82.5).connect(this.gain(0.03, works));
    this.loopNoise(0.6).connect(this.filter("lowpass", 240, 0.5)).connect(this.gain(0.08, works));

    // The gardens' birds and the bells have no standing sound: their calls are scheduled into their beds.
    this.music = this.gain(0, this.buses.music);
    this.band = this.gain(0);
    if (typeof context.createStereoPanner === "function") {
      this.bandPan = this.keep(context.createStereoPanner());
      this.band.connect(this.bandPan).connect(this.buses.ambience);
    } else this.band.connect(this.buses.ambience);
  }

  private keep<T extends AudioNode>(node: T): T { this.nodes.push(node); return node; }

  private gain(value: number, to?: AudioNode): GainNode {
    const node = this.keep(this.context!.createGain());
    node.gain.value = value;
    if (to) node.connect(to);
    return node;
  }

  private filter(type: BiquadFilterType, frequency: number, q: number): BiquadFilterNode {
    const node = this.keep(this.context!.createBiquadFilter());
    node.type = type; node.frequency.value = frequency; node.Q.value = q;
    return node;
  }

  /** The shared noise, looping for good at its own speed (so no two beds are the same noise). */
  private loopNoise(rate: number): AudioBufferSourceNode {
    const source = this.keep(this.context!.createBufferSource());
    source.buffer = this.noise; source.loop = true; source.playbackRate.value = rate;
    source.start();
    this.sources.push(source);
    return source;
  }

  private drone(type: OscillatorType, frequency: number): OscillatorNode {
    const source = this.keep(this.context!.createOscillator());
    source.type = type; source.frequency.value = frequency;
    source.start();
    this.sources.push(source);
    return source;
  }

  /** A slow wobble of `depth` on `target`. */
  private lfo(frequency: number, depth: number, target: AudioParam): void {
    const amount = this.gain(depth);
    this.drone("sine", frequency).connect(amount);
    amount.connect(target);
  }

  private setBed(id: BedId, level: number, now: number): void {
    const node = this.beds[id];
    if (!node || Math.abs(level - (this.bedLevel[id] ?? 0)) < LEVEL_STEP) return;
    this.bedLevel[id] = level;
    node.gain.setTargetAtTime(level, now, BED_EASE);
  }

  /** Ease the master level to where it belongs over about `seconds`. Before the first frame of sound it stays at zero. */
  private fade(seconds: number): void {
    const context = this.context;
    if (!context || !this.master || !this.started) return;
    const target = this.muted || !this.visible ? 0 : this.volume * MASTER.level;
    this.master.gain.setTargetAtTime(target, context.currentTime, Math.max(0.01, seconds / 3));
  }

  private flush(): void {
    const waiting = this.pending;
    this.pending = [];
    for (const name of waiting) this.play(name);
  }

  // ---- voices ----

  private envelope(param: AudioParam, at: number, attack: number, decay: number, level: number): void {
    param.setValueAtTime(SILENT, at);
    param.linearRampToValueAtTime(Math.max(SILENT, level), at + attack);
    param.exponentialRampToValueAtTime(SILENT, at + attack + decay);
  }

  /** One pitched note: it rises in `attack`, dies away in `decay`, and may slide from one pitch to another. */
  private tone(out: AudioNode, at: number, spec: ToneSpec): void {
    const context = this.context!;
    const attack = spec.attack ?? 0.004;
    const source = context.createOscillator();
    const level = context.createGain();
    source.type = spec.type ?? "sine";
    source.frequency.setValueAtTime(spec.from, at);
    if (spec.to) source.frequency.exponentialRampToValueAtTime(spec.to, at + attack + spec.decay);
    this.envelope(level.gain, at, attack, spec.decay, spec.level);
    source.connect(level).connect(out);
    source.onended = () => { source.disconnect(); level.disconnect(); spec.then?.(); };
    source.start(at);
    source.stop(at + attack + spec.decay + 0.05);
  }

  /** A puff of filtered noise; the filter may sweep. */
  private burst(out: AudioNode, at: number, spec: BurstSpec): void {
    const context = this.context!;
    const attack = spec.attack ?? 0.003;
    const source = context.createBufferSource();
    const tone = context.createBiquadFilter();
    const level = context.createGain();
    source.buffer = this.noise;
    tone.type = spec.type; tone.Q.value = spec.q ?? 0.7;
    tone.frequency.setValueAtTime(spec.from, at);
    if (spec.to) tone.frequency.exponentialRampToValueAtTime(spec.to, at + attack + spec.decay * 0.7);
    this.envelope(level.gain, at, attack, spec.decay, spec.level);
    source.connect(tone).connect(level).connect(out);
    source.onended = () => { source.disconnect(); tone.disconnect(); level.disconnect(); };
    source.start(at, this.random() * 3, attack + spec.decay + 0.05);
  }

  /** Somewhere to send a voice so it is heard from its place in the world; unhooked `seconds` on, when it has ended. */
  private placed(heard: Heard, seconds: number): GainNode {
    const context = this.context!;
    const level = context.createGain();
    level.gain.value = heard.gain;
    let last: AudioNode = level;
    if (typeof context.createStereoPanner === "function") {
      const pan = context.createStereoPanner();
      pan.pan.value = heard.pan;
      level.connect(pan);
      last = pan;
    }
    last.connect(this.buses!.effects);
    // A silent note that ends when the voice has: its end unhooks the chain.
    this.tone(level, context.currentTime, { from: 30, decay: seconds, level: SILENT, then: () => { level.disconnect(); last.disconnect(); } });
    return level;
  }

  /** A songbird: a few quick notes, each sliding up or down. */
  private chirp(out: AudioNode, at: number, level: number): void {
    const r = this.random;
    const base = 2300 + r() * 2200;
    let when = at;
    for (let i = 0, notes = 2 + Math.floor(r() * 4); i < notes; i += 1) {
      const pitch = base * (0.9 + r() * 0.3);
      this.tone(out, when, { from: pitch, to: pitch * (r() < 0.5 ? 1.3 : 0.8), attack: 0.008, decay: 0.05 + r() * 0.05, level });
      when += 0.07 + r() * 0.08;
    }
  }

  /** A far bell: a strike and its slower-dying overtones. */
  private bell(out: AudioNode, at: number): void {
    const pitch = [196, 220, 261.63][Math.floor(this.random() * 3)] ?? 220;
    this.strike(out, at, pitch, FAR_BELL, 0.12);
  }

  /** One stroke of a bell with the voice `voice` on the strike note `pitch`. `ring` stretches how long it takes to die away. */
  private strike(out: AudioNode, at: number, pitch: number, voice: BellVoice, level: number, ring = 1): void {
    for (const [ratio, amount, decay] of voice) {
      this.tone(out, at, { from: pitch * ratio, attack: 0.005, decay: decay * ring, level: level * amount });
    }
  }

  /** The bells in their bed keep quiet until `until`, so that none of them strikes across a phrase rung on purpose. */
  private restBells(until: number): void {
    if (this.nextBell < until) this.nextBell = until;
  }

  /**
   * The mail plane's small engine (ENGINE): two coughs, then it catches, runs up, settles to a hum and thins away.
   * The hum is a low sawtooth with the top taken off and a rounder note an octave over it, gliding up as the engine
   * gathers itself and back down a little as it settles; a slow throb keeps it uneven, and a breath of noise is the
   * airscrew's wind. Slow enough at the catch to be heard as separate beats, it runs together into a hum.
   */
  private engine(out: AudioNode, at: number): void {
    const context = this.context!;
    for (const [after, level] of [[0, 0.07], [0.45, 0.09]] as const) {
      this.tone(out, at + after, { type: "sawtooth", from: 62, to: 36, attack: 0.01, decay: 0.16, level });
      this.burst(out, at + after, { type: "lowpass", from: 520, to: 220, attack: 0.01, decay: 0.14, level: level * 0.8 });
    }
    const catches = at + ENGINE.catches, runs = at + ENGINE.runs, settles = at + ENGINE.settles, thins = at + ENGINE.thins, gone = at + ENGINE.gone;
    const level = context.createGain();
    level.gain.setValueAtTime(SILENT, catches);
    level.gain.linearRampToValueAtTime(0.085, runs);
    level.gain.linearRampToValueAtTime(0.055, settles);
    level.gain.setValueAtTime(0.055, thins);
    level.gain.exponentialRampToValueAtTime(SILENT, gone);
    level.connect(out);
    // The throb sits before the level, so the level alone decides when the engine has gone.
    const throb = context.createGain();
    throb.gain.value = 0.85;
    throb.connect(level);
    const depth = context.createGain();
    depth.gain.value = 0.15;
    depth.connect(throb.gain);
    const top = context.createBiquadFilter();
    top.type = "lowpass"; top.Q.value = 0.8;
    top.frequency.setValueAtTime(170, catches);
    top.frequency.exponentialRampToValueAtTime(460, runs);
    top.frequency.exponentialRampToValueAtTime(340, settles);
    top.connect(throb);
    const body = context.createGain();
    body.gain.value = 0.4;
    body.connect(throb);
    const wind = context.createBiquadFilter();
    wind.type = "bandpass"; wind.frequency.value = 520; wind.Q.value = 0.7;
    const windLevel = context.createGain();
    windLevel.gain.value = 0.3;
    wind.connect(windLevel).connect(throb);

    const hum = context.createOscillator(), round = context.createOscillator(), wobble = context.createOscillator();
    const air = context.createBufferSource();
    hum.type = "sawtooth"; round.type = "triangle"; wobble.frequency.value = 6.5;
    for (const [source, octave] of [[hum, 1], [round, 2]] as const) {
      source.frequency.setValueAtTime(ENGINE.hum.catches * octave, catches);
      source.frequency.exponentialRampToValueAtTime(ENGINE.hum.runs * octave, runs);
      source.frequency.exponentialRampToValueAtTime(ENGINE.hum.settles * octave, settles);
    }
    air.buffer = this.noise; air.loop = true;
    hum.connect(top); round.connect(body); wobble.connect(depth); air.connect(wind);
    const parts: AudioNode[] = [hum, round, wobble, air, top, body, wind, windLevel, depth, throb, level];
    hum.onended = () => { for (const part of parts) part.disconnect(); };
    for (const source of [hum, round, wobble]) { source.start(catches); source.stop(gone + 0.05); }
    air.start(catches, this.random() * 3);
    air.stop(gone + 0.05);
  }

  /** The wandering music: a few plucked notes over one held chord, then a long quiet. */
  private scheduleMusic(now: number): void {
    const out = this.music;
    if (!out) return;
    const r = this.random;
    // After a mute or a hidden page, pick up from now rather than playing what was missed.
    if (this.nextNote < now) this.nextNote = now + 0.1;
    while (this.nextNote < now + AHEAD) {
      if (this.phraseLeft <= 0) {
        this.chord = (this.chord + 1 + (r() < 0.3 ? 1 : 0)) % CHORD_ROOTS.length;
        this.pad(out, this.nextNote, CHORD_ROOTS[this.chord] ?? CHORD_ROOTS[0]!);
        this.phraseLeft = 4 + Math.floor(r() * 4);
      }
      const step = [-2, -1, 1, 1, 2][Math.floor(r() * 5)] ?? 1;
      this.scaleAt = Math.min(SCALE.length - 1, Math.max(0, this.scaleAt + step));
      const pitch = SCALE[this.scaleAt] ?? SCALE[0]!;
      this.tone(out, this.nextNote, { type: "triangle", from: pitch, attack: 0.006, decay: 1.3, level: 0.16 });
      this.tone(out, this.nextNote, { from: pitch * 2, attack: 0.006, decay: 0.5, level: 0.04 });
      this.phraseLeft -= 1;
      this.nextNote += MUSIC_BEAT * ([0.5, 1, 1, 1.5][Math.floor(r() * 4)] ?? 1);
      if (this.phraseLeft === 0) this.nextNote += MUSIC_BEAT * (4 + Math.floor(r() * 5));
    }
  }

  /** A soft chord under a phrase: its root and the fifth above, swelling in and fading over ten seconds. */
  private pad(out: AudioNode, at: number, root: number): void {
    const context = this.context!;
    const level = context.createGain();
    level.gain.setValueAtTime(SILENT, at);
    level.gain.linearRampToValueAtTime(0.07, at + 2.5);
    level.gain.linearRampToValueAtTime(0.055, at + 6);
    level.gain.exponentialRampToValueAtTime(SILENT, at + 10);
    level.connect(out);
    for (const pitch of [root, root * 1.5]) {
      const source = context.createOscillator();
      source.frequency.value = pitch;
      source.connect(level);
      source.onended = () => { source.disconnect(); level.disconnect(); };
      source.start(at);
      source.stop(at + 10.1);
    }
  }

  /** The bandstand's tune, a beat at a time: a bass note on each bar and a music-box note on most beats. */
  private scheduleBand(now: number): void {
    const out = this.band;
    if (!out) return;
    if (this.nextBandBeat < now) this.nextBandBeat = now + 0.1;
    while (this.nextBandBeat < now + AHEAD) {
      const step = this.bandStep % BAND_TUNE.length;
      const at = this.nextBandBeat;
      if (step % 3 === 0) this.tone(out, at, { type: "triangle", from: BAND_BASS[step / 3] ?? BAND_BASS[0]!, decay: 0.55, level: 0.12 });
      const pitch = BAND_TUNE[step] ?? 0;
      if (pitch > 0) {
        this.tone(out, at, { from: pitch, decay: 0.9, level: 0.16 });
        this.tone(out, at, { from: pitch * 3, decay: 0.25, level: 0.04 });
        this.tone(out, at, { from: pitch * 5.4, decay: 0.1, level: 0.015 });
      }
      this.bandStep += 1;
      this.nextBandBeat += BAND_BEAT;
    }
  }

  private meow(heard: Heard, at: number): void {
    const context = this.context!;
    const out = this.placed(heard, 1);
    const mouth = context.createBiquadFilter();
    mouth.type = "bandpass"; mouth.Q.value = 4;
    mouth.frequency.setValueAtTime(1500, at);
    mouth.frequency.linearRampToValueAtTime(2300, at + 0.15);
    mouth.frequency.linearRampToValueAtTime(1100, at + 0.6);
    mouth.connect(out);
    const pitch = 500 + this.random() * 80;
    this.tone(mouth, at, { type: "sawtooth", from: pitch, to: pitch * 0.82, attack: 0.07, decay: 0.5, level: 0.35, then: () => mouth.disconnect() });
  }

  private bark(heard: Heard, at: number): void {
    const out = this.placed(heard, 1);
    const pitch = 230 + this.random() * 50;
    for (const when of [at, at + 0.22]) {
      this.tone(out, when, { type: "sawtooth", from: pitch, to: pitch * 0.6, attack: 0.006, decay: 0.09, level: 0.12 });
      this.burst(out, when, { type: "bandpass", from: 1000, q: 1, attack: 0.004, decay: 0.07, level: 0.14 });
    }
  }

  private shot(name: OneShot, at: number): void {
    const { effects, ui } = this.buses!;
    switch (name) {
      case "whoosh":
        this.burst(effects, at, { type: "bandpass", from: 280, to: 1700, q: 0.8, attack: 0.45, decay: 0.75, level: 0.3 });
        break;
      case "zoomIn":
        this.burst(effects, at, { type: "bandpass", from: 500, to: 2200, q: 0.9, attack: 0.18, decay: 0.3, level: 0.2 });
        this.tone(effects, at, { from: 330, to: 660, attack: 0.15, decay: 0.25, level: 0.04 });
        break;
      case "zoomOut":
        this.burst(effects, at, { type: "bandpass", from: 2000, to: 450, q: 0.9, attack: 0.1, decay: 0.4, level: 0.2 });
        this.tone(effects, at, { from: 620, to: 300, attack: 0.08, decay: 0.35, level: 0.04 });
        break;
      case "jump":
        this.burst(effects, at, { type: "highpass", from: 1400, attack: 0.03, decay: 0.1, level: 0.1 });
        this.tone(effects, at, { from: 230, to: 430, attack: 0.01, decay: 0.11, level: 0.1 });
        break;
      case "land":
        this.tone(effects, at, { from: 130, to: 55, decay: 0.13, level: 0.22 });
        this.burst(effects, at, { type: "lowpass", from: 900, decay: 0.07, level: 0.2 });
        break;
      case "hover":
        this.tone(ui, at, { from: 1750, attack: 0.003, decay: 0.035, level: 0.05 });
        break;
      case "click":
        this.tone(ui, at, { type: "triangle", from: 640, to: 430, attack: 0.002, decay: 0.06, level: 0.16 });
        this.burst(ui, at, { type: "highpass", from: 3000, attack: 0.001, decay: 0.012, level: 0.06 });
        break;
      case "paperOpen":
        for (const [after, level] of [[0, 0.12], [0.07, 0.09], [0.15, 0.12]] as const) this.burst(ui, at + after, { type: "highpass", from: 2200, attack: 0.02, decay: 0.06, level });
        break;
      case "paperClose":
        for (const [after, level] of [[0, 0.12], [0.08, 0.07]] as const) this.burst(ui, at + after, { type: "highpass", from: 1800, attack: 0.015, decay: 0.07, level });
        break;
      case "arrive":
        for (const [after, note] of [[0, 74], [0.13, 81], [0.26, 86]] as const) {
          this.tone(ui, at + after, { from: hz(note), attack: 0.005, decay: 1.4, level: 0.11 });
          this.tone(ui, at + after, { from: hz(note) * 2, attack: 0.005, decay: 0.5, level: 0.03 });
        }
        break;
      case "select":
        this.tone(ui, at, { from: hz(81), attack: 0.004, decay: 0.5, level: 0.08 });
        this.tone(ui, at + 0.09, { from: hz(88), attack: 0.004, decay: 0.6, level: 0.07 });
        break;
      case "chime":
        // A small brass chime, two bars struck one after the other: up a fourth, on to the waltz's home note. Each is
        // a round note with a struck bar's two overtones over it, which are what make it metal and not a whistle.
        for (const [after, note, decay] of [[0, 86, 0.24], [0.11, 91, 0.3]] as const) {
          this.tone(ui, at + after, { type: "triangle", from: hz(note), attack: 0.003, decay, level: 0.085 });
          this.tone(ui, at + after, { from: hz(note) * 2.76, attack: 0.002, decay: decay * 0.4, level: 0.022 });
          this.tone(ui, at + after, { from: hz(note) * 5.4, attack: 0.001, decay: 0.05, level: 0.008 });
        }
        break;
      case "beatTick":
        // A soft wooden tick: a knock that drops as it dies, the hollow of the wood under it, and the tap itself.
        this.tone(effects, at, { type: "triangle", from: 880, to: 620, attack: 0.001, decay: 0.045, level: 0.11 });
        this.tone(effects, at, { from: 330, to: 250, attack: 0.001, decay: 0.03, level: 0.05 });
        this.burst(effects, at, { type: "bandpass", from: 2100, q: 2.2, attack: 0.001, decay: 0.014, level: 0.05 });
        break;
      case "bellPull":
        // One pull: the bell from beside its rope, and the soft knock of the clapper on it.
        this.strike(effects, at, ROPE_BELL, NEAR_BELL, 0.13);
        this.burst(effects, at, { type: "lowpass", from: 650, attack: 0.002, decay: 0.05, level: 0.05 });
        break;
      case "quarters":
        // The bells across the town answer with their own four notes, each ringing into the next, the last the longest.
        QUARTERS.forEach((pitch, i) => this.strike(effects, at + i * QUARTERS_BEAT, pitch, FAR_BELL, 0.1, i === QUARTERS.length - 1 ? 1.3 : 1));
        this.restBells(at + QUARTERS.length * QUARTERS_BEAT + 4);
        break;
      case "engine":
        this.engine(effects, at);
        break;
      case "farewell":
        // Three slow notes coming home in the warm voice, the last left to ring on.
        FAREWELL.forEach((pitch, i) => this.strike(effects, at + i * FAREWELL_BEAT, pitch, NEAR_BELL, 0.11, i === FAREWELL.length - 1 ? 1.4 : 1));
        this.restBells(at + FAREWELL.length * FAREWELL_BEAT + 5);
        break;
    }
  }
}
