import type {
  Chapter, ErrandActions, ErrandHudLink, ErrandId, ErrandPhrases, ErrandSnapshot, StampGlyph, StampState,
} from "../types";

/**
 * Hand-made snapshots for the errand screen's tests. The screen is drawn from a snapshot alone, so its tests need no
 * engine and no script: these are written out by hand, in the shape the engine sends.
 */

type Row = readonly [id: ErrandId, chapter: Chapter, title: string, place: string, blurb: string, keepsake: string, stamp: StampGlyph];

export const ERRANDS: readonly Row[] = [
  ["morning-collection", "morning", "The Morning Collection", "Kew Road", "The pillar box on Kew Road holds one letter.", "A fern cutting in a jam jar", "envelope"],
  ["marmalades-breakfast", "morning", "Marmalade's Breakfast", "Covent Garden", "The market cat has views about breakfast.", "A ginger paw print on the cowling", "paw"],
  ["pages-on-the-wind", "morning", "Pages on the Wind", "Regent's Park", "A gust has taken the band's waltz across the lawns.", "Page nine, pegged to a wing wire", "quaver"],
  ["overdue-book", "afternoon", "The Overdue Book", "Bloomsbury", "A library book is wanted at the wharf. There is a cat on it.", "The manual, on the seat", "book"],
  ["postcard-of-the-horizon", "afternoon", "A Postcard of the Horizon", "Fleet Street", "Somebody ought to go and look at the sea.", "The postcard, on the dash", "horizon"],
  ["hopscotch", "afternoon", "Hopscotch in the Square", "Little London Square", "Somebody has written 'YOUR GO'.", "A chalk tally on the float", "square"],
  ["tea-at-the-yard", "evening", "Tea at the Yard", "Battersea", "Tea at six at Battersea yard.", "The copper nose cap", "teacup"],
  ["evening-quarters", "evening", "The Evening Quarters", "Westminster", "The quarters want ringing.", "A brass hand-bell on a strut", "bell"],
  ["paper-boats", "evening", "Three Paper Boats", "The three bridges", "One from each bridge. A wish apiece.", "The spare paper boat", "boat"],
  ["sky-road", "finale", "The Sky Road", "Tower Wharf", "One last delivery: yourself.", "", "plane"],
];

export const PHRASES: ErrandPhrases = {
  stamped: "Stamp added:",
  offBeat: "Wait for her.",
  horizon: "HEAD FOR THE HORIZON",
  horizonReady: "Head for the horizon when ready",
  returnToQuay: "RETURN TO THE QUAY",
  boardAgain: "Take her up again",
  allDone: "Ten of ten. The island is yours.",
};

export const OPENING = "She came down in the March fog with a silent engine and a full mail sack. One last round, then. Ten stamps on the card.";

export const ENDING: NonNullable<ErrandSnapshot["ending"]> = {
  lines: [
    "The island grew small, then smaller, then exactly the size of a postage stamp. She kept it.",
    "Ten stamps. Post delivered. Next collection: when the wind allows.",
  ],
  choices: { "fly-on": "FLY ON", "one-more-evening": "ONE MORE EVENING", "back-to-morning": "BACK TO THE MORNING" },
};

const LETTERS: readonly (readonly [from: string, text: string])[] = [
  ["Fenn", "The cutting wants water on Sundays. So do you, probably."],
  ["Marmalade", "One ginger paw print, and a faint smell of fish."],
  ["The band", "We've put you in bar nine. Listen for it."],
  ["Nan P.", "The book's due back in thirty years. Bring it yourself."],
  ["K.", "Send me the horizon from the other side."],
  ["Class 3", "You stepped on a line at six. We saw."],
  ["Reed", "Tea's at four, any day you like."],
  ["T.", "I'll ring the quarters late on Thursdays, in case."],
  ["Unsigned, on an unfolded paper boat", "Safe home, wherever that turns out to be."],
];

/** The nine farewell letters, the first `open` of them opened. */
export function letters(open: number): NonNullable<ErrandSnapshot["letters"]> {
  return LETTERS.map(([from, text], index) => ({ from, text, open: index < open }));
}

/** The ten stamps: the first `done` inked, the rest not yet open unless `states` says otherwise. */
export function stamps(done: number, states: Partial<Record<ErrandId, StampState>> = {}, encore = false): ErrandSnapshot["stamps"] {
  return ERRANDS.map(([id, chapter, title, place, blurb, keepsake, stamp], index) => ({
    id, number: index + 1, chapter, title, place, blurb, keepsake, stamp,
    state: states[id] ?? (index < done ? "done" : "locked"),
    encore: encore && id === "pages-on-the-wind",
  }));
}

/** The errand in hand, as the snapshot names it. */
export function activeOf(id: ErrandId, label: string, kind: NonNullable<ErrandSnapshot["active"]>["kind"] = "talk", count: readonly [number, number] | null = null): NonNullable<ErrandSnapshot["active"]> {
  const index = ERRANDS.findIndex((row) => row[0] === id);
  return { id, number: index + 1, title: ERRANDS[index]![2], label, kind, count };
}

/** A new day's first moment (errand 1 in hand, nothing said), with whatever `patch` changes. */
export function snapshot(patch: Partial<ErrandSnapshot> = {}): ErrandSnapshot {
  return {
    version: 1,
    chapter: "morning",
    clock: "7:40",
    done: 0,
    total: ERRANDS.length,
    stamps: stamps(0, { "morning-collection": "active" }),
    active: activeOf("morning-collection", "Empty the pillar box on Kew Road", "collect"),
    dialogue: null,
    caption: null,
    prompt: null,
    beat: null,
    linger: null,
    toast: null,
    stamped: null,
    card: null,
    opening: null,
    premise: OPENING,
    flight: "none",
    letters: null,
    horizon: "hidden",
    ending: null,
    phrases: PHRASES,
    ...patch,
  };
}

/** Actions that do nothing. */
export const idleActions: ErrandActions = {
  act() {}, dismiss() {}, choose() {}, jump() {}, horizon() {}, ending() {}, moor() {},
};

/** What `CourierHud` is handed, around a snapshot. */
export function link(shown: ErrandSnapshot): ErrandHudLink {
  return { snapshot: shown, actions: idleActions, now: () => 0, marker: { current: null }, onPause() {} };
}
