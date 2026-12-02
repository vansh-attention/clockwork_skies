import type { FlyTick, WalkTick } from "../courier/story";
import type {
  AnchorId, Chapter, EndingChoice, ErrandAnchor, ErrandDef, ErrandEngine, ErrandEngineOptions, ErrandEvent, ErrandId,
  ErrandSave, ErrandSnapshot, ErrandStep, FlightCourse, FlightPhase, Line, Scene, StampState, StepKind,
} from "./types";

/**
 * The errands' logic, with no graphics, no browser and no clock of its own.
 *
 * It is told where she is (`walk`, `fly`) and what was pressed (`interact` and the rest), and answers with the events
 * that followed and a snapshot for the screen. Time comes only from the ticks and the `nowMs` arguments, so the same
 * calls always give the same story: that is what lets the tests play all ten errands in a few milliseconds. Every
 * time handed in must be on the one clock; the engine keeps the latest it has seen and never goes back.
 *
 * How it thinks:
 * - Errands open a chapter at a time, and one open errand is the active one. Steps that need no key (arriving,
 *   standing still, hopping, walking over a page) only count for the active errand, so she never finishes something
 *   she was not looking at. E works at any open errand's place and makes that errand the active one.
 * - A step with lines is not finished until its conversation has been read: the stamp lands after the last word.
 * - Nothing here can be failed. A pull off the beat waits for the next one; a wait that is broken starts again.
 * - When a stamp ends the morning or the afternoon, nothing is in hand until the chapter's card has lifted. The next
 *   errand is chosen then, from wherever the scene has stood her, so its blurb is not spent under the card.
 * - Timers (captions, cards, the ending) only move when a tick comes, walking or flying: with no ticks, nothing happens.
 */

// --- timings (milliseconds unless named otherwise) -------------------------------------------------------------------

/** A passing caption is cleared this long after it appeared. */
export const CAPTION_MS = 5000;
/** A toast is cleared this long after it appeared (the screen fades it sooner by itself). */
export const TOAST_MS = 4000;
/** The stamp is given this long to land before a chapter's card starts to close. */
export const CARD_DELAY_MS = 1200;
/** A scene card covers the whole screen this long after it starts. */
export const CARD_COVER_MS = 700;
/** A scene card is over this long after it starts (0.7 s closing, 1.4 s held, 1 s opening). */
export const CARD_TOTAL_MS = 3100;
/** Slower than this (units a second) is standing still. */
export const LINGER_SPEED = 0.4;
/** Staying this near the bandstand, for this long, after the pages are back is one full turn of the waltz. */
export const ENCORE_RADIUS = 14;
export const ENCORE_SECONDS = 10.6;
/** A farewell letter opens when the plane is this near its place on the ground plan. */
export const LETTER_RADIUS = 90;
/** With no place near, the next letter opens this long after the last. */
export const LETTER_GAP_MS = 6000;
/** "Head for the horizon" is offered this long after take-off even if letters are still shut. */
export const HORIZON_AFTER_MS = 40000;
/** The ending's words come this long after she passes the escape radius. */
export const ENDING_DELAY_MS = 3500;
/** The opening note is put away once she is this far from where she began, or after this long. */
export const OPENING_DISTANCE = 3;
export const OPENING_MS = 9000;
/** A pet's caption shows again only after she has been this far beyond its place. */
export const AFTER_AWAY = 12;

/** The errand and the place the waltz belongs to. */
const WALTZ_ERRAND: ErrandId = "pages-on-the-wind";
const WALTZ_ANCHOR: AnchorId = "bandstand";

/** Sums of small steps drift by a hair; this keeps "five seconds" from needing one tick more on an unlucky sum. */
const EPSILON = 1e-6;

type Progress = { step: number; mask: number };
type BeatStep = Extract<ErrandStep, { kind: "beat" }>;
/** What E would do now: a step of an open errand (at one of its spots), or taking the plane up again. */
type Use = { id: ErrandId; spot: number; distance: number } | "again";

/** The steps E does something at. The rest happen by themselves and have an empty prompt. */
const KEYED: ReadonlySet<StepKind> = new Set<StepKind>(["talk", "deliver", "collect", "float", "beat", "board"]);

const popcount = (mask: number): number => {
  let n = 0;
  for (let m = mask; m !== 0; m &= m - 1) n += 1;
  return n;
};

/** The places a step happens at: one for most kinds, several for the counted ones, none for the flight out. */
function spotsOf(step: ErrandStep): readonly AnchorId[] {
  if (step.kind === "escape") return [];
  return typeof step.at === "string" ? [step.at] : step.at;
}

/** How many things a counted step asks for (spots, or pulls on the rope); 0 for a step done in one go. */
function needOf(step: ErrandStep): number {
  if (step.kind === "beat") return step.hits;
  if (step.kind === "collect" || step.kind === "hop" || step.kind === "float") return step.at.length;
  return 0;
}

/** Whether the objective line carries a "(2/5)". A single thing to fetch reads better without "(0/1)". */
const counted = (step: ErrandStep): boolean => step.kind === "beat" || needOf(step) > 1;

/** Plain-data equality, for telling whether a rebuilt snapshot shows anything new. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) {
    if (!same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])) return false;
  }
  return true;
}

export function createErrandEngine(options: ErrandEngineOptions): ErrandEngine {
  const { script, anchors } = options;
  const { errands, phrases } = script;
  const easyHop = options.easyHop === true;
  const total = errands.length;
  const order = new Map<ErrandId, number>();
  errands.forEach((errand, i) => order.set(errand.id, i));
  /** The errands that leave a farewell letter, in errand order: a letter's index is its place in this list. */
  const lettered = errands.filter((errand) => errand.letter !== null);
  /** Where she boards, for taking the plane up again after the ending. */
  let boardAt: AnchorId | null = null;
  for (const errand of errands) {
    for (const step of errand.steps) if (step.kind === "board") boardAt = step.at;
  }

  // What is kept between visits.
  const progress = new Map<ErrandId, Progress>();
  const done = new Set<ErrandId>();
  let activeId: ErrandId | null = null;
  let escaped = false;
  let encore = false;
  let chapter: Chapter = "morning";

  // The latest time seen, and where she was at the last walking step.
  let clock = 0;
  let px = 0;
  let pz = 0;
  let hasPos = false;

  // The conversation that is up, and the step it finishes when it has been read.
  let talk: { id: ErrandId; lines: readonly Line[]; index: number } | null = null;
  /** `atMs` is null for a caption shown with no time to hand (the stamp card): the next tick dates it. */
  let caption: { who: string | null; text: string; seq: number; atMs: number | null } | null = null;
  const captionQueue: Line[] = [];
  let captionSeq = 0;
  let toast: { text: string; seq: number; atMs: number } | null = null;
  let toastSeq = 0;
  let stamped: { id: ErrandId; seq: number } | null = null;
  let stampedSeq = 0;
  let card: { scene: Scene; seq: number; startMs: number; covered: boolean } | null = null;
  let cardSeq = 0;
  /** A chapter has just ended: its card starts once the stamp has had time to land. */
  let cardDue: { scene: Scene; atMs: number } | null = null;
  let promptAction: string | null = null;

  // The active errand's step, where it needs more than the mask: the wait, and the bell's metronome.
  let lingerSeconds = 0;
  let lingerRunning = false;
  let lingerSeq = 0;
  let beatEpoch: number | null = null;
  let beatCount = 0;
  let beatUsed = -1;
  let beatNear = false;

  // The opening note: out, waiting for the morning card to lift, or put away.
  let openingState: "out" | "waiting" | "gone" = "out";
  let openingFrom: { x: number; z: number; atMs: number } | null = null;

  // The flight.
  let flight: FlightPhase = "none";
  let horizonState: ErrandSnapshot["horizon"] = "hidden";
  let cameraHold = false;
  const letterOpen: boolean[] = lettered.map(() => false);
  let airborneMs = 0;
  let letterMs = 0;
  let endingDue: number | null = null;
  let endingUp = false;

  // Small delights: the waltz stayed for, and the pets' captions.
  let waltz = 0;
  const armed = new Map<ErrandId, boolean>();

  let dirty = true;
  let cached: ErrandSnapshot | null = null;

  // --- reading the state ---------------------------------------------------------------------------------------------

  const defOf = (id: ErrandId): ErrandDef => errands[order.get(id)!]!;

  /** The step an errand is on, or null once it is stamped. */
  function stepOf(id: ErrandId): ErrandStep | null {
    if (done.has(id)) return null;
    return defOf(id).steps[progress.get(id)!.step] ?? null;
  }

  /** The chapter is that of the first errand still to do. */
  function readChapter(): Chapter {
    for (const errand of errands) if (!done.has(errand.id)) return errand.chapter;
    return errands[total - 1]?.chapter ?? "finale";
  }

  /** Open: in the present chapter and not yet stamped. The very first errand is open alone until it is done. */
  const isOpen = (errand: ErrandDef): boolean =>
    !done.has(errand.id) && errand.chapter === chapter && (errand === errands[0] || done.has(errands[0]!.id));

  const distanceTo = (anchor: ErrandAnchor): number => Math.hypot(px - anchor.x, pz - anchor.z);
  const within = (anchor: ErrandAnchor): boolean => distanceTo(anchor) <= anchor.radius;

  /** The nearest of `spots` she is standing inside, leaving out those whose bit is set in `skip`; -1 for none. */
  function spotUnderfoot(spots: readonly AnchorId[], skip: number): number {
    let best = -1;
    let bestDistance = Infinity;
    for (let i = 0; i < spots.length; i++) {
      if ((skip & (1 << i)) !== 0) continue;
      const anchor = anchors(spots[i]!);
      const distance = distanceTo(anchor);
      if (distance <= anchor.radius && distance < bestDistance) {
        best = i;
        bestDistance = distance;
      }
    }
    return best;
  }

  /** How far she is from the nearest place an errand's present step can be done at. */
  function reach(id: ErrandId): number {
    const step = stepOf(id);
    if (!step) return Infinity;
    const spots = spotsOf(step);
    const mask = spots.length > 1 ? progress.get(id)!.mask : 0;
    let best = Infinity;
    for (let i = 0; i < spots.length; i++) {
      if ((mask & (1 << i)) !== 0) continue;
      best = Math.min(best, distanceTo(anchors(spots[i]!)));
    }
    return best;
  }

  /** What E would do at this errand's present step from where she stands, or null. */
  function useOf(id: ErrandId): Exclude<Use, "again"> | null {
    const step = stepOf(id);
    if (!step || step.prompt === "" || !KEYED.has(step.kind)) return null;
    const spots = spotsOf(step);
    const skip = step.kind === "collect" || step.kind === "float" ? progress.get(id)!.mask : 0;
    const spot = spotUnderfoot(spots, skip);
    return spot < 0 ? null : { id, spot, distance: distanceTo(anchors(spots[spot]!)) };
  }

  /** What E does now: the active errand's step first, else the nearest other open errand's, else the plane again. */
  function findUse(): Use | null {
    if (!hasPos || talk !== null || card !== null || flight !== "none") return null;
    if (activeId !== null) {
      const own = useOf(activeId);
      if (own !== null) return own;
    }
    let best: Exclude<Use, "again"> | null = null;
    for (const errand of errands) {
      if (errand.id === activeId || !isOpen(errand)) continue;
      const use = useOf(errand.id);
      if (use !== null && (best === null || use.distance < best.distance)) best = use;
    }
    if (best !== null) return best;
    if (escaped && boardAt !== null && within(anchors(boardAt))) return "again";
    return null;
  }

  function syncPrompt(): void {
    const use = findUse();
    const action = use === null ? null : use === "again" ? phrases.boardAgain : stepOf(use.id)!.prompt;
    if (action !== promptAction) {
      promptAction = action;
      dirty = true;
    }
  }

  // --- words on the screen -------------------------------------------------------------------------------------------

  /** A passing line. The newer replaces the older; `keepQueue` is for a line that was itself waiting its turn. */
  function showCaption(line: Line, events: ErrandEvent[], keepQueue = false): void {
    if (!keepQueue) captionQueue.length = 0;
    captionSeq += 1;
    caption = { who: line.who, text: line.text, seq: captionSeq, atMs: clock };
    events.push({ type: "line", who: line.who, text: line.text, held: false });
    dirty = true;
  }

  function showToast(text: string): void {
    toastSeq += 1;
    toast = { text, seq: toastSeq, atMs: clock };
    dirty = true;
  }

  /** The conversation's present line has just come up. */
  function speak(events: ErrandEvent[]): void {
    const line = talk?.lines[talk.index];
    if (!line) return;
    events.push({ type: "line", who: line.who, text: line.text, held: true });
    dirty = true;
  }

  /** A counted step's passing remark: at a count reached, or at a named spot done. */
  function showDuring(step: ErrandStep, got: number, spot: AnchorId | null, events: ErrandEvent[]): void {
    for (const entry of step.during ?? []) {
      if (typeof entry.at === "number" ? entry.at === got : entry.at === spot) showCaption(entry.line, events);
    }
  }

  function startCard(scene: Scene, events: ErrandEvent[]): void {
    cardSeq += 1;
    card = { scene, seq: cardSeq, startMs: clock, covered: false };
    // Nothing can be pressed under a card, whichever kind of tick it started on.
    promptAction = null;
    events.push({ type: "card", scene });
    dirty = true;
  }

  // --- steps and errands ---------------------------------------------------------------------------------------------

  /** A step's wait and metronome belong to the active errand's present step only. */
  function clearStepState(): void {
    lingerSeconds = 0;
    lingerRunning = false;
    beatEpoch = null;
    beatCount = 0;
    beatUsed = -1;
    beatNear = false;
  }

  function makeActive(id: ErrandId, events: ErrandEvent[], withBlurb: boolean): void {
    activeId = id;
    clearStepState();
    dirty = true;
    events.push({ type: "started", id });
    if (withBlurb) showCaption({ who: null, text: defOf(id).blurb }, events);
  }

  /** The nearest open errand becomes the active one. With no position yet, the first open one in card order. */
  function pickNearest(events: ErrandEvent[]): void {
    let best: ErrandDef | null = null;
    let bestDistance = Infinity;
    for (const errand of errands) {
      if (!isOpen(errand)) continue;
      const distance = hasPos ? reach(errand.id) : Infinity;
      if (best === null || distance < bestDistance) {
        best = errand;
        bestDistance = distance;
      }
    }
    if (best !== null) makeActive(best.id, events, true);
  }

  function finishErrand(id: ErrandId, events: ErrandEvent[]): void {
    const before = chapter;
    done.add(id);
    chapter = readChapter();
    events.push({ type: "errand-done", id, done: done.size });
    stampedSeq += 1;
    stamped = { id, seq: stampedSeq };
    showToast(`${phrases.stamped} ${defOf(id).title}`);
    armed.set(id, false);
    if (id === activeId) activeId = null;
    // The morning and the afternoon end on a scene card. The next errand is chosen when the card lifts, from where
    // the scene has put her, so its blurb is not spent under the card.
    if (chapter !== before && (chapter === "afternoon" || chapter === "evening")) {
      cardDue = { scene: chapter, atMs: clock + CARD_DELAY_MS };
      return;
    }
    if (activeId === null && flight === "none") pickNearest(events);
  }

  /** The step is over for good: move on, and stamp the card if it was the last. */
  function finishStep(id: ErrandId, events: ErrandEvent[]): void {
    const entry = progress.get(id)!;
    events.push({ type: "step", id, step: entry.step });
    entry.step += 1;
    entry.mask = 0;
    if (id === activeId) clearStepState();
    dirty = true;
    if (entry.step >= defOf(id).steps.length) finishErrand(id, events);
  }

  /** The step's doing is done. If it has lines they are read first, and only then does it finish. */
  function completeStep(id: ErrandId, events: ErrandEvent[]): void {
    const step = stepOf(id);
    if (!step) return;
    if (step.lines !== undefined && step.lines.length > 0 && step.kind !== "board") {
      talk = { id, lines: step.lines, index: 0 };
      speak(events);
      return;
    }
    finishStep(id, events);
  }

  function closeTalk(events: ErrandEvent[]): void {
    if (talk === null) return;
    const id = talk.id;
    talk = null;
    dirty = true;
    finishStep(id, events);
  }

  function markSpot(id: ErrandId, spot: number, events: ErrandEvent[]): void {
    const step = stepOf(id);
    if (!step) return;
    const spots = spotsOf(step);
    const entry = progress.get(id)!;
    entry.mask |= 1 << spot;
    const got = popcount(entry.mask);
    events.push({ type: "progress", id, spot: spots[spot]!, got, of: spots.length });
    dirty = true;
    showDuring(step, got, spots[spot]!, events);
    if (got >= spots.length) completeStep(id, events);
  }

  /** A pull on the rope: on a beat nobody has used yet it counts; otherwise she is told to wait, and nothing is lost. */
  function pull(id: ErrandId, step: BeatStep, atMs: number, events: ErrandEvent[]): void {
    if (beatEpoch === null) return;
    const beat = Math.round((atMs - beatEpoch) / step.periodMs);
    if (beat > beatUsed && Math.abs(atMs - (beatEpoch + beat * step.periodMs)) <= step.windowMs) {
      beatUsed = beat;
      const entry = progress.get(id)!;
      entry.mask = (entry.mask << 1) | 1;
      const hits = popcount(entry.mask);
      events.push({ type: "beat-hit", hits });
      dirty = true;
      showDuring(step, hits, null, events);
      if (hits >= step.hits) completeStep(id, events);
      return;
    }
    events.push({ type: "beat-miss" });
    showToast(phrases.offBeat);
  }

  function apply(use: Use, atMs: number, events: ErrandEvent[]): void {
    if (use === "again") {
      events.push({ type: "board" });
      flight = "leaving";
      hasPos = false;
      dirty = true;
      return;
    }
    // E at another open errand's place: that one becomes the active errand; the first keeps its place.
    const switched = use.id !== activeId;
    if (switched) makeActive(use.id, events, false);
    const step = stepOf(use.id);
    if (!step) return;
    switch (step.kind) {
      case "talk":
      case "deliver":
        completeStep(use.id, events);
        return;
      case "collect":
      case "float":
        markSpot(use.id, use.spot, events);
        return;
      case "beat":
        // Coming back to the rope from another errand only sets it swinging: there was no beat to pull on yet.
        if (!switched) pull(use.id, step, atMs, events);
        return;
      case "board":
        events.push({ type: "board" });
        flight = "leaving";
        horizonState = "hidden";
        hasPos = false;
        finishStep(use.id, events);
        // She is already moving: the send-off is said in passing, one line after another.
        if (step.lines !== undefined && step.lines.length > 0) {
          showCaption(step.lines[0]!, events);
          captionQueue.push(...step.lines.slice(1));
        }
        return;
      default:
        return;
    }
  }

  // --- a walking step ------------------------------------------------------------------------------------------------

  /** The active errand's step, where it happens without a key. */
  function stepActive(tick: WalkTick, events: ErrandEvent[]): void {
    if (activeId === null) return;
    const id = activeId;
    const step = stepOf(id);
    if (!step) return;
    const entry = progress.get(id)!;
    switch (step.kind) {
      case "visit":
        if (within(anchors(step.at))) completeStep(id, events);
        return;
      case "linger":
        if (within(anchors(step.at)) && tick.speed < LINGER_SPEED) {
          lingerSeconds += tick.dt;
          if (!lingerRunning) {
            lingerRunning = true;
            dirty = true;
          }
          if (lingerSeconds >= step.seconds - EPSILON) {
            lingerSeconds = 0;
            lingerRunning = false;
            dirty = true;
            completeStep(id, events);
          }
        } else if (lingerRunning) {
          // She moved, or stepped out: the wait starts again from nothing.
          lingerSeconds = 0;
          lingerRunning = false;
          lingerSeq += 1;
          dirty = true;
        }
        return;
      case "collect": {
        if (step.touch !== true) return;
        const spot = spotUnderfoot(step.at, entry.mask);
        if (spot >= 0) markSpot(id, spot, events);
        return;
      }
      case "hop": {
        if (!tick.landed && !(easyHop && tick.grounded)) return;
        // The square she is on is the nearest one, so a landing where two overlap marks one square, not both.
        const spot = spotUnderfoot(step.at, 0);
        if (spot >= 0 && (entry.mask & (1 << spot)) === 0) markSpot(id, spot, events);
        return;
      }
      case "beat": {
        const near = within(anchors(step.at));
        if (near) {
          if (beatEpoch === null) {
            // The rope starts to swing as she comes up to it, and that first swing is a beat.
            beatEpoch = clock;
            beatCount = 0;
            events.push({ type: "beat-tick" });
            dirty = true;
          } else {
            const beat = Math.floor((clock - beatEpoch) / step.periodMs);
            if (beat > beatCount) {
              // One tick however many beats went by (a paused game), and none for those she was not there to hear.
              if (beatNear) events.push({ type: "beat-tick" });
              beatCount = beat;
            }
          }
        }
        if (near !== beatNear) {
          beatNear = near;
          dirty = true;
        }
        return;
      }
      default:
        return;
    }
  }

  /** The opening note stays out until she has plainly set off, or has had time to read it. */
  function noteOpening(): void {
    if (openingState !== "out") return;
    if (openingFrom === null) {
      openingFrom = { x: px, z: pz, atMs: clock };
      return;
    }
    if (Math.hypot(px - openingFrom.x, pz - openingFrom.z) > OPENING_DISTANCE || clock - openingFrom.atMs >= OPENING_MS) {
      openingState = "gone";
      openingFrom = null;
      dirty = true;
    }
  }

  /** A pet she has done a good turn says so when she comes by again, once each time she has been away. */
  function passPets(events: ErrandEvent[]): void {
    for (const errand of errands) {
      if (errand.after === undefined || errand.letter === null || !done.has(errand.id)) continue;
      const anchor = anchors(errand.letter.over);
      const distance = distanceTo(anchor);
      if (armed.get(errand.id) !== true) {
        if (distance > anchor.radius + AFTER_AWAY) armed.set(errand.id, true);
      } else if (distance <= anchor.radius && caption === null) {
        armed.set(errand.id, false);
        showCaption({ who: null, text: errand.after }, events);
      }
    }
  }

  /** Staying by the bandstand for a whole turn of the waltz, once the pages are back, earns the second ink ring. */
  function countWaltz(tick: WalkTick, events: ErrandEvent[]): void {
    if (encore || !done.has(WALTZ_ERRAND)) return;
    if (distanceTo(anchors(WALTZ_ANCHOR)) <= ENCORE_RADIUS) {
      waltz += tick.dt;
      if (waltz >= ENCORE_SECONDS - EPSILON) {
        encore = true;
        events.push({ type: "encore" });
        dirty = true;
      }
    } else {
      waltz = 0;
    }
  }

  // --- time ----------------------------------------------------------------------------------------------------------

  function see(ms: number): void {
    if (Number.isFinite(ms) && ms > clock) clock = ms;
  }

  /** Back on the quay: any flight is over, and one cut short returns to the boarding step. */
  function land(): void {
    flight = "none";
    cameraHold = false;
    endingUp = false;
    endingDue = null;
    horizonState = "hidden";
    hasPos = false;
    promptAction = null;
    for (const errand of errands) {
      if (done.has(errand.id)) continue;
      const entry = progress.get(errand.id)!;
      if (errand.steps[entry.step]?.kind !== "escape") continue;
      for (let i = entry.step - 1; i >= 0; i--) {
        if (errand.steps[i]?.kind === "board") {
          entry.step = i;
          entry.mask = 0;
          break;
        }
      }
    }
    dirty = true;
  }

  /** Everything that only waits for time to pass. Runs on walking and flying steps alike. */
  function runTimers(events: ErrandEvent[]): void {
    if (caption !== null) {
      if (caption.atMs === null) {
        caption.atMs = clock;
      } else if (clock - caption.atMs >= CAPTION_MS) {
        const next = captionQueue.shift();
        if (next !== undefined) {
          showCaption(next, events, true);
        } else {
          caption = null;
          dirty = true;
        }
      }
    }
    if (toast !== null && clock - toast.atMs >= TOAST_MS) {
      toast = null;
      dirty = true;
    }
    if (cardDue !== null && talk === null && card === null && clock >= cardDue.atMs) {
      const scene = cardDue.scene;
      cardDue = null;
      startCard(scene, events);
      return;
    }
    if (card === null) return;
    const age = clock - card.startMs;
    if (!card.covered && age >= CARD_COVER_MS) {
      card.covered = true;
      events.push({ type: "covered", scene: card.scene });
      // These two cards bring her down from the air. The screen is covered, so the camera can let go unseen.
      if (flight !== "none" && (card.scene === "encore" || card.scene === "morning")) land();
    }
    if (age >= CARD_TOTAL_MS) {
      card = null;
      dirty = true;
      if (openingState === "waiting") openingState = "out";
    }
  }

  // --- a new game, and one resumed -----------------------------------------------------------------------------------

  function begin(): void {
    done.clear();
    for (const errand of errands) progress.set(errand.id, { step: 0, mask: 0 });
    escaped = false;
    encore = false;
    chapter = readChapter();
    activeId = errands[0]?.id ?? null;
    talk = null;
    caption = null;
    captionQueue.length = 0;
    toast = null;
    stamped = null;
    card = null;
    cardDue = null;
    promptAction = null;
    clearStepState();
    openingState = "out";
    openingFrom = null;
    waltz = 0;
    armed.clear();
    dirty = true;
  }

  /** Whether a save could have come from this script: known errands, chapters finished in order, steps that exist. */
  function fits(save: ErrandSave): boolean {
    if (typeof save !== "object" || save === null || save.v !== 1 || !Array.isArray(save.done)) return false;
    const got = new Set<ErrandId>();
    for (const id of save.done) {
      if (!order.has(id) || got.has(id)) return false;
      got.add(id);
    }
    if (got.size > 0 && !got.has(errands[0]!.id)) return false;
    let earlierUnfinished = false;
    let last: Chapter | null = null;
    let lastUnfinished = false;
    for (const errand of errands) {
      if (errand.chapter !== last) {
        earlierUnfinished = earlierUnfinished || lastUnfinished;
        last = errand.chapter;
        lastUnfinished = false;
      }
      if (got.has(errand.id)) {
        if (earlierUnfinished) return false;
      } else {
        lastUnfinished = true;
      }
    }
    if (save.active !== null && !order.has(save.active)) return false;
    if (typeof save.steps !== "object" || save.steps === null) return false;
    for (const [id, entry] of Object.entries(save.steps)) {
      if (!order.has(id as ErrandId)) return false;
      if (entry === undefined) continue;
      if (typeof entry !== "object" || entry === null) return false;
      const def = defOf(id as ErrandId);
      if (!Number.isInteger(entry.step) || entry.step < 0 || entry.step >= def.steps.length) return false;
      // No bit beyond the step's spots; a step done in one go keeps no bits at all.
      const full = (1 << needOf(def.steps[entry.step]!)) - 1;
      if (!Number.isInteger(entry.mask) || entry.mask < 0 || entry.mask > full) return false;
    }
    return true;
  }

  function resume(save: ErrandSave): void {
    for (const id of save.done) done.add(id);
    for (const errand of errands) {
      const entry = save.steps[errand.id];
      if (entry === undefined || done.has(errand.id)) continue;
      let step = entry.step;
      let mask = entry.mask;
      // Being in the air is never kept: she is back on the quay, about to board.
      if (errand.steps[step]?.kind === "escape") {
        mask = 0;
        while (step > 0 && errand.steps[step]?.kind !== "board") step -= 1;
      }
      // Every bit set is a step whose closing words were still being read: it is taken up again from its start.
      const need = needOf(errand.steps[step]!);
      if (need > 0 && mask === (1 << need) - 1) mask = 0;
      progress.set(errand.id, { step, mask });
    }
    chapter = readChapter();
    // The last errand can only be finished by flying out.
    escaped = total > 0 && done.size === total;
    encore = save.encore === true && done.has(WALTZ_ERRAND);
    // An active errand that is not open (a hand-made save) is dropped; the first walking step picks the nearest.
    activeId = save.active !== null && isOpen(defOf(save.active)) ? save.active : null;
    let progressed = done.size > 0;
    for (const entry of progress.values()) progressed = progressed || entry.step > 0 || entry.mask > 0;
    if (progressed) openingState = "gone";
  }

  begin();
  if (options.save !== undefined && options.save !== null && fits(options.save)) resume(options.save);

  // --- the snapshot --------------------------------------------------------------------------------------------------

  function stateOf(errand: ErrandDef): StampState {
    if (done.has(errand.id)) return "done";
    if (errand.id === activeId) return "active";
    return isOpen(errand) ? "open" : "locked";
  }

  function build(version: number): ErrandSnapshot {
    let active: ErrandSnapshot["active"] = null;
    let linger: ErrandSnapshot["linger"] = null;
    let beat: ErrandSnapshot["beat"] = null;
    const step = activeId === null ? null : stepOf(activeId);
    if (activeId !== null && step !== null) {
      const mask = progress.get(activeId)!.mask;
      const count = counted(step) ? [popcount(mask), needOf(step)] as const : null;
      let label = count === null ? step.label : `${step.label} (${count[0]}/${count[1]})`;
      if (step.kind === "escape" && horizonState === "offered") label = phrases.horizonReady;
      const def = defOf(activeId);
      active = { id: activeId, number: order.get(activeId)! + 1, title: def.title, label, kind: step.kind, count };
      if (step.kind === "linger") linger = { running: lingerRunning, seconds: step.seconds, seq: lingerSeq };
      if (step.kind === "beat" && beatEpoch !== null && beatNear && talk === null) {
        beat = { epochMs: beatEpoch, periodMs: step.periodMs, windowMs: step.windowMs, hits: popcount(mask), of: step.hits };
      }
    }
    const line = talk?.lines[talk.index];
    const inAir = flight === "away" || flight === "gone";
    return {
      version,
      chapter,
      clock: script.clock[chapter],
      done: done.size,
      total,
      stamps: errands.map((errand, i) => ({
        id: errand.id, number: i + 1, chapter: errand.chapter, title: errand.title, place: errand.place, blurb: errand.blurb,
        keepsake: errand.keepsake, stamp: errand.stamp, state: stateOf(errand), encore: errand.id === WALTZ_ERRAND && encore,
      })),
      active,
      dialogue: talk !== null && line !== undefined ? { who: line.who, text: line.text, more: talk.index + 1 < talk.lines.length } : null,
      caption: caption === null ? null : { who: caption.who, text: caption.text, seq: caption.seq },
      prompt: promptAction === null ? null : { action: promptAction },
      beat,
      linger,
      toast: toast === null ? null : { text: toast.text, seq: toast.seq },
      stamped,
      card: card === null ? null : { scene: card.scene, title: script.cards[card.scene].title, caption: script.cards[card.scene].caption, seq: card.seq },
      opening: openingState === "out" ? script.opening : null,
      premise: script.opening,
      flight,
      letters: inAir ? lettered.map((errand, i) => ({ from: errand.letter!.from, text: errand.letter!.text, open: letterOpen[i] === true })) : null,
      horizon: horizonState,
      ending: endingUp ? script.ending : null,
      phrases,
    };
  }

  // --- the public face -----------------------------------------------------------------------------------------------

  function walk(tick: WalkTick): readonly ErrandEvent[] {
    const events: ErrandEvent[] = [];
    see(tick.nowMs);
    px = tick.x;
    pz = tick.z;
    hasPos = true;
    runTimers(events);
    noteOpening();
    if (flight === "none") {
      // A step with no length (or a broken one) must not poison a wait that is being counted.
      const step = Number.isFinite(tick.dt) && tick.dt > 0 ? tick : { ...tick, dt: 0 };
      if (talk === null && card === null) {
        // Nothing active with errands open: a chapter card has just lifted, or a save was resumed between errands.
        if (activeId === null && cardDue === null) pickNearest(events);
        stepActive(step, events);
        if (talk === null) passPets(events);
      }
      countWaltz(step, events);
    }
    syncPrompt();
    return events;
  }

  /** The air: letters open over their places, the horizon is offered, and past the escape radius the story ends. */
  function flyAway(tick: FlyTick, events: ErrandEvent[]): void {
    const step = activeId === null ? null : stepOf(activeId);
    if (activeId === null || step === null || step.kind !== "escape") return;
    for (let i = 0; i < lettered.length; i++) {
      if (letterOpen[i] === true) continue;
      const over = anchors(lettered[i]!.letter!.over);
      if (Math.hypot(tick.x - over.x, tick.z - over.z) <= LETTER_RADIUS) openLetter(i, events);
    }
    if (clock - letterMs >= LETTER_GAP_MS) {
      const next = letterOpen.indexOf(false);
      if (next >= 0) openLetter(next, events);
    }
    if (horizonState === "hidden" && (letterOpen.every(Boolean) || clock - airborneMs >= HORIZON_AFTER_MS)) {
      horizonState = "offered";
      dirty = true;
    }
    if (Math.hypot(tick.x, tick.z) < step.radius) return;
    events.push({ type: "escaped" });
    flight = "gone";
    cameraHold = true;
    escaped = true;
    horizonState = "hidden";
    // Letters she flew past too fast to read are open on the ending all the same, without nine paper sounds at once.
    letterOpen.fill(true);
    endingDue = clock + ENDING_DELAY_MS;
    dirty = true;
    finishStep(activeId, events);
  }

  function openLetter(index: number, events: ErrandEvent[]): void {
    letterOpen[index] = true;
    letterMs = clock;
    events.push({ type: "letter", index });
    dirty = true;
  }

  function fly(tick: FlyTick): readonly ErrandEvent[] {
    const events: ErrandEvent[] = [];
    see(tick.nowMs);
    runTimers(events);
    // A card over a flight is bringing her down: nothing more happens in the air.
    if (card !== null || flight === "none") return events;
    if (flight === "leaving") {
      if (!tick.free) return events;
      events.push({ type: "airborne" });
      dirty = true;
      if (escaped) {
        flight = "free";
        return events;
      }
      flight = "away";
      airborneMs = clock;
      letterMs = clock;
      letterOpen.fill(false);
      horizonState = "hidden";
    }
    if (flight === "away") {
      flyAway(tick, events);
    } else if (flight === "gone" && endingDue !== null && clock >= endingDue) {
      endingDue = null;
      endingUp = true;
      events.push({ type: "ending" });
      dirty = true;
    }
    return events;
  }

  function interact(atMs: number): readonly ErrandEvent[] {
    const events: ErrandEvent[] = [];
    see(atMs);
    if (card !== null) return events;
    if (talk !== null) {
      talk.index += 1;
      if (talk.index < talk.lines.length) speak(events);
      else closeTalk(events);
      syncPrompt();
      return events;
    }
    const use = findUse();
    if (use === null) return events;
    apply(use, atMs, events);
    syncPrompt();
    return events;
  }

  function dismiss(nowMs: number): readonly ErrandEvent[] {
    const events: ErrandEvent[] = [];
    see(nowMs);
    if (talk === null) return events;
    closeTalk(events);
    syncPrompt();
    return events;
  }

  function choose(id: ErrandId): readonly ErrandEvent[] {
    const events: ErrandEvent[] = [];
    if (card !== null || flight !== "none" || id === activeId || !order.has(id) || !isOpen(defOf(id))) return events;
    makeActive(id, events, true);
    // The stamp card stops the town, and no time comes with the choice: the blurb's five seconds start when a tick
    // next comes, or it would be gone before the card had shut.
    if (caption !== null) caption.atMs = null;
    syncPrompt();
    return events;
  }

  function headOut(): readonly ErrandEvent[] {
    if (flight === "away" && horizonState !== "going" && card === null) {
      horizonState = "going";
      dirty = true;
    }
    return [];
  }

  function reset(nowMs: number): readonly ErrandEvent[] {
    const events: ErrandEvent[] = [];
    see(nowMs);
    begin();
    // A flight in progress is left as it is until the morning card covers the screen; then she is brought down.
    endingUp = false;
    endingDue = null;
    horizonState = "hidden";
    openingState = "waiting";
    events.push({ type: "reset" });
    startCard("morning", events);
    return events;
  }

  function answer(choice: EndingChoice, nowMs: number): readonly ErrandEvent[] {
    see(nowMs);
    if (!endingUp) return [];
    if (choice === "back-to-morning") return reset(nowMs);
    endingUp = false;
    dirty = true;
    if (choice === "fly-on") {
      flight = "free";
      cameraHold = false;
      horizonState = "hidden";
      return [];
    }
    const events: ErrandEvent[] = [];
    startCard("encore", events);
    return events;
  }

  function snapshot(): ErrandSnapshot {
    if (cached !== null && !dirty) return cached;
    dirty = false;
    if (cached === null) {
      cached = build(1);
      return cached;
    }
    // Marked dirty is not the same as changed: only a snapshot that shows something new gets a new version.
    const next = build(cached.version);
    if (same(next, cached)) return cached;
    cached = { ...next, version: cached.version + 1 };
    return cached;
  }

  /**
   * What is kept, and what the scene reads to know which pages, squares and boats are done: the mask is the true one,
   * even while a step's closing words are being read (every bit set). Resuming from that starts the step again.
   */
  function save(): ErrandSave {
    const steps: ErrandSave["steps"] = {};
    for (const errand of errands) {
      if (done.has(errand.id)) continue;
      const entry = progress.get(errand.id)!;
      let step = entry.step;
      let mask = entry.mask;
      // Being in the air is never kept: a flight not finished is taken up again from the boarding step.
      if (errand.steps[step]?.kind === "escape") {
        mask = 0;
        while (step > 0 && errand.steps[step]?.kind !== "board") step -= 1;
      }
      if (step > 0 || mask > 0) steps[errand.id] = { step, mask };
    }
    return { v: 1, done: errands.filter((errand) => done.has(errand.id)).map((errand) => errand.id), active: activeId, steps, escaped, encore };
  }

  function target(): ErrandAnchor | null {
    if (flight !== "none" || activeId === null) return null;
    const step = stepOf(activeId);
    if (!step) return null;
    const spots = spotsOf(step);
    const mask = spots.length > 1 ? progress.get(activeId)!.mask : 0;
    let best: ErrandAnchor | null = null;
    let bestDistance = Infinity;
    let first: ErrandAnchor | null = null;
    for (let i = 0; i < spots.length; i++) {
      const anchor = anchors(spots[i]!);
      first ??= anchor;
      if ((mask & (1 << i)) !== 0) continue;
      // Before she has taken a step there is nowhere to measure from: the first spot in the list will do.
      const distance = hasPos ? distanceTo(anchor) : i;
      if (distance < bestDistance) {
        best = anchor;
        bestDistance = distance;
      }
    }
    return best ?? first;
  }

  return {
    get hold(): boolean { return talk !== null || card !== null; },
    get cameraHold(): boolean { return cameraHold; },
    get course(): FlightCourse { return horizonState === "going" || flight === "gone" ? "out" : "auto"; },
    walk,
    fly,
    interact,
    dismiss,
    choose,
    horizon: headOut,
    ending: answer,
    moored: land,
    reset,
    snapshot,
    save,
    target,
  };
}
