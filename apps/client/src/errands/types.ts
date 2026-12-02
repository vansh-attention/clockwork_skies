import type { FlyTick, WalkTick } from "../courier/story";

/**
 * The shapes the ten errands are built from, shared by the engine, the places, the props, the screen and the scene.
 * Nothing here draws or imports three.js.
 *
 * - An errand is a short list of steps; each step happens at one or more anchors (named places on the island).
 * - The engine (engine.ts) is pure logic: it is told where she is and what was pressed, and answers with events and a
 *   snapshot for the screen.
 * - The director (director.ts) owns one engine and wires it to the walking controller, the props, the sound and the
 *   daylight.
 */

// --- ids ----------------------------------------------------------------------------------------------------------

/** The ten errands, in stamp-card order. */
export const ERRAND_IDS = [
  "morning-collection", "marmalades-breakfast", "pages-on-the-wind",
  "overdue-book", "postcard-of-the-horizon", "hopscotch",
  "tea-at-the-yard", "evening-quarters", "paper-boats",
  "sky-road",
] as const;
export type ErrandId = typeof ERRAND_IDS[number];

/** The day's chapters. Errand 1 opens the morning alone; the finale is errand 10. */
export const CHAPTERS = ["morning", "afternoon", "evening", "finale"] as const;
export type Chapter = typeof CHAPTERS[number];

/**
 * Every named place a step can happen at.
 * - pillar-box, palm-house: errand 1 (the box on Kew Road; Mr Fenn at the Palm House).
 * - marmalade, fish-stall: errand 2 (the cat; Mr Quince).
 * - bandstand, page-1…5: errand 3 (Mr Linnet; the five lost pages, the fifth under Pippin).
 * - lending-shelf, socks, wharf, quay-view: errand 4 (Nan Pearl; the book under the cat; Alfie; the look at the plane).
 * - kit, embankment-end: errand 5.
 * - chalk, square-1…8: errand 6 (the chalked note; the eight hopscotch squares, in order along the row).
 * - yard, big-door: errand 7 (Gaffer Reed; the nose cap on the sill).
 * - bell-keeper: errand 8 (Mr Tolliver at the palace door).
 * - bridge-battersea, bridge-westminster, bridge-tower: errand 9 (the three mid-spans, west to east).
 * - wren, mail-sack, mooring: errand 10 (Old Wren on the quay; the sack beside Alfie; where she boards).
 * - evening-start: not a step. Where the evening's scene cut stands her (Battersea Bridge's south foot).
 */
export const ANCHOR_IDS = [
  "pillar-box", "palm-house",
  "marmalade", "fish-stall",
  "bandstand", "page-1", "page-2", "page-3", "page-4", "page-5",
  "lending-shelf", "socks", "wharf", "quay-view",
  "kit", "embankment-end",
  "chalk", "square-1", "square-2", "square-3", "square-4", "square-5", "square-6", "square-7", "square-8",
  "yard", "big-door",
  "bell-keeper",
  "bridge-battersea", "bridge-westminster", "bridge-tower",
  "wren", "mail-sack", "mooring",
  "evening-start",
] as const;
export type AnchorId = typeof ANCHOR_IDS[number];

/** A place, in island-local coordinates. */
export type ErrandAnchor = {
  id: AnchorId;
  x: number; y: number; z: number;
  /** How near she must be (on the ground plan) for the step to count, or for E to be offered. */
  radius: number;
  /** A spot she can stand on within `radius`: where a click on the place walks her to. */
  stand: { x: number; z: number };
};
export type AnchorLookup = (id: AnchorId) => ErrandAnchor;

// --- the script ---------------------------------------------------------------------------------------------------

/** A line of dialogue. `who` null is the narrator. */
export type Line = { who: string | null; text: string };

/** The hand-inked picture on an errand's stamp. */
export type StampGlyph = "envelope" | "paw" | "quaver" | "book" | "horizon" | "square" | "teacup" | "bell" | "boat" | "plane";

type StepCommon = {
  /** The objective line on the chip, 48 characters at most. A counted step's line is given without its "(0/5)". */
  label: string;
  /** What E does here, for the prompt button ("Speak to Mr Linnet"). Unused by steps that need no key. */
  prompt: string;
  /** A conversation shown when the step is done; she stands still while it is read. */
  lines?: readonly Line[];
  /**
   * For counted steps: a passing caption (it does not stop her) when the count reaches `at`, or, where `at` names a
   * spot, when that spot is done.
   */
  during?: readonly { at: number | AnchorId; line: Line }[];
};
/**
 * One step of an errand.
 * - talk, deliver: walk up and press E.
 * - collect: press E at each spot (any order); with `touch`, walking over a spot picks it up.
 * - visit: arrive.
 * - linger: stand still inside the place for `seconds`.
 * - hop: land from a jump on each square (any order).
 * - beat: press E on the beat `hits` times; a press off the beat costs nothing.
 * - float: press E at each spot (any order).
 * - board: press E; the controller takes off. Its `lines` are passing captions (she is already moving).
 * - escape: fly `radius` units from the island's centre.
 */
export type ErrandStep = StepCommon & (
  | { kind: "talk" | "deliver" | "visit" | "board"; at: AnchorId }
  | { kind: "collect"; at: readonly AnchorId[]; touch?: boolean }
  | { kind: "linger"; at: AnchorId; seconds: number }
  | { kind: "hop" | "float"; at: readonly AnchorId[] }
  | { kind: "beat"; at: AnchorId; hits: number; periodMs: number; windowMs: number }
  | { kind: "escape"; radius: number }
);
export type StepKind = ErrandStep["kind"];

export type ErrandDef = {
  id: ErrandId;
  chapter: Chapter;
  title: string;
  /** Where it starts, for the stamp card ("Covent Garden"). */
  place: string;
  /** One line in the story's voice: on the stamp card, and as a passing caption when the errand becomes the active one. */
  blurb: string;
  /** What it leaves aboard the plane, drawn and named on the stamp card. */
  keepsake: string;
  stamp: StampGlyph;
  steps: readonly ErrandStep[];
  /** The farewell letter that opens in the air over `over`; errand 10 has none. */
  letter: { from: string; text: string; over: AnchorId } | null;
  /** A caption that may show when she passes the giver again after the errand ("Marmalade ignores you, fondly."). */
  after?: string;
};

/** A full-paper card that hides a change of scene. */
export type Scene = "afternoon" | "evening" | "encore" | "morning";
export type EndingChoice = "fly-on" | "one-more-evening" | "back-to-morning";

export type ErrandScript = {
  /** Ten errands, in ERRAND_IDS order. */
  errands: readonly ErrandDef[];
  /** The note that unfolds over the first seconds of a new game. */
  opening: string;
  /** The story time shown in the header for each chapter ("7:40"). */
  clock: Record<Chapter, string>;
  /** `morning` is shown when the day is started again; `encore` when she comes back for one more evening. */
  cards: Record<Scene, { title: string; caption: string }>;
  ending: { lines: readonly string[]; choices: Record<EndingChoice, string> };
  /** Small standing phrases: the stamp toast, the bell's miss, the flight strip. */
  phrases: ErrandPhrases;
};
/**
 * - stamped: the toast's lead-in ("Stamp added:"), followed by the errand's title.
 * - offBeat: the toast for a pull off the beat. horizon: the button. horizonReady: the objective line once it is offered.
 * - returnToQuay: the button when flying on. boardAgain: the prompt at the mooring after the ending.
 * - allDone: the chip's line when all ten are stamped.
 */
export type ErrandPhrases = {
  stamped: string; offBeat: string; horizon: string; horizonReady: string; returnToQuay: string; boardAgain: string; allDone: string;
};

// --- the save -----------------------------------------------------------------------------------------------------

/** The browser storage key (see save.ts). */
export const SAVE_KEY = "clockwork-errands-v1";
/**
 * What is kept between visits. `mask` has one bit per spot of a counted step (bit i set: spot i is done). Being in the
 * air is never saved: a reload mid-flight stands her back on the quay at the boarding step.
 */
export type ErrandSave = {
  v: 1;
  done: ErrandId[];
  active: ErrandId | null;
  steps: Partial<Record<ErrandId, { step: number; mask: number }>>;
  escaped: boolean;
  /** She stayed for a full turn of the waltz after errand 3. */
  encore?: boolean;
};

// --- flight -------------------------------------------------------------------------------------------------------

/** Flying this far from the island's centre ends the story. */
export const ESCAPE_RADIUS = 600;
/** The sky's silent turn-back edge: inside the island copies' ring (945) and well inside the sea's rim (1600). */
export const SKY_EDGE = 900;
/**
 * - none: on foot. leaving: the scripted take-off. away: flying free, letters opening. gone: past the escape radius,
 *   the camera watching her go. free: flying on after the ending, or up again on a later evening.
 */
export type FlightPhase = "none" | "leaving" | "away" | "gone" | "free";
/** What the autopilot should do when it has the controls: `auto` circles the island when her hands are off. */
export type FlightCourse = "auto" | "out";

// --- what the screen shows ----------------------------------------------------------------------------------------

export type StampState = "locked" | "open" | "active" | "done";

/**
 * Everything the screen draws, rebuilt only when something changes: `version` goes up and a new object is returned.
 * Passing moments carry a `seq` that goes up each time one happens, so the screen can replay an animation.
 * Times are on the engine's clock (the `now` the screen is given), never wall time.
 * The screen needs nothing but this: every word it shows that comes from the script is carried here.
 */
export type ErrandSnapshot = {
  readonly version: number;
  readonly chapter: Chapter;
  /** The header's story time for this chapter. */
  readonly clock: string;
  readonly done: number;
  readonly total: number;
  readonly stamps: readonly {
    id: ErrandId; number: number; chapter: Chapter; title: string; place: string; blurb: string; keepsake: string;
    stamp: StampGlyph; state: StampState;
    /** Errand 3 only: she stayed for a full turn of the waltz, and the stamp has a second ink ring. */
    encore: boolean;
  }[];
  readonly active: {
    id: ErrandId; number: number; title: string; label: string; kind: StepKind;
    count: readonly [got: number, of: number] | null;
  } | null;
  /** A conversation: she stands still until it is read through (E, a tap, or Escape). */
  readonly dialogue: { who: string | null; text: string; more: boolean } | null;
  /** A passing line that does not stop her; the screen fades it by itself. */
  readonly caption: { who: string | null; text: string; seq: number } | null;
  /** E does something here. */
  readonly prompt: { action: string } | null;
  /** The bell rope: beats fall at `epochMs + n * periodMs`; a press within `windowMs` of one counts. */
  readonly beat: { epochMs: number; periodMs: number; windowMs: number; hits: number; of: number } | null;
  /** Standing still: `running` while the wait is counting; it restarts (new `seq`) if she moves. */
  readonly linger: { running: boolean; seconds: number; seq: number } | null;
  readonly toast: { text: string; seq: number } | null;
  /** The stamp that has just landed. */
  readonly stamped: { id: ErrandId; seq: number } | null;
  /** A scene card to play: it closes over 0.7 s, holds 1.4 s, opens over 1 s. */
  readonly card: { scene: Scene; title: string; caption: string; seq: number } | null;
  /** The opening note's words while it is out (a new game, before she has moved off); otherwise null. */
  readonly opening: string | null;
  /** The opening note's words always, for the stamp card's first lines. */
  readonly premise: string;
  readonly flight: FlightPhase;
  /** The nine farewell letters, in errand order; null on foot. */
  readonly letters: readonly { from: string; text: string; open: boolean }[] | null;
  /** The "Head for the horizon" button. */
  readonly horizon: "hidden" | "offered" | "going";
  /** The ending card's words while it is up; otherwise null. */
  readonly ending: { lines: readonly string[]; choices: Record<EndingChoice, string> } | null;
  readonly phrases: ErrandPhrases;
};

/** What happened, for the director: sound, props, daylight, announcements. */
export type ErrandEvent =
  | { type: "started"; id: ErrandId }
  | { type: "step"; id: ErrandId; step: number }
  | { type: "progress"; id: ErrandId; spot: AnchorId; got: number; of: number }
  | { type: "line"; who: string | null; text: string; held: boolean }
  | { type: "beat-tick" }
  | { type: "beat-hit"; hits: number }
  | { type: "beat-miss" }
  | { type: "errand-done"; id: ErrandId; done: number }
  /** She stayed for the whole waltz: stamp 3 gains its second ring. */
  | { type: "encore" }
  /** A scene card has started to close. */
  | { type: "card"; scene: Scene }
  /** The card now covers the screen: change the light, move her. */
  | { type: "covered"; scene: Scene }
  | { type: "board" }
  /** The scripted take-off is over. */
  | { type: "airborne" }
  | { type: "letter"; index: number }
  | { type: "escaped" }
  | { type: "ending" }
  | { type: "reset" };

// --- the engine ---------------------------------------------------------------------------------------------------

export type ErrandEngineOptions = {
  script: ErrandScript;
  anchors: AnchorLookup;
  /** A save to resume from; null or absent starts a new game. A save that does not fit the script is ignored. */
  save?: ErrandSave | null;
  /** Touch screens: standing on a chalk square counts as a hop. */
  easyHop?: boolean;
};

/**
 * The errands' logic. Every call returns the events it caused (often none). Fresh from `createErrandEngine` with no
 * save, `hold` is false and there is no dialogue: she can walk at once.
 */
export type ErrandEngine = {
  /** A conversation or a scene card is up. */
  readonly hold: boolean;
  /** She is past the escape radius and the ending has not been answered: the camera only watches. */
  readonly cameraHold: boolean;
  /** What the autopilot should be doing. */
  readonly course: FlightCourse;
  walk(tick: WalkTick): readonly ErrandEvent[];
  fly(tick: FlyTick): readonly ErrandEvent[];
  /** E, or a tap on the prompt. Uses where she was at the last `walk`. Advances an open conversation. */
  interact(atMs: number): readonly ErrandEvent[];
  /** Escape on a conversation: closes it (what it was finishing still finishes). */
  dismiss(nowMs: number): readonly ErrandEvent[];
  /** The stamp card: point the arrow at this open errand. */
  choose(id: ErrandId): readonly ErrandEvent[];
  /** "Head for the horizon". */
  horizon(): readonly ErrandEvent[];
  ending(choice: EndingChoice, nowMs: number): readonly ErrandEvent[];
  /** The plane is back at its mooring and she is on the quay. */
  moored(): void;
  /** Start the day again. */
  reset(nowMs: number): readonly ErrandEvent[];
  /** The same object until `version` changes. */
  snapshot(): ErrandSnapshot;
  save(): ErrandSave;
  /** Where the marker points now: the active step's place, or the nearest of its spots still to do. */
  target(): ErrandAnchor | null;
};

// --- the screen's link to the scene -------------------------------------------------------------------------------

export type ErrandActions = {
  /** E: the same as the key. */
  act(): void;
  dismiss(): void;
  choose(id: ErrandId): void;
  jump(): void;
  horizon(): void;
  ending(choice: EndingChoice): void;
  /** "Return to the quay", when flying on after the ending. */
  moor(): void;
};

/** What `CourierHud` is handed to draw the errands. */
export type ErrandHudLink = {
  snapshot: ErrandSnapshot;
  actions: ErrandActions;
  /** The engine's clock, for drawing the bell's swing in time with it. */
  now: () => number;
  /** The off-screen arrow's element. The scene paints it every frame (ui/marker.ts), without a React update. */
  marker: { current: HTMLDivElement | null };
  /** The stamp card opened or shut: the town pauses under it. */
  onPause(paused: boolean): void;
};
