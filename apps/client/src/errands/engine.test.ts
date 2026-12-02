import { describe, expect, it } from "vitest";
import type { WalkTick } from "../courier/story";
import {
  CAPTION_MS, CARD_COVER_MS, CARD_DELAY_MS, CARD_TOTAL_MS, ENCORE_RADIUS, ENCORE_SECONDS, ENDING_DELAY_MS, HORIZON_AFTER_MS,
  LETTER_GAP_MS, LETTER_RADIUS, LINGER_SPEED, OPENING_DISTANCE, OPENING_MS, TOAST_MS, createErrandEngine,
} from "./engine";
import { SCRIPT } from "./script";
import {
  ANCHOR_IDS, ERRAND_IDS, ESCAPE_RADIUS,
  type AnchorId, type AnchorLookup, type ErrandEvent, type ErrandId, type ErrandSave, type StampState,
} from "./types";

// --- a made-up island ---------------------------------------------------------------------------------------------

type Place = readonly [x: number, z: number, radius: number];

/** Roughly where the plan puts things, and far enough apart that no two places overlap unless a test means them to. */
const PLACES: Record<AnchorId, Place> = {
  "pillar-box": [-142, -31, 3],
  "palm-house": [-130, 42, 4],
  "marmalade": [-33, -32, 3],
  "fish-stall": [-25, -40, 3],
  "bandstand": [-60, -118, 4],
  "page-1": [-66, -126, 1.5], "page-2": [-54, -126, 1.5], "page-3": [-66, -110, 1.5], "page-4": [-54, -110, 1.5], "page-5": [-60, -103, 1.5],
  "lending-shelf": [-26, -94, 3],
  "socks": [-18, -90, 2.5],
  "wharf": [126, 56, 3],
  "quay-view": [133, 61, 3],
  "kit": [68, -19, 3],
  "embankment-end": [170, 62, 4],
  "chalk": [0, -10, 2.5],
  // The row of eight: 2.2 apart with a radius of 1.3, so neighbours overlap a little, as chalk squares do.
  "square-1": [-7.7, -4, 1.3], "square-2": [-5.5, -4, 1.3], "square-3": [-3.3, -4, 1.3], "square-4": [-1.1, -4, 1.3],
  "square-5": [1.1, -4, 1.3], "square-6": [3.3, -4, 1.3], "square-7": [5.5, -4, 1.3], "square-8": [7.7, -4, 1.3],
  "yard": [-76, 109.5, 3],
  "big-door": [-68, 104, 2.5],
  "bell-keeper": [12, 21.5, 3],
  "bridge-battersea": [-90, 64, 4], "bridge-westminster": [0, 78, 4], "bridge-tower": [114, 68, 4],
  "wren": [136, 52, 3],
  "mail-sack": [120, 56, 2],
  "mooring": [132, 68, 3],
  "evening-start": [-92.5, 79, 3],
};
const SPAWN = { x: -142, z: -48 };
const SQUARES = ["square-1", "square-2", "square-3", "square-4", "square-5", "square-6", "square-7", "square-8"] as const;

const MORNING = ["morning-collection", "marmalades-breakfast", "pages-on-the-wind"] as const;
const AFTERNOON = ["overdue-book", "postcard-of-the-horizon", "hopscotch"] as const;
const EVENING = ["tea-at-the-yard", "evening-quarters", "paper-boats"] as const;
const NINE = [...MORNING, ...AFTERNOON, ...EVENING] as const;

/** What a game that has not begun saves. */
const NEW_GAME: ErrandSave = { v: 1, done: [], active: "morning-collection", steps: {}, escaped: false, encore: false };

// --- the harness --------------------------------------------------------------------------------------------------

type Options = { save?: ErrandSave | null; easyHop?: boolean; places?: Partial<Record<AnchorId, Place>> };

/** An engine, a clock and a courier to walk about with. Every event the engine gives is kept in `log`. */
function begin(options: Options = {}) {
  const places = { ...PLACES, ...options.places };
  const anchors: AnchorLookup = (id) => {
    const [x, z, radius] = places[id];
    return { id, x, y: 0, z, radius, stand: { x, z } };
  };
  const engine = createErrandEngine({ script: SCRIPT, anchors, save: options.save, easyHop: options.easyHop });
  const log: ErrandEvent[] = [];
  // Not from zero: an engine that mistook "no time yet" for a time would show it.
  let now = 1000;
  let x = SPAWN.x;
  let z = SPAWN.z;
  const keep = (events: readonly ErrandEvent[]): readonly ErrandEvent[] => {
    log.push(...events);
    return events;
  };
  const h = {
    engine, log, anchors,
    get now() { return now; },
    get snap() { return engine.snapshot(); },
    /** One walking step `ms` later: standing still where she is, unless told otherwise. */
    tick(ms = 100, extra: Partial<WalkTick> = {}) {
      now += ms;
      if (extra.x !== undefined) x = extra.x;
      if (extra.z !== undefined) z = extra.z;
      return keep(engine.walk({ x, y: 0, z, speed: 0, grounded: true, landed: false, dt: ms / 1000, nowMs: now, ...extra }));
    },
    /** Stands where she is for `ms`, a tenth of a second at a time. */
    wait(ms: number) {
      const events: ErrandEvent[] = [];
      for (let left = ms; left > 0; left -= 100) events.push(...h.tick(Math.min(100, left)));
      return events;
    },
    /** She arrives at a place, still walking. */
    go(id: AnchorId, extra: Partial<WalkTick> = {}) {
      const at = anchors(id);
      return h.tick(100, { x: at.x, z: at.z, speed: 3, ...extra });
    },
    press: () => keep(engine.interact(now)),
    /** E at an exact time, for the bell. */
    pressAt(ms: number) {
      now = ms;
      return keep(engine.interact(ms));
    },
    dismiss: () => keep(engine.dismiss(now)),
    choose: (id: ErrandId) => keep(engine.choose(id)),
    horizon: () => keep(engine.horizon()),
    answer: (choice: Parameters<typeof engine.ending>[0]) => keep(engine.ending(choice, now)),
    reset: () => keep(engine.reset(now)),
    /** One flying step `ms` later, with the plane at (px, pz). */
    fly(ms: number, px: number, pz: number, free = true) {
      now += ms;
      return keep(engine.fly({ x: px, y: 60, z: pz, speed: 40, free, dt: ms / 1000, nowMs: now }));
    },
  };
  return h;
}
type Harness = ReturnType<typeof begin>;

const errand = (id: ErrandId) => SCRIPT.errands[ERRAND_IDS.indexOf(id)]!;
const types = (events: readonly ErrandEvent[]) => events.map((event) => event.type);
const only = <T extends ErrandEvent["type"]>(events: readonly ErrandEvent[], type: T) =>
  events.filter((event): event is Extract<ErrandEvent, { type: T }> => event.type === type);
const states = (h: Harness): StampState[] => h.snap.stamps.map((stamp) => stamp.state);
const locked = (count: number): StampState[] => Array.from({ length: count }, () => "locked" as const);

/** The "line" event for a line of a step's conversation. */
function spoken(id: ErrandId, step: number, line = 0): ErrandEvent {
  const { who, text } = errand(id).steps[step]!.lines![line]!;
  return { type: "line", who, text, held: true };
}
/** The "line" event for a passing caption. */
const passing = (text: string, who: string | null = null): ErrandEvent => ({ type: "line", who, text, held: false });
const blurb = (id: ErrandId): ErrandEvent => passing(errand(id).blurb);
const progress = (id: ErrandId, spot: AnchorId, got: number, of: number): ErrandEvent => ({ type: "progress", id, spot, got, of });

const stepOf = (h: Harness, id: ErrandId): number => h.engine.save().steps[id]?.step ?? 0;
const isDone = (h: Harness, id: ErrandId): boolean => h.engine.save().done.includes(id);

/** Reads a conversation through, and sits out a scene card and the pause before it. */
function settle(h: Harness): void {
  for (let guard = 0; guard < 400; guard += 1) {
    const snap = h.snap;
    if (snap.dialogue) h.press();
    else if (h.engine.hold || (snap.active === null && snap.done < snap.total && snap.flight === "none")) h.tick(100);
    else return;
  }
  throw new Error("The story did not settle");
}

/** Does the present step of an errand the way a player would, and reads what it says. Leaves a scene card to the test. */
function advance(h: Harness, id: ErrandId): void {
  settle(h);
  if (h.snap.active?.id !== id) h.choose(id);
  if (h.snap.active?.kind === "escape") {
    // Being in the air is never in the save, so the flight is told from the snapshot.
    h.fly(100, 150, 68, false);
    h.fly(100, 230, 68, true);
    h.fly(100, ESCAPE_RADIUS + 10, 0, true);
    return;
  }
  const step = errand(id).steps[stepOf(h, id)]!;
  const mask = h.engine.save().steps[id]?.mask ?? 0;
  switch (step.kind) {
    case "talk": case "deliver": case "board":
      h.go(step.at);
      h.press();
      break;
    case "visit":
      h.go(step.at);
      break;
    case "linger":
      h.go(step.at);
      h.wait(step.seconds * 1000);
      break;
    case "collect": case "float": {
      // A page is picked up by walking over it; everything else of the kind wants E.
      const keyed = step.kind !== "collect" || step.touch !== true;
      step.at.forEach((spot, index) => {
        if ((mask >> index & 1) === 1) return;
        h.go(spot);
        if (keyed) h.press();
      });
      break;
    }
    case "hop":
      step.at.forEach((spot, index) => {
        if ((mask >> index & 1) === 0) h.go(spot, { landed: true });
      });
      break;
    case "beat":
      h.go(step.at);
      h.tick(100);
      for (let pull = 0; pull < step.hits; pull += 1) {
        const beat = h.snap.beat!;
        const next = beat.epochMs + (Math.floor((h.now - beat.epochMs) / beat.periodMs) + 1) * beat.periodMs;
        h.tick(next - h.now);
        h.press();
      }
      break;
    default:
      break;
  }
  while (h.snap.dialogue) h.press();
}

/** Plays errands through to their stamps, in the order given. */
function play(h: Harness, ...ids: readonly ErrandId[]): Harness {
  for (const id of ids) {
    for (let guard = 0; guard < 12 && !isDone(h, id); guard += 1) advance(h, id);
    if (!isDone(h, id)) throw new Error(`${id} could not be finished`);
  }
  return h;
}

/** Plays an errand as far as the start of one of its steps. */
function upTo(h: Harness, id: ErrandId, step: number): Harness {
  for (let guard = 0; guard < 12 && stepOf(h, id) < step; guard += 1) advance(h, id);
  if (stepOf(h, id) !== step || isDone(h, id)) throw new Error(`${id} did not reach step ${step}`);
  return h;
}

/** Nine stamps and the finale's errands on the quay done: she stands at the mooring, about to board. */
const atTheMooring = (): Harness => {
  const h = upTo(play(begin(), ...NINE), "sky-road", 3);
  h.go("mooring");
  return h;
};

/** Up and flying by the controls, east of the wharf and out of reach of every letter's place. */
function airborne(): Harness {
  const h = atTheMooring();
  h.press();
  h.fly(100, 150, 68, false);
  h.fly(100, 230, 68, true);
  return h;
}

/** All ten played, and the ending's words up. */
function flownOut(): Harness {
  const h = play(begin(), ...ERRAND_IDS);
  h.fly(3500, ESCAPE_RADIUS + 50, 0);
  if (h.snap.ending === null) throw new Error("The ending did not come");
  return h;
}

// --- the tests ----------------------------------------------------------------------------------------------------

describe("a new game", () => {
  it("starts on errand one, free to walk, with nothing said", () => {
    const h = begin();
    expect(h.engine.hold).toBe(false);
    expect(h.engine.cameraHold).toBe(false);
    expect(h.engine.course).toBe("auto");
    const snap = h.snap;
    expect(snap.dialogue).toBeNull();
    expect(snap).toMatchObject({
      version: 1, chapter: "morning", clock: "7:40", done: 0, total: 10, caption: null, prompt: null, beat: null, linger: null,
      toast: null, stamped: null, card: null, opening: SCRIPT.opening, premise: SCRIPT.opening, flight: "none", letters: null,
      horizon: "hidden", ending: null,
    });
    expect(snap.phrases).toEqual(SCRIPT.phrases);
    expect(snap.active).toEqual({
      id: "morning-collection", number: 1, title: "The Morning Collection", label: "Empty the pillar box on Kew Road", kind: "collect", count: null,
    });
    expect(states(h)).toEqual(["active", ...locked(9)]);
    expect(snap.stamps.map((stamp) => stamp.id)).toEqual([...ERRAND_IDS]);
    expect(snap.stamps.map((stamp) => stamp.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(snap.stamps[1]).toEqual({
      id: "marmalades-breakfast", number: 2, chapter: "morning", title: "Marmalade's Breakfast", place: "Covent Garden",
      blurb: errand("marmalades-breakfast").blurb, keepsake: "A ginger paw print on the cowling", stamp: "paw", state: "locked", encore: false,
    });
    expect(h.engine.target()?.id).toBe("pillar-box");
    expect(h.engine.save()).toEqual(NEW_GAME);
    // Her first step changes none of that.
    expect(h.tick()).toEqual([]);
    expect(h.engine.hold).toBe(false);
    expect(h.snap.dialogue).toBeNull();
  });

  it("keeps the opening note out until she has plainly set off", () => {
    const h = begin();
    h.tick();
    h.tick(100, { x: SPAWN.x + 3, speed: 3 });
    expect(h.snap.opening).toBe(SCRIPT.opening);
    h.tick(100, { x: SPAWN.x + 3.01, speed: 3 });
    expect(h.snap.opening).toBeNull();
    expect(h.snap.premise).toBe(SCRIPT.opening);
  });

  it("puts the opening note away after nine seconds if she has not moved", () => {
    const h = begin();
    h.tick();
    h.wait(8900);
    expect(h.snap.opening).toBe(SCRIPT.opening);
    h.tick(100);
    expect(h.snap.opening).toBeNull();
  });

  it("keeps the later errands shut until their turn", () => {
    const h = begin();
    h.tick();
    // The cat's errand opens only when the first is done.
    h.go("marmalade");
    expect(h.snap.prompt).toBeNull();
    expect(h.press()).toEqual([]);
    expect(h.choose("marmalades-breakfast")).toEqual([]);
    expect(h.snap.active?.id).toBe("morning-collection");
    play(h, "morning-collection");
    // And the afternoon's only after the morning.
    h.go("lending-shelf");
    expect(h.snap.prompt).toBeNull();
    expect(h.press()).toEqual([]);
    expect(h.choose("overdue-book")).toEqual([]);
    expect(h.choose("sky-road")).toEqual([]);
    expect(states(h)).toEqual(["done", "active", "open", ...locked(7)]);
  });

  it("keeps the timings the story was written to", () => {
    expect({
      CAPTION_MS, CARD_DELAY_MS, CARD_COVER_MS, CARD_TOTAL_MS, LINGER_SPEED, ENCORE_RADIUS, ENCORE_SECONDS, LETTER_RADIUS, LETTER_GAP_MS,
      HORIZON_AFTER_MS, ENDING_DELAY_MS, OPENING_DISTANCE, OPENING_MS,
    }).toEqual({
      CAPTION_MS: 5000, CARD_DELAY_MS: 1200, CARD_COVER_MS: 700, CARD_TOTAL_MS: 3100, LINGER_SPEED: 0.4, ENCORE_RADIUS: 14, ENCORE_SECONDS: 10.6,
      LETTER_RADIUS: 90, LETTER_GAP_MS: 6000, HORIZON_AFTER_MS: 40000, ENDING_DELAY_MS: 3500, OPENING_DISTANCE: 3, OPENING_MS: 9000,
    });
  });
});

describe("the snapshot", () => {
  it("is the same object while nothing on the screen changes", () => {
    const h = begin();
    h.wait(9200);
    const before = h.snap;
    for (let i = 0; i < 600; i += 1) expect(h.tick(16)).toEqual([]);
    expect(h.snap).toBe(before);
    expect(h.snap.version).toBe(before.version);
  });

  it("is a new object, one version on, when something does", () => {
    const h = begin();
    const first = h.snap;
    h.tick();
    expect(h.snap).toBe(first);
    // Arriving at the box puts the note away and offers E: one change of screen, one version.
    h.go("pillar-box");
    const second = h.snap;
    expect(second).not.toBe(first);
    expect(second.version).toBe(first.version + 1);
    expect(first.prompt).toBeNull();
    expect(h.snap).toBe(second);
  });

  it("does not change while a wait or the bell's swing is only running", () => {
    const h = upTo(play(begin(), "morning-collection"), "marmalades-breakfast", 3);
    h.tick();
    const waiting = h.snap;
    expect(waiting.linger).toEqual({ running: true, seconds: 5, seq: 0 });
    expect(h.wait(4000)).toEqual([]);
    // The stamp's toast and the last caption have gone meanwhile; the wait itself changed nothing more.
    expect(h.snap.linger).toEqual(waiting.linger);
    const still = h.snap;
    h.tick(16);
    h.tick(16);
    expect(h.snap).toBe(still);
  });
});

describe("errand one", () => {
  it("is played through: empty the box, carry the letter, and the stamp lands", () => {
    const h = begin();
    h.tick();
    expect(h.snap.prompt).toBeNull();
    expect(h.press()).toEqual([]);

    expect(h.go("pillar-box")).toEqual([]);
    expect(h.snap.prompt).toEqual({ action: "Empty the pillar box" });
    expect(h.press()).toEqual([progress("morning-collection", "pillar-box", 1, 1), spoken("morning-collection", 0)]);
    expect(h.engine.hold).toBe(true);
    expect(h.snap.dialogue).toEqual({
      who: null, text: "One letter in the box. 'Mr Fenn, The Palm House, Kew.' The handwriting leans, as if into wind.", more: false,
    });
    expect(h.snap.prompt).toBeNull();
    // The step is not over until its words are read.
    expect(h.snap.active?.label).toBe("Empty the pillar box on Kew Road");
    expect(h.tick()).toEqual([]);
    expect(h.press()).toEqual([{ type: "step", id: "morning-collection", step: 0 }]);
    expect(h.engine.hold).toBe(false);
    expect(h.snap.dialogue).toBeNull();
    expect(h.snap.active).toMatchObject({ label: "Take the letter to the Palm House", kind: "deliver", count: null });
    expect(h.engine.target()?.id).toBe("palm-house");

    h.go("palm-house");
    expect(h.snap.prompt).toEqual({ action: "Give Mr Fenn his letter" });
    expect(h.press()).toEqual([spoken("morning-collection", 1, 0)]);
    expect(h.snap.dialogue).toMatchObject({ who: "Mr Fenn", more: true });
    expect(h.press()).toEqual([spoken("morning-collection", 1, 1)]);
    expect(h.snap.dialogue).toMatchObject({ who: null, more: false });
    expect(h.snap.dialogue?.text).toMatch(/^Mabel's had a sniff/);
    expect(h.snap.done).toBe(0);
    expect(h.press()).toEqual([
      { type: "step", id: "morning-collection", step: 1 },
      { type: "errand-done", id: "morning-collection", done: 1 },
      { type: "started", id: "marmalades-breakfast" },
      blurb("marmalades-breakfast"),
    ]);

    const snap = h.snap;
    expect(h.engine.hold).toBe(false);
    expect(snap).toMatchObject({
      done: 1, chapter: "morning", clock: "7:40", dialogue: null, card: null,
      stamped: { id: "morning-collection", seq: 1 },
      toast: { text: "Stamp added: The Morning Collection", seq: 1 },
      caption: { who: null, text: errand("marmalades-breakfast").blurb, seq: 1 },
    });
    expect(states(h)).toEqual(["done", "active", "open", ...locked(7)]);
    expect(snap.active).toMatchObject({ id: "marmalades-breakfast", number: 2, title: "Marmalade's Breakfast", label: "Say good morning to Marmalade" });
    expect(h.engine.target()?.id).toBe("marmalade");
  });

  it("is followed by the nearest open errand", () => {
    // From the Palm House the market is nearer than the park.
    expect(play(begin(), "morning-collection").snap.active?.id).toBe("marmalades-breakfast");
    // With Mr Fenn stood beside the park instead, the band's errand is.
    const h = play(begin({ places: { "palm-house": [-70, -100, 4] } }), "morning-collection");
    expect(h.snap.active?.id).toBe("pages-on-the-wind");
    expect(h.log.slice(-2)).toEqual([{ type: "started", id: "pages-on-the-wind" }, blurb("pages-on-the-wind")]);
  });
});

describe("conversations", () => {
  it("hold her until read, and Escape closes one with what it was finishing still finished", () => {
    const h = begin();
    h.tick();
    expect(h.dismiss()).toEqual([]);
    advance(h, "morning-collection");
    h.go("palm-house");
    h.press();
    expect(h.engine.hold).toBe(true);
    expect(h.snap.dialogue).toMatchObject({ who: "Mr Fenn", more: true });
    // Time goes by; nothing moves on by itself.
    expect(h.wait(3000)).toEqual([]);
    expect(h.engine.hold).toBe(true);
    expect(h.snap.dialogue).toMatchObject({ who: "Mr Fenn" });
    expect(types(h.dismiss())).toEqual(["step", "errand-done", "started", "line"]);
    expect(h.engine.hold).toBe(false);
    expect(h.snap.dialogue).toBeNull();
    expect(h.snap.done).toBe(1);
    expect(h.dismiss()).toEqual([]);
  });

  it("say each line as a held line, and passing captions as lines that do not hold", () => {
    const h = play(begin(), "morning-collection");
    const lines = only(h.log, "line");
    expect(lines.map((line) => line.held)).toEqual([true, true, true, false]);
    expect(lines.map((line) => line.who)).toEqual([null, "Mr Fenn", null, null]);
  });
});

describe("choosing an errand", () => {
  it("lets E at another open errand's place take that errand up, and keeps the first one's place", () => {
    const h = play(begin(), "morning-collection");
    advance(h, "marmalades-breakfast");
    expect(h.snap.active).toMatchObject({ id: "marmalades-breakfast", label: "Ask Mr Quince for fish-ends" });

    h.go("bandstand");
    expect(h.snap.prompt).toEqual({ action: "Speak to Mr Linnet" });
    expect(h.press()).toEqual([{ type: "started", id: "pages-on-the-wind" }, spoken("pages-on-the-wind", 0)]);
    expect(h.engine.hold).toBe(true);
    expect(states(h).slice(0, 3)).toEqual(["done", "open", "active"]);
    expect(h.engine.save().steps["marmalades-breakfast"]).toEqual({ step: 1, mask: 0 });
    expect(h.press()).toEqual([{ type: "step", id: "pages-on-the-wind", step: 0 }]);
    expect(h.snap.active).toMatchObject({ id: "pages-on-the-wind", number: 3, label: "Gather the waltz pages (0/5)", kind: "collect", count: [0, 5] });

    // Back to the cat by the stamp card: she is still to ask Mr Quince.
    expect(h.choose("marmalades-breakfast")).toEqual([{ type: "started", id: "marmalades-breakfast" }, blurb("marmalades-breakfast")]);
    expect(h.snap.active).toMatchObject({ id: "marmalades-breakfast", label: "Ask Mr Quince for fish-ends" });
    expect(h.engine.save().steps["pages-on-the-wind"]).toEqual({ step: 1, mask: 0 });
    expect(h.engine.target()?.id).toBe("fish-stall");
    // Choosing the one already in hand is nothing.
    expect(h.choose("marmalades-breakfast")).toEqual([]);
  });

  it("only lets the errand in hand count steps that need no key", () => {
    const h = upTo(play(begin(), "morning-collection"), "pages-on-the-wind", 1);
    h.choose("marmalades-breakfast");
    // Walking over a page while about the cat's business leaves the page where it is, but E picks it up.
    expect(h.go("page-1")).toEqual([]);
    expect(h.snap.prompt).toEqual({ action: "Pick up the page" });
    expect(h.press()).toEqual([{ type: "started", id: "pages-on-the-wind" }, progress("pages-on-the-wind", "page-1", 1, 5)]);
    // Now the pages are the errand in hand, and walking over one is enough.
    expect(h.go("page-2")).toEqual([progress("pages-on-the-wind", "page-2", 2, 5)]);
  });

  it("offers E for the errand in hand first, else for the nearest other open errand", () => {
    // Kit and Nan Pearl stand almost together, for the test.
    const h = begin({ places: { "kit": [0, 50, 6], "lending-shelf": [4, 50, 6] } });
    upTo(play(h, ...MORNING), "hopscotch", 1);
    h.tick(100, { x: 1, z: 50, speed: 3 });
    expect(h.snap.prompt).toEqual({ action: "Speak to Kit" });
    h.tick(100, { x: 3.5, z: 50, speed: 3 });
    expect(h.snap.prompt).toEqual({ action: "Speak to Nan Pearl" });
    // The errand in hand wins, however near the other is.
    h.choose("postcard-of-the-horizon");
    expect(h.snap.prompt).toEqual({ action: "Speak to Kit" });
    expect(h.press()).toEqual([spoken("postcard-of-the-horizon", 0)]);
  });
});

describe("passing captions", () => {
  it("show one at a time and clear five seconds after they appeared", () => {
    const h = upTo(play(begin(), "morning-collection"), "pages-on-the-wind", 1);
    h.wait(6000);
    expect(h.snap.caption).toBeNull();
    // The first page's count has no remark; the fifth page's does, and the next errand's blurb takes its place.
    h.go("page-5");
    const first = h.snap.caption!;
    expect(first.text).toMatch(/^Pippin is sitting on page five/);
    h.tick(2000);
    h.go("page-1");
    expect(h.snap.caption).toEqual(first);
    h.tick(2899);
    expect(h.snap.caption).toEqual(first);
    h.tick(1);
    expect(h.snap.caption).toBeNull();

    h.go("page-2");
    h.go("page-3");
    h.go("page-4");
    h.go("bandstand");
    h.press();
    h.press();
    const second = h.snap.caption!;
    expect(second).toEqual({ who: null, text: errand("marmalades-breakfast").blurb, seq: first.seq + 1 });
    expect(h.tick(4999)).toEqual([]);
    expect(h.snap.caption).toEqual(second);
    h.tick(1);
    expect(h.snap.caption).toBeNull();
  });

  it("replace the older with the newer", () => {
    const h = play(begin(), "morning-collection");
    expect(h.snap.caption).toEqual({ who: null, text: errand("marmalades-breakfast").blurb, seq: 1 });
    h.tick(2000);
    h.choose("pages-on-the-wind");
    expect(h.snap.caption).toEqual({ who: null, text: errand("pages-on-the-wind").blurb, seq: 2 });
    h.choose("marmalades-breakfast");
    expect(h.snap.caption).toEqual({ who: null, text: errand("marmalades-breakfast").blurb, seq: 3 });
  });

  it("give a blurb chosen on the stamp card its five seconds from when the town next moves", () => {
    const h = play(begin(), "morning-collection");
    h.choose("pages-on-the-wind");
    // The town stood still under the card for a minute, with the clock running on.
    expect(h.tick(60_000)).toEqual([]);
    expect(h.snap.caption).toMatchObject({ text: errand("pages-on-the-wind").blurb });
    h.tick(4999);
    expect(h.snap.caption).not.toBeNull();
    h.tick(1);
    expect(h.snap.caption).toBeNull();
  });

  it("let the stamp's toast go after a while too", () => {
    const h = play(begin(), "morning-collection");
    h.tick(TOAST_MS - 1);
    expect(h.snap.toast).toEqual({ text: "Stamp added: The Morning Collection", seq: 1 });
    h.tick(1);
    expect(h.snap.toast).toBeNull();
    // The stamp itself stays where it landed.
    expect(h.snap.stamped).toEqual({ id: "morning-collection", seq: 1 });
  });

  it("have a pet say a word when she comes by again, once a visit", () => {
    const h = play(begin(), "morning-collection", "marmalades-breakfast");
    h.wait(6000);
    const cat = h.anchors("marmalade");
    // Fifteen units off is not yet away (her place is three across, and twelve beyond that).
    h.tick(100, { x: cat.x + 15, speed: 3 });
    expect(h.tick(100, { x: cat.x, speed: 3 })).toEqual([]);
    h.tick(100, { x: cat.x + 15.1, speed: 3 });
    expect(h.tick(100, { x: cat.x, speed: 3 })).toEqual([passing("Marmalade ignores you, fondly.")]);
    expect(h.wait(8000)).toEqual([]);
    h.tick(100, { x: cat.x + 20, speed: 3 });
    expect(h.tick(100, { x: cat.x, speed: 3 })).toEqual([passing("Marmalade ignores you, fondly.")]);
  });
});

describe("standing still", () => {
  it("counts while she is still inside the place, and starts again if she moves or leaves", () => {
    const h = upTo(play(begin(), "morning-collection"), "marmalades-breakfast", 3);
    const cat = h.anchors("marmalade");
    // She has just put the fish-ends down.
    expect(h.snap.active).toMatchObject({ label: "Stand still. She is deciding.", kind: "linger", count: null });
    expect(h.snap.linger).toEqual({ running: false, seconds: 5, seq: 0 });
    expect(h.snap.prompt).toBeNull();
    h.tick();
    expect(h.snap.linger).toEqual({ running: true, seconds: 5, seq: 0 });
    expect(h.wait(2900)).toEqual([]);

    // Three seconds in, she shifts her feet: 0.4 a second is moving.
    h.tick(100, { speed: 0.4 });
    expect(h.snap.linger).toEqual({ running: false, seconds: 5, seq: 1 });
    // Just under it is still.
    h.tick(100, { speed: 0.39 });
    expect(h.snap.linger).toEqual({ running: true, seconds: 5, seq: 1 });
    expect(h.wait(4800)).toEqual([]);

    // A tenth of a second short, she steps out of the place and back.
    h.tick(100, { x: cat.x + 3.1 });
    expect(h.snap.linger).toEqual({ running: false, seconds: 5, seq: 2 });
    h.tick(100, { x: cat.x });
    expect(h.snap.linger).toEqual({ running: true, seconds: 5, seq: 2 });
    expect(h.wait(4800)).toEqual([]);
    expect(h.engine.hold).toBe(false);

    // The full five seconds, unbroken.
    expect(h.tick()).toEqual([spoken("marmalades-breakfast", 3)]);
    expect(h.engine.hold).toBe(true);
    expect(h.snap.linger).toMatchObject({ running: false });
    expect(types(h.press())).toEqual(["step", "errand-done", "started", "line"]);
    expect(h.snap.linger).toBeNull();
  });

  it("does not count while she walks through", () => {
    const h = upTo(play(begin(), "morning-collection"), "marmalades-breakfast", 3);
    for (let i = 0; i < 100; i += 1) expect(h.tick(100, { speed: 3 })).toEqual([]);
    expect(h.snap.linger).toEqual({ running: false, seconds: 5, seq: 0 });
  });
});

describe("the waltz pages", () => {
  it("are gathered by walking over them, with a word about the corgi", () => {
    const h = upTo(play(begin(), "morning-collection"), "pages-on-the-wind", 1);
    expect(h.snap.active).toMatchObject({ label: "Gather the waltz pages (0/5)", kind: "collect", count: [0, 5] });
    expect(h.snap.prompt).toBeNull();

    expect(h.go("page-2")).toEqual([progress("pages-on-the-wind", "page-2", 1, 5)]);
    expect(h.snap.active).toMatchObject({ label: "Gather the waltz pages (1/5)", count: [1, 5] });
    // The marker moves to the nearest page still on the grass.
    expect(h.engine.target()?.id).toBe("page-1");
    expect(h.tick()).toEqual([]);

    expect(h.go("page-5")).toEqual([
      progress("pages-on-the-wind", "page-5", 2, 5),
      passing("Pippin is sitting on page five. He lifts one paw. Reluctantly."),
    ]);
    expect(h.engine.hold).toBe(false);
    expect(h.snap.caption?.text).toMatch(/^Pippin is sitting on page five/);
    expect(h.engine.save().steps["pages-on-the-wind"]).toEqual({ step: 1, mask: 0b10010 });

    h.go("page-1");
    h.go("page-3");
    expect(h.go("page-4")).toEqual([progress("pages-on-the-wind", "page-4", 5, 5), { type: "step", id: "pages-on-the-wind", step: 1 }]);
    expect(h.snap.active).toMatchObject({ label: "Return the pages to Mr Linnet", kind: "deliver", count: null });
    expect(h.engine.target()?.id).toBe("bandstand");
  });
});

describe("the scene cards", () => {
  it("follow the morning's last stamp: 1.2 s on, covered 0.7 s later, over after 3.1 s, holding her throughout", () => {
    const h = upTo(play(begin(), "morning-collection", "marmalades-breakfast"), "pages-on-the-wind", 2);
    h.go("bandstand");
    h.press();
    expect(h.press()).toEqual([{ type: "step", id: "pages-on-the-wind", step: 2 }, { type: "errand-done", id: "pages-on-the-wind", done: 3 }]);
    // The afternoon has begun, but nothing is taken up until the card has been and gone.
    expect(h.snap).toMatchObject({ chapter: "afternoon", clock: "1:15", done: 3, active: null, card: null });
    expect(states(h)).toEqual(["done", "done", "done", "open", "open", "open", ...locked(4)]);
    expect(h.engine.hold).toBe(false);
    expect(h.engine.target()).toBeNull();

    expect(h.tick(1199)).toEqual([]);
    expect(h.engine.hold).toBe(false);
    expect(h.tick(1)).toEqual([{ type: "card", scene: "afternoon" }]);
    expect(h.engine.hold).toBe(true);
    expect(h.snap.card).toEqual({
      scene: "afternoon", title: "AFTERNOON", caption: "The tarpaulin comes off. Nobody says so; everybody's heard.", seq: 1,
    });
    // E has nothing to do under the card.
    expect(h.press()).toEqual([]);
    expect(h.snap.prompt).toBeNull();

    expect(h.tick(699)).toEqual([]);
    expect(h.tick(1)).toEqual([{ type: "covered", scene: "afternoon" }]);
    expect(h.tick(2399)).toEqual([]);
    expect(h.engine.hold).toBe(true);
    expect(h.snap.card).not.toBeNull();

    // The card lifts, and the nearest of the afternoon's errands is taken up.
    expect(h.tick(1)).toEqual([{ type: "started", id: "overdue-book" }, blurb("overdue-book")]);
    expect(h.engine.hold).toBe(false);
    expect(h.snap.card).toBeNull();
    expect(h.snap.active).toMatchObject({ id: "overdue-book", number: 4, label: "Speak to Nan Pearl in Bloomsbury" });
  });

  it("choose the evening's first errand from where the scene cut has stood her", () => {
    const h = play(begin(), ...MORNING, ...AFTERNOON);
    // She finished on the last chalk square, a short walk from the palace.
    expect(h.snap).toMatchObject({ chapter: "evening", clock: "6:05", done: 6, active: null });
    expect(h.wait(1200)).toEqual([{ type: "card", scene: "evening" }]);
    expect(h.snap.card).toMatchObject({ scene: "evening", title: "EVENING", seq: 2 });
    expect(h.wait(700)).toEqual([{ type: "covered", scene: "evening" }]);
    // Under the card the scene stands her at the yard gate.
    const yard = h.anchors("yard");
    expect(h.tick(100, { x: yard.x, z: yard.z })).toEqual([]);
    expect(h.wait(2300)).toEqual([{ type: "started", id: "tea-at-the-yard" }, blurb("tea-at-the-yard")]);
    expect(h.engine.hold).toBe(false);
  });

  it("do not follow the evening: the finale simply begins", () => {
    const h = play(begin(), ...NINE);
    expect(h.log.slice(-4)).toEqual([
      { type: "step", id: "paper-boats", step: 0 },
      { type: "errand-done", id: "paper-boats", done: 9 },
      { type: "started", id: "sky-road" },
      blurb("sky-road"),
    ]);
    expect(h.snap).toMatchObject({ chapter: "finale", clock: "LAST LIGHT", done: 9, card: null });
    expect(states(h)).toEqual([...Array.from({ length: 9 }, () => "done"), "active"]);
    expect(h.wait(6000)).toEqual([]);
    expect(h.engine.hold).toBe(false);
    expect(only(h.log, "card").map((card) => card.scene)).toEqual(["afternoon", "evening"]);
  });
});

describe("hopscotch", () => {
  it("counts a landing on each chalk square, the nearer one where two overlap", () => {
    const h = upTo(play(begin(), ...MORNING), "hopscotch", 1);
    expect(h.snap.active).toMatchObject({ label: "Hop on every chalk square (0/8)", kind: "hop", count: [0, 8] });
    expect(h.snap.prompt).toBeNull();

    // Walking onto a square is not a hop; nor is a hop beside the chalk.
    expect(h.go("square-1")).toEqual([]);
    expect(h.go("chalk", { landed: true })).toEqual([]);
    expect(h.go("square-1", { landed: true })).toEqual([progress("hopscotch", "square-1", 1, 8)]);
    expect(h.go("square-1", { landed: true })).toEqual([]);
    expect(h.snap.active).toMatchObject({ label: "Hop on every chalk square (1/8)", count: [1, 8] });

    // Where the second and third squares overlap, a landing is on the nearer.
    expect(h.tick(100, { x: -4.3, z: -4, landed: true })).toEqual([progress("hopscotch", "square-3", 2, 8)]);
    expect(h.tick(100, { x: -4.5, z: -4, landed: true })).toEqual([progress("hopscotch", "square-2", 3, 8)]);
    // The nearer one being done already, the landing is on that and nothing is added.
    expect(h.tick(100, { x: -2.3, z: -4, landed: true })).toEqual([]);

    expect(h.go("square-4", { landed: true })).toEqual([progress("hopscotch", "square-4", 4, 8)]);
    expect(h.go("square-5", { landed: true })).toEqual([
      progress("hopscotch", "square-5", 5, 8),
      passing("Five. Six. Nobody is watching. Almost nobody."),
    ]);
    expect(h.engine.hold).toBe(false);
    h.go("square-6", { landed: true });
    h.go("square-7", { landed: true });
    expect(h.go("square-8", { landed: true })).toEqual([progress("hopscotch", "square-8", 8, 8), spoken("hopscotch", 1)]);
    expect(h.engine.hold).toBe(true);
    expect(h.snap.active).toMatchObject({ label: "Hop on every chalk square (8/8)", count: [8, 8] });
    // The scene reads the squares from the save, so they stay ticked while the last words are read.
    expect(h.engine.save().steps.hopscotch).toEqual({ step: 1, mask: 0xff });
    expect(types(h.press())).toEqual(["step", "errand-done", "started", "line"]);
  });

  it("lets standing on a square count on touch screens", () => {
    const h = upTo(play(begin({ easyHop: true }), ...MORNING), "hopscotch", 1);
    expect(h.go("square-1", { grounded: false })).toEqual([]);
    expect(h.go("square-1")).toEqual([progress("hopscotch", "square-1", 1, 8)]);
    expect(h.go("square-2", { landed: true })).toEqual([progress("hopscotch", "square-2", 2, 8)]);
  });
});

describe("the bell rope", () => {
  const atTheRope = (): Harness => upTo(play(begin(), ...MORNING, ...AFTERNOON), "evening-quarters", 1);

  it("starts to swing when she comes to it, ticks on each beat, and is put away while she is elsewhere", () => {
    const h = atTheRope();
    const bell = h.anchors("bell-keeper");
    expect(h.snap.active).toMatchObject({ label: "Ring the quarters on the beat (0/3)", kind: "beat", count: [0, 3] });
    expect(h.snap.prompt).toEqual({ action: "Pull the rope" });
    // Not swinging until a walking step finds her there: there is no beat yet to pull on, or to miss.
    expect(h.snap.beat).toBeNull();
    expect(h.press()).toEqual([]);

    expect(h.tick()).toEqual([{ type: "beat-tick" }]);
    const epoch = h.now;
    expect(h.snap.beat).toEqual({ epochMs: epoch, periodMs: 1760, windowMs: 300, hits: 0, of: 3 });
    expect(h.tick(1759)).toEqual([]);
    expect(h.tick(1)).toEqual([{ type: "beat-tick" }]);
    const steady = h.snap;
    expect(h.wait(1700)).toEqual([]);
    expect(h.snap).toBe(steady);

    // She wanders off as the third beat falls: no rope on the screen, no tick, no prompt.
    expect(h.tick(60, { x: bell.x + 3.1 })).toEqual([]);
    expect(h.snap.beat).toBeNull();
    expect(h.snap.prompt).toBeNull();
    expect(h.press()).toEqual([]);
    expect(h.wait(1760)).toEqual([]);
    // Back again: the same swing, and no tick for the beats she was not there to hear.
    expect(h.tick(100, { x: bell.x })).toEqual([]);
    expect(h.snap.beat).toEqual({ epochMs: epoch, periodMs: 1760, windowMs: 300, hits: 0, of: 3 });
    expect(h.now).toBe(epoch + 5380);
    expect(h.tick(1659)).toEqual([]);
    expect(h.tick(1)).toEqual([{ type: "beat-tick" }]);
  });

  it("counts a pull within 300 ms of a beat nobody has used, and a pull off the beat costs nothing", () => {
    const h = atTheRope();
    h.tick();
    const epoch = h.now;
    const beat = (n: number) => epoch + n * 1760;

    // A hair too early.
    expect(h.pressAt(beat(1) - 301)).toEqual([{ type: "beat-miss" }]);
    expect(h.snap.toast).toMatchObject({ text: "Wait for her." });
    expect(h.snap.beat).toMatchObject({ hits: 0 });
    const missed = h.snap.toast!.seq;

    // On the window's early edge.
    expect(h.pressAt(beat(1) - 300)).toEqual([
      { type: "beat-hit", hits: 1 },
      passing("One. Now wait for her. Never chase a bell; let her come round.", "Mr Tolliver"),
    ]);
    expect(h.engine.hold).toBe(false);
    expect(h.snap.beat).toMatchObject({ hits: 1, of: 3 });
    expect(h.snap.active).toMatchObject({ label: "Ring the quarters on the beat (1/3)", count: [1, 3] });

    // The same beat again, still inside its window: it has been used.
    expect(h.pressAt(beat(1) + 300)).toEqual([{ type: "beat-miss" }]);
    expect(h.snap.toast).toEqual({ text: "Wait for her.", seq: missed + 1 });
    expect(h.snap.beat).toMatchObject({ hits: 1 });

    // Between beats.
    expect(h.pressAt(beat(1) + 880)).toEqual([{ type: "beat-miss" }]);
    // On the window's late edge.
    expect(h.pressAt(beat(2) + 300)).toEqual([{ type: "beat-hit", hits: 2 }]);
    // A hair too late.
    expect(h.pressAt(beat(3) + 301)).toEqual([{ type: "beat-miss" }]);
    expect(h.snap.beat).toMatchObject({ hits: 2 });
    expect(h.engine.save().steps["evening-quarters"]).toEqual({ step: 1, mask: 0b11 });

    // Dead on.
    expect(h.pressAt(beat(4))).toEqual([{ type: "beat-hit", hits: 3 }, spoken("evening-quarters", 1)]);
    expect(h.engine.hold).toBe(true);
    expect(h.snap.beat).toBeNull();
    expect(h.snap.dialogue).toMatchObject({ who: "Mr Tolliver", more: false });
    // No more ticking under the talk.
    expect(h.wait(4000)).toEqual([]);
    expect(types(h.press())).toEqual(["step", "errand-done", "started", "line"]);
    expect(h.snap.beat).toBeNull();
    expect(only(h.log, "beat-miss")).toHaveLength(4);
  });

  it("takes the first swing as a beat", () => {
    const h = atTheRope();
    h.tick();
    expect(h.pressAt(h.now + 300)).toEqual([expect.objectContaining({ type: "beat-hit", hits: 1 }), expect.objectContaining({ type: "line" })]);
  });
});

describe("the paper boats", () => {
  it("are floated one from each bridge, in any order, and can be taken up by E from another errand", () => {
    const h = play(begin(), ...MORNING, ...AFTERNOON);
    settle(h);
    expect(h.snap.active?.id).toBe("evening-quarters");

    h.go("bridge-tower");
    expect(h.snap.prompt).toEqual({ action: "Float a paper boat" });
    expect(h.press()).toEqual([
      { type: "started", id: "paper-boats" },
      progress("paper-boats", "bridge-tower", 1, 3),
      passing("One for the island. It turns once, finds the current, and goes."),
    ]);
    expect(h.snap.active).toMatchObject({ id: "paper-boats", number: 9, label: "Float a boat from each bridge (1/3)", kind: "float", count: [1, 3] });
    // One boat a bridge.
    expect(h.snap.prompt).toBeNull();
    expect(h.press()).toEqual([]);
    expect(h.engine.target()?.id).toBe("bridge-westminster");

    h.go("bridge-battersea");
    expect(h.press()).toEqual([progress("paper-boats", "bridge-battersea", 2, 3), passing("One for the road.")]);
    expect(h.engine.save().steps["paper-boats"]).toEqual({ step: 0, mask: 0b101 });
    h.go("bridge-westminster");
    expect(h.press()).toEqual([progress("paper-boats", "bridge-westminster", 3, 3), spoken("paper-boats", 0)]);
    expect(h.snap.dialogue).toEqual({ who: null, text: "And the third wish she keeps to herself.", more: false });
    expect(h.engine.save().steps["paper-boats"]).toEqual({ step: 0, mask: 0b111 });
    expect(types(h.press())).toEqual(["step", "errand-done", "started", "line"]);
    expect(h.snap.done).toBe(7);
  });
});

describe("the encore", () => {
  it("is a full turn of the waltz stayed for: a second ring on stamp three, once, and kept", () => {
    const h = play(begin(), "morning-collection", "pages-on-the-wind");
    const band = h.anchors("bandstand");
    expect(h.snap.stamps[2]!.encore).toBe(false);
    expect(h.wait(10_500)).toEqual([]);
    // A tenth of a second short she steps out of earshot, and the turn starts again.
    h.tick(100, { x: band.x + 14.1, speed: 3 });
    h.tick(100, { x: band.x + 14, speed: 3 });
    expect(h.wait(10_400)).toEqual([]);
    expect(h.engine.save().encore).toBe(false);
    expect(h.tick()).toEqual([{ type: "encore" }]);

    expect(h.snap.stamps.map((stamp) => stamp.encore)).toEqual([false, false, true, false, false, false, false, false, false, false]);
    expect(h.engine.save().encore).toBe(true);
    expect(only(h.wait(30_000), "encore")).toEqual([]);
    expect(begin({ save: h.engine.save() }).snap.stamps[2]!.encore).toBe(true);
  });

  it("is not to be had before the pages are back", () => {
    const h = play(begin(), "morning-collection");
    h.go("bandstand");
    expect(only(h.wait(20_000), "encore")).toEqual([]);
    expect(h.engine.save().encore).toBe(false);
  });
});

describe("the flight", () => {
  it("begins on the quay: the cap, the goodbye, the sack, and aboard", () => {
    const h = play(begin(), ...NINE);
    expect(h.snap.active).toMatchObject({ id: "sky-road", number: 10, title: "The Sky Road", label: "Take the cap to Old Wren" });

    h.go("wren");
    expect(h.snap.prompt).toEqual({ action: "Hand over the nose cap" });
    expect(h.press()).toEqual([spoken("sky-road", 0)]);
    expect(h.press()).toEqual([{ type: "step", id: "sky-road", step: 0 }]);
    h.go("wharf");
    expect(h.snap.prompt).toEqual({ action: "Say goodbye to Alfie" });
    expect(h.press()).toEqual([spoken("sky-road", 1)]);
    expect(h.snap.dialogue?.text).toMatch(/^Sack's packed\. /);
    expect(h.press()).toEqual([{ type: "step", id: "sky-road", step: 1 }]);
    h.go("mail-sack");
    expect(h.snap.prompt).toEqual({ action: "Shoulder the mail sack" });
    expect(h.press()).toEqual([progress("sky-road", "mail-sack", 1, 1), { type: "step", id: "sky-road", step: 2 }]);
    expect(h.snap.active).toMatchObject({ label: "Board the plane", kind: "board", count: null });
    expect(h.engine.target()?.id).toBe("mooring");

    h.go("mooring");
    expect(h.snap.prompt).toEqual({ action: "Board the plane" });
    expect(h.press()).toEqual([
      { type: "board" },
      { type: "step", id: "sky-road", step: 3 },
      passing("Follow the river till it runs out. After that it's all sky, and you've always known the way.", "Old Wren"),
    ]);
    // Old Wren's send-off is said in passing: she is already moving.
    expect(h.engine.hold).toBe(false);
    expect(h.engine.cameraHold).toBe(false);
    expect(h.engine.course).toBe("auto");
    expect(h.snap).toMatchObject({ flight: "leaving", letters: null, horizon: "hidden", prompt: null, dialogue: null, caption: { who: "Old Wren" } });
    expect(h.snap.active).toMatchObject({ id: "sky-road", label: "Follow the river to the sea", kind: "escape", count: null });
    expect(h.engine.target()).toBeNull();
    expect(h.press()).toEqual([]);

    // The scripted take-off, and then the controls are hers.
    expect(h.fly(100, 150, 68, false)).toEqual([]);
    expect(h.snap.flight).toBe("leaving");
    expect(h.fly(100, 230, 68, true)).toEqual([{ type: "airborne" }]);
    expect(h.snap.flight).toBe("away");
    expect(h.snap.horizon).toBe("hidden");
    expect(h.snap.letters).toEqual(SCRIPT.errands.filter((e) => e.letter !== null).map((e) => ({ from: e.letter!.from, text: e.letter!.text, open: false })));
    expect(h.snap.letters).toHaveLength(9);
    expect(h.engine.target()).toBeNull();
  });

  it("opens a letter over its place, or the next one six seconds after the last", () => {
    const h = airborne();
    const open = () => h.snap.letters!.map((letter) => letter.open);
    // Ninety units from the Palm House is near enough; a little more is not.
    expect(h.fly(100, -220.5, 42)).toEqual([]);
    expect(h.fly(100, -220, 42)).toEqual([{ type: "letter", index: 0 }]);
    // Over the middle of town four places are in reach at once.
    expect(h.fly(100, 50, 20)).toEqual([
      { type: "letter", index: 4 }, { type: "letter", index: 5 }, { type: "letter", index: 7 }, { type: "letter", index: 8 },
    ]);
    expect(open()).toEqual([true, false, false, false, true, true, false, true, true]);
    // Out over the estuary nothing is near: the next unopened letter comes six seconds after the last.
    expect(h.fly(5900, 230, 68)).toEqual([]);
    expect(h.fly(100, 230, 68)).toEqual([{ type: "letter", index: 1 }]);
    expect(h.fly(5900, 230, 68)).toEqual([]);
    expect(h.fly(100, 230, 68)).toEqual([{ type: "letter", index: 2 }]);
    expect(h.fly(6000, 230, 68)).toEqual([{ type: "letter", index: 3 }]);
    expect(h.snap.horizon).toBe("hidden");
    expect(h.snap.active?.label).toBe("Follow the river to the sea");

    // The last letter read: the horizon is offered.
    expect(h.fly(6000, 230, 68)).toEqual([{ type: "letter", index: 6 }]);
    expect(open()).toEqual([true, true, true, true, true, true, true, true, true]);
    expect(h.snap.horizon).toBe("offered");
    expect(h.snap.active).toMatchObject({ id: "sky-road", label: "Head for the horizon when ready", kind: "escape" });
    expect(h.fly(60_000, 230, 68)).toEqual([]);
  });

  it("offers the horizon after forty seconds even with letters unread", () => {
    const h = airborne();
    const opened: number[] = [];
    for (let second = 1; second <= 39; second += 1) opened.push(...only(h.fly(1000, 230, 68), "letter").map((letter) => letter.index));
    expect(opened).toEqual([0, 1, 2, 3, 4, 5]);
    expect(h.snap.horizon).toBe("hidden");
    h.fly(999, 230, 68);
    expect(h.snap.horizon).toBe("hidden");
    h.fly(1, 230, 68);
    expect(h.snap.horizon).toBe("offered");
    expect(h.snap.letters!.filter((letter) => letter.open)).toHaveLength(6);
    expect(h.snap.active?.label).toBe("Head for the horizon when ready");
  });

  it("ends past the escape radius: the last stamp, the camera left watching, and the ending's words 3.5 s on", () => {
    const h = airborne();
    h.fly(40_000, 230, 68);
    expect(h.snap.horizon).toBe("offered");
    expect(h.engine.course).toBe("auto");
    expect(h.horizon()).toEqual([]);
    expect(h.snap.horizon).toBe("going");
    expect(h.engine.course).toBe("out");
    expect(h.engine.cameraHold).toBe(false);

    expect(h.fly(100, ESCAPE_RADIUS - 0.1, 0)).toEqual([]);
    expect(h.fly(100, ESCAPE_RADIUS, 0)).toEqual([
      { type: "escaped" },
      { type: "step", id: "sky-road", step: 4 },
      { type: "errand-done", id: "sky-road", done: 10 },
    ]);
    expect(h.engine.cameraHold).toBe(true);
    expect(h.engine.course).toBe("out");
    expect(h.engine.hold).toBe(false);
    expect(h.snap).toMatchObject({
      flight: "gone", done: 10, active: null, horizon: "hidden", ending: null, card: null,
      stamped: { id: "sky-road", seq: 10 }, toast: { text: "Stamp added: The Sky Road" },
    });
    expect(h.snap.letters!.map((letter) => letter.open)).toEqual(Array.from({ length: 9 }, () => true));
    expect(states(h)).toEqual(Array.from({ length: 10 }, () => "done"));
    expect(h.engine.save()).toMatchObject({ done: [...ERRAND_IDS], active: null, steps: {}, escaped: true });

    expect(h.fly(3499, 700, 0)).toEqual([]);
    expect(h.snap.ending).toBeNull();
    expect(h.fly(1, 700, 0)).toEqual([{ type: "ending" }]);
    expect(h.snap.ending).toEqual({
      lines: [
        "The island grew small, then smaller, then exactly the size of a postage stamp. She kept it.",
        "Ten stamps. Post delivered. Next collection: when the wind allows.",
      ],
      choices: { "fly-on": "FLY ON", "one-more-evening": "ONE MORE EVENING", "back-to-morning": "BACK TO THE MORNING" },
    });
    expect(h.engine.cameraHold).toBe(true);
    expect(only(h.fly(10_000, 900, 0), "ending")).toEqual([]);
  });

  it("ends whichever way she flies out, button or no button", () => {
    const h = airborne();
    expect(h.snap.horizon).toBe("hidden");
    expect(types(h.fly(100, 0, -ESCAPE_RADIUS))).toEqual(["escaped", "step", "errand-done"]);
    expect(h.snap.flight).toBe("gone");
  });

  it("comes back to the boarding step if it is cut short", () => {
    const h = airborne();
    h.fly(6000, 230, 68);
    h.engine.moored();
    expect(h.snap).toMatchObject({ flight: "none", letters: null, horizon: "hidden", done: 9 });
    expect(h.engine.cameraHold).toBe(false);
    h.go("mooring");
    expect(h.snap.active).toMatchObject({ id: "sky-road", label: "Board the plane", kind: "board" });
    expect(h.snap.prompt).toEqual({ action: "Board the plane" });
    expect(types(h.press())).toEqual(["board", "step", "line"]);
    expect(h.fly(100, 230, 68, true)).toEqual([{ type: "airborne" }]);
    // She has not been out yet: the letters are all to read again.
    expect(h.snap.flight).toBe("away");
    expect(h.snap.letters!.some((letter) => letter.open)).toBe(false);
  });
});

describe("the ending's three choices", () => {
  it("do nothing before the ending is up", () => {
    const h = begin();
    const before = h.snap;
    expect(h.answer("fly-on")).toEqual([]);
    expect(h.answer("one-more-evening")).toEqual([]);
    expect(h.answer("back-to-morning")).toEqual([]);
    expect(h.snap).toBe(before);
  });

  it("FLY ON: the sky is hers, and later she can come down and go up again", () => {
    const h = flownOut();
    expect(h.answer("fly-on")).toEqual([]);
    expect(h.snap).toMatchObject({ ending: null, flight: "free", letters: null, horizon: "hidden", done: 10, active: null });
    expect(h.engine.cameraHold).toBe(false);
    expect(h.engine.course).toBe("auto");
    expect(h.fly(1000, 300, 0)).toEqual([]);
    expect(h.fly(1000, 900, 0)).toEqual([]);

    // "Return to the quay".
    h.engine.moored();
    expect(h.snap.flight).toBe("none");
    h.tick(100, { x: 0, z: 0 });
    expect(h.snap.active).toBeNull();
    expect(h.snap.prompt).toBeNull();
    expect(h.engine.target()).toBeNull();
    expect(h.snap.phrases.allDone).toBe("Ten of ten. The island is yours.");

    h.go("mooring");
    expect(h.snap.prompt).toEqual({ action: "Take her up again" });
    expect(h.press()).toEqual([{ type: "board" }]);
    expect(h.snap.flight).toBe("leaving");
    expect(h.fly(100, 150, 68, false)).toEqual([]);
    expect(h.fly(100, 230, 68, true)).toEqual([{ type: "airborne" }]);
    expect(h.snap).toMatchObject({ flight: "free", letters: null, horizon: "hidden", ending: null });
    expect(h.fly(60_000, 50, 20)).toEqual([]);
    expect(h.fly(1000, ESCAPE_RADIUS + 100, 0)).toEqual([]);
    expect(h.engine.cameraHold).toBe(false);
    expect(h.horizon()).toEqual([]);
    expect(h.engine.course).toBe("auto");
    h.engine.moored();
    expect(h.snap.flight).toBe("none");
  });

  it("ONE MORE EVENING: a card, and under it she is moored on the finished island", () => {
    const h = flownOut();
    expect(h.answer("one-more-evening")).toEqual([{ type: "card", scene: "encore" }]);
    expect(h.engine.hold).toBe(true);
    expect(h.snap.ending).toBeNull();
    expect(h.snap.card).toMatchObject({ scene: "encore", title: "ONE MORE EVENING", caption: SCRIPT.cards.encore.caption });
    // The camera goes on watching her go until the card has closed over it.
    expect(h.engine.cameraHold).toBe(true);
    expect(h.fly(699, 800, 0)).toEqual([]);
    expect(h.fly(1, 800, 0)).toEqual([{ type: "covered", scene: "encore" }]);
    // The scene moors her.
    h.engine.moored();
    expect(h.snap).toMatchObject({ flight: "none", letters: null, ending: null });
    expect(h.engine.cameraHold).toBe(false);
    h.go("quay-view");
    expect(h.tick(2299)).toEqual([]);
    expect(h.engine.hold).toBe(true);
    expect(h.tick(1)).toEqual([]);
    expect(h.engine.hold).toBe(false);
    expect(h.snap).toMatchObject({ card: null, done: 10, active: null, chapter: "finale" });
    expect(h.engine.save()).toMatchObject({ done: [...ERRAND_IDS], escaped: true, active: null });
    h.go("mooring");
    expect(h.snap.prompt).toEqual({ action: "Take her up again" });
  });

  it("BACK TO THE MORNING: the day starts again", () => {
    const h = flownOut();
    expect(h.answer("back-to-morning")).toEqual([{ type: "reset" }, { type: "card", scene: "morning" }]);
    expect(h.engine.hold).toBe(true);
    expect(h.snap).toMatchObject({ ending: null, done: 0, chapter: "morning", clock: "7:40", opening: null, stamped: null });
    expect(h.snap.card).toMatchObject({ scene: "morning", title: "MORNING" });
    expect(h.snap.active).toMatchObject({ id: "morning-collection", label: "Empty the pillar box on Kew Road" });
    expect(h.engine.save()).toEqual(NEW_GAME);
    expect(h.fly(699, 800, 0)).toEqual([]);
    expect(h.fly(1, 800, 0)).toEqual([{ type: "covered", scene: "morning" }]);
    h.engine.moored();
    expect(h.snap.flight).toBe("none");
    expect(h.engine.cameraHold).toBe(false);
    h.tick(100, SPAWN);
    h.tick(2300);
    expect(h.engine.hold).toBe(false);
    expect(h.snap).toMatchObject({ card: null, opening: SCRIPT.opening, letters: null });
    expect(states(h)).toEqual(["active", ...locked(9)]);
    // And it can all be done again.
    play(h, "morning-collection");
    expect(h.snap.done).toBe(1);
    h.go("mooring");
    expect(h.snap.prompt).toBeNull();
  });
});

describe("starting the day again", () => {
  it("clears everything behind the morning card, and brings the opening note back when it lifts", () => {
    const h = play(begin(), "morning-collection");
    advance(h, "marmalades-breakfast");
    expect(h.reset()).toEqual([{ type: "reset" }, { type: "card", scene: "morning" }]);
    expect(h.engine.hold).toBe(true);
    expect(h.snap).toMatchObject({ done: 0, chapter: "morning", opening: null, stamped: null, toast: null, caption: null, dialogue: null, flight: "none" });
    expect(h.snap.card).toEqual({ scene: "morning", title: "MORNING", caption: "First post. The pavements are still cold.", seq: 1 });
    expect(h.snap.active).toMatchObject({ id: "morning-collection", label: "Empty the pillar box on Kew Road" });
    expect(states(h)).toEqual(["active", ...locked(9)]);
    expect(h.engine.save()).toEqual(NEW_GAME);

    expect(h.tick(699)).toEqual([]);
    expect(h.tick(1)).toEqual([{ type: "covered", scene: "morning" }]);
    // The scene stands her back at the start.
    h.tick(100, SPAWN);
    h.tick(2299);
    expect(h.engine.hold).toBe(true);
    expect(h.snap.opening).toBeNull();
    h.tick(1);
    expect(h.engine.hold).toBe(false);
    expect(h.snap.card).toBeNull();
    expect(h.snap.opening).toBe(SCRIPT.opening);
    h.tick(100, { x: SPAWN.x + 4, speed: 3 });
    expect(h.snap.opening).toBeNull();
  });

  it("closes a conversation that was open", () => {
    const h = begin();
    h.tick();
    h.go("pillar-box");
    h.press();
    expect(h.snap.dialogue).not.toBeNull();
    h.reset();
    expect(h.snap.dialogue).toBeNull();
    h.wait(3100);
    expect(h.engine.hold).toBe(false);
    expect(h.engine.save()).toEqual(NEW_GAME);
  });
});

describe("the save", () => {
  it("round-trips a game part-way through", () => {
    const h = play(begin(), "morning-collection");
    advance(h, "marmalades-breakfast");
    upTo(h, "pages-on-the-wind", 1);
    h.go("page-1");
    h.go("page-3");
    const save = h.engine.save();
    expect(save).toEqual({
      v: 1, done: ["morning-collection"], active: "pages-on-the-wind",
      steps: { "marmalades-breakfast": { step: 1, mask: 0 }, "pages-on-the-wind": { step: 1, mask: 0b101 } },
      escaped: false, encore: false,
    });

    const again = begin({ save: JSON.parse(JSON.stringify(save)) as ErrandSave });
    expect(again.engine.save()).toEqual(save);
    expect(again.engine.hold).toBe(false);
    expect(again.snap).toMatchObject({ done: 1, chapter: "morning", dialogue: null, opening: null, premise: SCRIPT.opening, caption: null, toast: null, stamped: null, card: null });
    expect(again.snap.active).toMatchObject({ id: "pages-on-the-wind", label: "Gather the waltz pages (2/5)", count: [2, 5] });
    expect(states(again).slice(0, 4)).toEqual(["done", "open", "active", "locked"]);

    // The pages already gathered stay gathered; the rest are still on the grass.
    expect(again.tick()).toEqual([]);
    expect(again.go("page-1")).toEqual([]);
    expect(again.go("page-2")).toEqual([progress("pages-on-the-wind", "page-2", 3, 5)]);
    again.choose("marmalades-breakfast");
    expect(again.snap.active?.label).toBe("Ask Mr Quince for fish-ends");
    // And it plays on to the end from there.
    play(again, ...MORNING.slice(1), ...AFTERNOON, ...EVENING, "sky-road");
    expect(again.snap).toMatchObject({ done: 10, flight: "gone" });
  });

  it("takes a step up again from its start when its closing words were unread", () => {
    // A step with nothing to count.
    const letter = begin();
    letter.tick();
    advance(letter, "morning-collection");
    letter.go("palm-house");
    letter.press();
    expect(letter.snap.dialogue).not.toBeNull();
    const first = begin({ save: letter.engine.save() });
    expect(first.engine.hold).toBe(false);
    expect(first.snap.dialogue).toBeNull();
    expect(first.snap.active).toMatchObject({ id: "morning-collection", label: "Take the letter to the Palm House" });
    expect(first.snap.done).toBe(0);
    expect(first.snap.opening).toBeNull();

    // A counted step: every square hopped, the last words up.
    const hop = upTo(play(begin(), ...MORNING), "hopscotch", 1);
    for (const square of SQUARES) hop.go(square, { landed: true });
    expect(hop.snap.dialogue).not.toBeNull();
    const second = begin({ save: hop.engine.save() });
    expect(second.snap.dialogue).toBeNull();
    expect(second.snap.active).toMatchObject({ id: "hopscotch", label: "Hop on every chalk square (0/8)", count: [0, 8] });
    expect(second.engine.save().steps.hopscotch).toEqual({ step: 1, mask: 0 });
  });

  it("never keeps her in the air", () => {
    const h = airborne();
    expect(h.snap.flight).toBe("away");
    const save = h.engine.save();
    expect(save).toMatchObject({ active: "sky-road", escaped: false });
    expect(save.steps["sky-road"]).toEqual({ step: 3, mask: 0 });
    const again = begin({ save });
    expect(again.snap).toMatchObject({ flight: "none", letters: null, done: 9 });
    expect(again.snap.active).toMatchObject({ id: "sky-road", label: "Board the plane", kind: "board" });
    // A save written at the flying step by other hands lands on the quay as well.
    const forged = begin({ save: { ...save, steps: { "sky-road": { step: 4, mask: 0 } } } });
    expect(forged.snap.active).toMatchObject({ id: "sky-road", label: "Board the plane", kind: "board" });
    expect(forged.snap.flight).toBe("none");
  });

  it("remembers that she has flown out", () => {
    const save = flownOut().engine.save();
    expect(save).toEqual({ v: 1, done: [...ERRAND_IDS], active: null, steps: {}, escaped: true, encore: false });
    const again = begin({ save });
    expect(again.tick()).toEqual([]);
    expect(again.snap).toMatchObject({ done: 10, active: null, flight: "none", ending: null, chapter: "finale", opening: null });
    expect(again.engine.target()).toBeNull();
    again.go("mooring");
    expect(again.snap.prompt).toEqual({ action: "Take her up again" });
  });

  it("takes up the nearest open errand when the saved one is not open", () => {
    const h = begin({ save: { v: 1, done: ["morning-collection"], active: "sky-road", steps: {}, escaped: false } });
    expect(h.snap.active).toBeNull();
    expect(h.engine.target()).toBeNull();
    expect(h.go("palm-house")).toEqual([{ type: "started", id: "marmalades-breakfast" }, blurb("marmalades-breakfast")]);
  });

  it("ignores a save that does not fit the script, and starts the morning", () => {
    const base = { v: 1, done: [], active: null, steps: {}, escaped: false };
    const bad: unknown[] = [
      { ...base, v: 2 },
      // The cat's breakfast stamped without the morning collection.
      { ...base, done: ["marmalades-breakfast"] },
      // An afternoon stamp with the morning unfinished.
      { ...base, done: ["morning-collection", "overdue-book"] },
      // The flight stamped alone.
      { ...base, done: ["sky-road"] },
      { ...base, done: ["morning-collection", "morning-collection"] },
      { ...base, done: ["not-an-errand"] },
      { ...base, done: "morning-collection" },
      { ...base, active: "not-an-errand" },
      { ...base, steps: null },
      { ...base, steps: { "not-an-errand": { step: 0, mask: 0 } } },
      // A step past the script's end, before its start, or between two.
      { ...base, steps: { "morning-collection": { step: 2, mask: 0 } } },
      { ...base, steps: { "morning-collection": { step: -1, mask: 0 } } },
      { ...base, steps: { "morning-collection": { step: 0.5, mask: 0 } } },
      // A sixth page, and bits on a step with nothing to count.
      { ...base, done: ["morning-collection"], steps: { "pages-on-the-wind": { step: 1, mask: 32 } } },
      { ...base, steps: { "morning-collection": { step: 1, mask: 1 } } },
      { ...base, steps: { "morning-collection": { step: 1, mask: -1 } } },
      { ...base, steps: { "morning-collection": null } },
    ];
    for (const save of bad) {
      const h = begin({ save: save as ErrandSave });
      expect(h.engine.save(), JSON.stringify(save)).toEqual(NEW_GAME);
      expect(h.snap.opening, JSON.stringify(save)).toBe(SCRIPT.opening);
      expect(h.engine.hold).toBe(false);
    }
    // No save at all is a new game too, and so is one with nothing yet done: the opening note is out for both.
    expect(begin({ save: null }).engine.save()).toEqual(NEW_GAME);
    const untouched = begin({ save: NEW_GAME });
    expect(untouched.engine.save()).toEqual(NEW_GAME);
    expect(untouched.snap.opening).toBe(SCRIPT.opening);
    expect(untouched.snap.active?.id).toBe("morning-collection");
  });
});

describe("the whole story", () => {
  const ORDERS: readonly (readonly ErrandId[])[] = [
    ERRAND_IDS,
    ["morning-collection", "pages-on-the-wind", "marmalades-breakfast", "hopscotch", "overdue-book", "postcard-of-the-horizon", "paper-boats", "tea-at-the-yard", "evening-quarters", "sky-road"],
    ["morning-collection", "marmalades-breakfast", "pages-on-the-wind", "postcard-of-the-horizon", "hopscotch", "overdue-book", "evening-quarters", "paper-boats", "tea-at-the-yard", "sky-road"],
  ];

  it.each(ORDERS.map((order, index) => [index + 1, order] as const))("plays all ten through, in order %i", (_, order) => {
    const h = play(begin(), ...order);
    expect(only(h.log, "errand-done")).toEqual(order.map((id, index) => ({ type: "errand-done", id, done: index + 1 })));
    // Every step of every errand, once and in turn.
    for (const def of SCRIPT.errands) {
      expect(only(h.log, "step").filter((event) => event.id === def.id).map((event) => event.step), def.id).toEqual(def.steps.map((_, index) => index));
    }
    // Two scene cards, each covered once; one take-off; one way out.
    expect(only(h.log, "card")).toEqual([{ type: "card", scene: "afternoon" }, { type: "card", scene: "evening" }]);
    expect(only(h.log, "covered")).toEqual([{ type: "covered", scene: "afternoon" }, { type: "covered", scene: "evening" }]);
    expect(types(h.log).filter((type) => type === "board" || type === "airborne" || type === "escaped" || type === "reset" || type === "ending"))
      .toEqual(["board", "airborne", "escaped"]);
    expect(only(h.log, "beat-hit").map((hit) => hit.hits)).toEqual([1, 2, 3]);
    expect(only(h.log, "beat-miss")).toEqual([]);
    // Every word of every conversation and every passing remark was shown.
    const said = new Set(only(h.log, "line").map((line) => line.text));
    for (const def of SCRIPT.errands) {
      for (const step of def.steps) {
        for (const line of step.lines ?? []) expect(said.has(line.text), line.text).toBe(true);
        for (const remark of step.during ?? []) expect(said.has(remark.line.text), remark.line.text).toBe(true);
      }
    }
    // Every errand but the first was announced as it was taken up.
    expect(new Set(only(h.log, "started").map((event) => event.id))).toEqual(new Set(ERRAND_IDS.slice(1)));

    expect(h.fly(3500, ESCAPE_RADIUS + 50, 0)).toEqual([{ type: "ending" }]);
    expect(h.snap).toMatchObject({ done: 10, total: 10, chapter: "finale", clock: "LAST LIGHT", flight: "gone", active: null });
    expect(states(h)).toEqual(Array.from({ length: 10 }, () => "done"));
    expect(h.snap.ending).toEqual(SCRIPT.ending);
    expect(h.engine.hold).toBe(false);
  });

  it("is the same story from the same calls", () => {
    const a = play(begin(), ...ERRAND_IDS);
    const b = play(begin(), ...ERRAND_IDS);
    expect(a.log).toEqual(b.log);
    expect(a.snap).toEqual(b.snap);
    expect(a.engine.save()).toEqual(b.engine.save());
  });

  it("stays in a state the screen can draw, whatever she does and in whatever order", () => {
    const happened = new Set<ErrandEvent["type"]>();
    /** The first few things found wrong, with the seed and turn they were found at. */
    const broken: string[] = [];
    let stamps = 0;
    for (let seed = 1; seed <= 12; seed += 1) {
      // A small fixed generator: the same wandering every run.
      let state = seed * 2654435761 >>> 0;
      const random = (): number => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 2 ** 32;
      };
      const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
      const h = begin({ easyHop: seed % 2 === 0 });
      let last = h.snap;
      for (let turn = 0; turn < 3000; turn += 1) {
        const roll = random();
        if (roll < 0.4) {
          // To the marker more often than not, else anywhere; strolling, standing or coming down from a hop.
          const at = random() < 0.7 ? h.engine.target() ?? h.anchors(pick(ANCHOR_IDS)) : h.anchors(pick(ANCHOR_IDS));
          h.tick(pick([16, 100, 100, 900]), { x: at.x + (random() - 0.5) * 2, z: at.z + (random() - 0.5) * 2, speed: pick([0, 0, 3]), landed: random() < 0.4 });
        } else if (roll < 0.52) h.wait(pick([300, 1300, 5200, 8100]));
        else if (roll < 0.8) h.press();
        else if (roll < 0.83) h.dismiss();
        else if (roll < 0.86) h.choose(pick(ERRAND_IDS));
        else if (roll < 0.95) h.fly(pick([16, 500, 3600, 6100]), (random() - 0.5) * 1500, (random() - 0.5) * 1500, random() < 0.8);
        else if (roll < 0.96) h.horizon();
        else if (roll < 0.985) h.answer(pick(["fly-on", "one-more-evening", "back-to-morning"] as const));
        else if (roll < 0.998) h.engine.moored();
        else h.reset();

        const snap = h.snap;
        const must = (ok: boolean, what: string): void => {
          if (!ok && broken.length < 5) broken.push(`seed ${seed}, turn ${turn}: ${what}`);
        };
        // One version on for a new screen, the same object otherwise.
        must(snap.version >= last.version && (snap === last) === (snap.version === last.version), "the version and the object go together");
        last = snap;
        // She is held exactly while there is something to read or a card over the screen, and then E offers nothing.
        must(h.engine.hold === (snap.dialogue !== null || snap.card !== null), "hold is a conversation or a card");
        must(snap.prompt === null || (!h.engine.hold && snap.flight === "none"), "no prompt while held or in the air");
        // The stamps add up, one errand at most is in hand, and nothing is open outside the chapter.
        const inHand = snap.stamps.filter((stamp) => stamp.state === "active");
        must(snap.stamps.filter((stamp) => stamp.state === "done").length === snap.done, "the stamps add up");
        must(inHand.length === (snap.active ? 1 : 0) && inHand[0]?.id === snap.active?.id, "one errand in hand, the one the chip names");
        must(snap.active === null || snap.active.label.length <= 48, `the objective fits: ${snap.active?.label}`);
        must(!snap.active?.count || snap.active.count[0] <= snap.active.count[1], "the count is within its total");
        must(snap.stamps.every((stamp) => (stamp.state !== "open" && stamp.state !== "active") || stamp.chapter === snap.chapter), "open only in the chapter");
        must(snap.clock === SCRIPT.clock[snap.chapter], "the clock tells the chapter's time");
        // The air and the ground keep to themselves.
        must((snap.letters !== null) === (snap.flight === "away" || snap.flight === "gone"), "letters only in the air");
        must(snap.horizon === "hidden" || snap.flight === "away", "the horizon is offered only on the way out");
        must((snap.ending === null && !h.engine.cameraHold) || snap.flight === "gone", "the ending only once she has gone");
        must(h.engine.course === (snap.horizon === "going" || snap.flight === "gone" ? "out" : "auto"), "the course follows the horizon");
        must((snap.flight === "none" && snap.active !== null) || h.engine.target() === null, "no marker in the air or with nothing in hand");
        must(snap.beat === null || snap.active?.kind === "beat", "the rope only for the bell");
        must((snap.linger !== null) === (snap.active?.kind === "linger"), "the wait only for a wait");

        // What it would save can always be taken up again.
        if (turn % 50 === 0) {
          const save = JSON.parse(JSON.stringify(h.engine.save())) as ErrandSave;
          const again = createErrandEngine({ script: SCRIPT, anchors: h.anchors, save }).save();
          must(JSON.stringify(again.done) === JSON.stringify(save.done) && again.escaped === save.escaped, "the save's stamps are taken up");
          must(ERRAND_IDS.every((id) => (again.steps[id]?.step ?? 0) === (save.steps[id]?.step ?? 0)), "the save's steps are taken up");
        }
      }
      for (const event of h.log) happened.add(event.type);
      stamps = Math.max(stamps, ...only(h.log, "errand-done").map((event) => event.done));
    }
    expect(broken).toEqual([]);
    // The wandering got somewhere: every kind of event but the waltz's encore, and all ten stamps in at least one day.
    for (const type of ["started", "step", "progress", "line", "beat-tick", "beat-hit", "beat-miss", "errand-done", "card", "covered", "board", "airborne", "letter", "escaped", "ending", "reset"] as const) {
      expect(happened.has(type), type).toBe(true);
    }
    expect(stamps).toBe(10);
  });

  it("keeps every objective line it shows to 48 characters", () => {
    const h = begin();
    const seen = new Set<string>();
    const look = <T>(result: T): T => {
      const label = h.snap.active?.label;
      if (label !== undefined) seen.add(label);
      return result;
    };
    // Look at the chip after everything she does, all the way through.
    const { tick, press, fly } = h;
    h.tick = (...args) => look(tick(...args));
    h.press = () => look(press());
    h.fly = (...args) => look(fly(...args));
    look(null);
    play(h, ...ERRAND_IDS);

    for (const label of seen) expect(label.length, label).toBeLessThanOrEqual(48);
    // Every step's line was up at some point, the counted ones with their counts.
    for (const step of SCRIPT.errands.flatMap((def) => def.steps)) {
      expect([...seen].some((label) => label === step.label || label.startsWith(`${step.label} (`)), step.label).toBe(true);
    }
    for (const label of [
      "Gather the waltz pages (0/5)", "Gather the waltz pages (4/5)", "Hop on every chalk square (0/8)", "Hop on every chalk square (8/8)",
      "Ring the quarters on the beat (0/3)", "Ring the quarters on the beat (3/3)", "Float a boat from each bridge (0/3)",
      "Float a boat from each bridge (3/3)", "Empty the pillar box on Kew Road", "Follow the river to the sea",
    ]) expect(seen, label).toContain(label);
  });
});
