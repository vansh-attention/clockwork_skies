import { describe, expect, it } from "vitest";
import { SCRIPT } from "./script";
import { ANCHOR_IDS, ERRAND_IDS, ESCAPE_RADIUS, type AnchorId, type ErrandStep, type Line } from "./types";

/** Every string anywhere inside a value, ids and all. */
function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const item of value) strings(item, out);
  else if (typeof value === "object" && value !== null) for (const item of Object.values(value)) strings(item, out);
  return out;
}

const spots = (step: ErrandStep): readonly AnchorId[] => (step.kind === "escape" ? [] : typeof step.at === "string" ? [step.at] : step.at);

/** The longest the chip's line can get: a counted step's line with its count at the full. */
function longestLabel(step: ErrandStep): string {
  const of = step.kind === "beat" ? step.hits : spots(step).length;
  return step.kind === "beat" || of > 1 ? `${step.label} (${of}/${of})` : step.label;
}

const errand = (number: number) => SCRIPT.errands[number - 1]!;
const texts = (lines: readonly Line[] | undefined) => (lines ?? []).map((line) => line.text);

describe("the errands", () => {
  it("are the ten, in stamp-card order, three to a chapter and the flight last", () => {
    expect(SCRIPT.errands.map((e) => e.id)).toEqual([...ERRAND_IDS]);
    expect(SCRIPT.errands.map((e) => e.chapter)).toEqual([
      "morning", "morning", "morning", "afternoon", "afternoon", "afternoon", "evening", "evening", "evening", "finale",
    ]);
    expect(SCRIPT.errands.map((e) => e.title)).toEqual([
      "The Morning Collection", "Marmalade's Breakfast", "Pages on the Wind", "The Overdue Book", "A Postcard of the Horizon",
      "Hopscotch in the Square", "Tea at the Yard", "The Evening Quarters", "Three Paper Boats", "The Sky Road",
    ]);
    expect(SCRIPT.errands.map((e) => e.place)).toEqual([
      "Kew Road", "Covent Garden", "Regent's Park", "Bloomsbury", "Fleet Street", "Little London Square", "Battersea",
      "Westminster", "The three bridges", "Tower Wharf",
    ]);
    expect(SCRIPT.errands.map((e) => e.stamp)).toEqual([
      "envelope", "paw", "quaver", "book", "horizon", "square", "teacup", "bell", "boat", "plane",
    ]);
    expect(SCRIPT.errands.map((e) => e.keepsake)).toEqual([
      "A fern cutting in a jam jar", "A ginger paw print on the cowling", "Page nine, pegged to a wing wire", "The manual, on the seat",
      "The postcard, on the dash", "A chalk tally on the float", "The copper nose cap", "A brass hand-bell on a strut",
      "The spare paper boat", "",
    ]);
  });

  it("have the fixed steps: what is done, where, the objective line and what E says", () => {
    const table = SCRIPT.errands.map((e) => e.steps.map((step) => [step.kind, spots(step).join(" "), step.label, step.prompt]));
    expect(table).toEqual([
      [
        ["collect", "pillar-box", "Empty the pillar box on Kew Road", "Empty the pillar box"],
        ["deliver", "palm-house", "Take the letter to the Palm House", "Give Mr Fenn his letter"],
      ],
      [
        ["talk", "marmalade", "Say good morning to Marmalade", "Greet Marmalade"],
        ["talk", "fish-stall", "Ask Mr Quince for fish-ends", "Ask Mr Quince"],
        ["deliver", "marmalade", "Take breakfast to Marmalade", "Put down the fish-ends"],
        ["linger", "marmalade", "Stand still. She is deciding.", ""],
      ],
      [
        ["talk", "bandstand", "Speak to Mr Linnet at the bandstand", "Speak to Mr Linnet"],
        ["collect", "page-1 page-2 page-3 page-4 page-5", "Gather the waltz pages", "Pick up the page"],
        ["deliver", "bandstand", "Return the pages to Mr Linnet", "Hand back the pages"],
      ],
      [
        ["talk", "lending-shelf", "Speak to Nan Pearl in Bloomsbury", "Speak to Nan Pearl"],
        ["collect", "socks", "Borrow the book from under Socks", "Ease the book out"],
        ["deliver", "wharf", "Carry the book to Tower Wharf", "Give Alfie the book"],
        ["visit", "quay-view", "Look at the plane from the quay", ""],
      ],
      [
        ["talk", "kit", "Speak to Kit on Fleet Street", "Speak to Kit"],
        ["visit", "embankment-end", "Walk to the Embankment's end", ""],
        ["linger", "embankment-end", "Stand still and watch the horizon", ""],
      ],
      [
        ["talk", "chalk", "Read the chalk in the Square", "Read the chalk"],
        ["hop", "square-1 square-2 square-3 square-4 square-5 square-6 square-7 square-8", "Hop on every chalk square", ""],
      ],
      [
        ["talk", "yard", "Speak to Gaffer Reed at the yard", "Speak to Gaffer Reed"],
        ["collect", "big-door", "Fetch the cap from the big door", "Take the nose cap"],
        ["talk", "yard", "Sit with Gaffer Reed for tea", "Sit down for tea"],
      ],
      [
        ["talk", "bell-keeper", "Speak to Mr Tolliver at the palace", "Speak to Mr Tolliver"],
        ["beat", "bell-keeper", "Ring the quarters on the beat", "Pull the rope"],
      ],
      [
        ["float", "bridge-battersea bridge-westminster bridge-tower", "Float a boat from each bridge", "Float a paper boat"],
      ],
      [
        ["deliver", "wren", "Take the cap to Old Wren", "Hand over the nose cap"],
        ["talk", "wharf", "Say goodbye on the quay", "Say goodbye to Alfie"],
        ["collect", "mail-sack", "Pick up the mail sack", "Shoulder the mail sack"],
        ["board", "mooring", "Board the plane", "Board the plane"],
        ["escape", "", "Follow the river to the sea", ""],
      ],
    ]);
  });

  it("carry the numbers the engine plays by", () => {
    expect(errand(2).steps[3]).toMatchObject({ kind: "linger", seconds: 5 });
    expect(errand(3).steps[1]).toMatchObject({ kind: "collect", touch: true });
    expect(errand(5).steps[2]).toMatchObject({ kind: "linger", seconds: 8 });
    expect(errand(8).steps[1]).toMatchObject({ kind: "beat", hits: 3, periodMs: 1760, windowMs: 300 });
    expect(errand(10).steps[4]).toMatchObject({ kind: "escape", radius: ESCAPE_RADIUS });
    // Only the pages are picked up by walking over them.
    const touch = SCRIPT.errands.flatMap((e) => e.steps).filter((step) => step.kind === "collect" && step.touch === true);
    expect(touch).toHaveLength(1);
  });

  it("give E something to say at every step that needs it, and nothing at those that happen by themselves", () => {
    for (const step of SCRIPT.errands.flatMap((e) => e.steps)) {
      const keyless = step.kind === "visit" || step.kind === "linger" || step.kind === "hop" || step.kind === "escape";
      expect(step.prompt === "", `${step.kind}: ${step.label}`).toBe(keyless);
    }
  });

  it("say who speaks, and when", () => {
    const speakers = SCRIPT.errands.map((e) => e.steps.map((step) => (step.lines ?? []).map((line) => line.who)));
    expect(speakers).toEqual([
      [[null], ["Mr Fenn", null]],
      [[null], ["Mr Quince"], [], [null]],
      [["Mr Linnet"], [], ["Mr Linnet"]],
      [["Nan Pearl"], [null], ["Alfie"], []],
      [["Kit"], [null], [null]],
      [[null], [null]],
      [["Gaffer Reed"], [], ["Gaffer Reed", "Gaffer Reed"]],
      [["Mr Tolliver"], ["Mr Tolliver"]],
      [[null]],
      [["Old Wren"], ["Alfie"], [], ["Old Wren"], []],
    ]);
    expect(texts(errand(1).steps[1]!.lines)[1]).toMatch(/^Mabel's had a sniff/);
    expect(texts(errand(5).steps[1]!.lines)).toEqual(["Stand still. Let it come to you. Horizons are shy."]);
    expect(texts(errand(9).steps[0]!.lines)).toEqual(["And the third wish she keeps to herself."]);
    // Alfie's goodbye is reworded: she picks the sack up herself in the next step.
    expect(texts(errand(10).steps[1]!.lines)[0]).toMatch(/^Sack's packed\. /);
  });

  it("have their passing remarks at the right moments", () => {
    const during = (number: number, step: number) => (errand(number).steps[step]!.during ?? []).map((entry) => [entry.at, entry.line.who, entry.line.text]);
    expect(during(3, 1)).toEqual([["page-5", null, "Pippin is sitting on page five. He lifts one paw. Reluctantly."]]);
    expect(during(6, 1)).toEqual([[5, null, "Five. Six. Nobody is watching. Almost nobody."]]);
    expect(during(8, 1)).toEqual([[1, "Mr Tolliver", "One. Now wait for her. Never chase a bell; let her come round."]]);
    expect(during(9, 0)).toEqual([
      [1, null, "One for the island. It turns once, finds the current, and goes."],
      [2, null, "One for the road."],
    ]);
  });

  it("name only places that exist", () => {
    const known = new Set<string>(ANCHOR_IDS);
    for (const e of SCRIPT.errands) {
      for (const step of e.steps) {
        if (step.kind !== "escape") expect(spots(step).length, step.label).toBeGreaterThan(0);
        for (const id of spots(step)) expect(known.has(id), `${e.id}: ${id}`).toBe(true);
        for (const entry of step.during ?? []) {
          if (typeof entry.at === "string") expect(spots(step), `${e.id}: ${entry.at}`).toContain(entry.at);
          else expect(entry.at).toBeGreaterThan(0);
        }
      }
      if (e.letter) expect(known.has(e.letter.over), `${e.id}: ${e.letter.over}`).toBe(true);
    }
  });

  it("leave nine farewell letters, one from each errand but the flight itself", () => {
    const letters = SCRIPT.errands.filter((e) => e.letter !== null);
    expect(letters.map((e) => e.id)).toEqual(ERRAND_IDS.slice(0, 9));
    expect(errand(10).letter).toBeNull();
    expect(letters.map((e) => [e.letter!.from, e.letter!.over])).toEqual([
      ["Fenn", "palm-house"], ["Marmalade", "marmalade"], ["The band", "bandstand"], ["Nan P.", "lending-shelf"], ["K.", "kit"],
      ["Class 3", "chalk"], ["Reed", "yard"], ["T.", "bell-keeper"], ["Unsigned, on an unfolded paper boat", "bridge-westminster"],
    ]);
    expect(errand(2).letter!.text).toBe("One ginger paw print, and a faint smell of fish.");
    expect(errand(9).letter!.text).toBe("Safe home, wherever that turns out to be.");
  });

  it("give the four pets a word for when she passes again", () => {
    expect(SCRIPT.errands.map((e) => e.after !== undefined)).toEqual([true, true, true, true, false, false, false, false, false, false]);
    expect(errand(2).after).toBe("Marmalade ignores you, fondly.");
    for (const name of ["Mabel", "Marmalade", "Pippin", "Socks"]) {
      expect(SCRIPT.errands.some((e) => e.after?.startsWith(name))).toBe(true);
    }
  });
});

describe("the rest of the script", () => {
  it("has the opening, the clock, the cards, the ending and the standing phrases", () => {
    expect(SCRIPT.opening).toMatch(/^She came down in the March fog /);
    expect(SCRIPT.opening).toMatch(/Ten stamps on the card\.$/);
    expect(SCRIPT.clock).toEqual({ morning: "7:40", afternoon: "1:15", evening: "6:05", finale: "LAST LIGHT" });
    expect(SCRIPT.cards.morning).toEqual({ title: "MORNING", caption: "First post. The pavements are still cold." });
    expect(SCRIPT.cards.afternoon).toEqual({ title: "AFTERNOON", caption: "The tarpaulin comes off. Nobody says so; everybody's heard." });
    expect(SCRIPT.cards.evening).toEqual({ title: "EVENING", caption: "Bridge Night. The river goes gold, the way it does for goodbyes." });
    expect(SCRIPT.cards.encore.title).toBe("ONE MORE EVENING");
    expect(SCRIPT.cards.encore.caption.length).toBeGreaterThan(20);
    expect(SCRIPT.ending.lines).toEqual([
      "The island grew small, then smaller, then exactly the size of a postage stamp. She kept it.",
      "Ten stamps. Post delivered. Next collection: when the wind allows.",
    ]);
    expect(SCRIPT.ending.choices).toEqual({ "fly-on": "FLY ON", "one-more-evening": "ONE MORE EVENING", "back-to-morning": "BACK TO THE MORNING" });
    expect(SCRIPT.phrases).toEqual({
      stamped: "Stamp added:",
      offBeat: "Wait for her.",
      horizon: "HEAD FOR THE HORIZON",
      horizonReady: "Head for the horizon when ready",
      returnToQuay: "RETURN TO THE QUAY",
      boardAgain: "Take her up again",
      allDone: "Ten of ten. The island is yours.",
    });
  });

  it("has the biscuit-tin line for the paper boats' blurb", () => {
    expect(errand(9).blurb).toBe("A biscuit tin of paper boats, and a card: 'BRIDGE NIGHT. One from each bridge. A wish apiece.'");
  });
});

describe("the copy rules", () => {
  it("never uses the words the browser test forbids on screen, even inside a longer word", () => {
    const all = strings(SCRIPT);
    // The whole object was walked: the ids, the words and the opening are all in there.
    expect(all).toContain("sky-road");
    expect(all).toContain(SCRIPT.opening);
    expect(all).toContain("Wait for her.");
    expect(all.length).toBeGreaterThan(200);
    for (const text of all) expect(text).not.toMatch(/oil|launch|sky flight/i);
  });

  it("keeps every objective line to 48 characters, count and all", () => {
    for (const step of SCRIPT.errands.flatMap((e) => e.steps)) {
      expect(step.label.length, step.label).toBeGreaterThan(0);
      expect(longestLabel(step).length, longestLabel(step)).toBeLessThanOrEqual(48);
      expect(step.prompt.length, step.prompt).toBeLessThanOrEqual(48);
    }
    expect(longestLabel(errand(3).steps[1]!)).toBe("Gather the waltz pages (5/5)");
    expect(longestLabel(errand(1).steps[0]!)).toBe("Empty the pillar box on Kew Road");
    // These stand in for an objective line too.
    expect(SCRIPT.phrases.horizonReady.length).toBeLessThanOrEqual(48);
    expect(SCRIPT.phrases.allDone.length).toBeLessThanOrEqual(48);
    expect(SCRIPT.phrases.boardAgain.length).toBeLessThanOrEqual(48);
  });

  it("keeps every spoken line, blurb, letter and caption to 110 characters", () => {
    const lines: string[] = [];
    for (const e of SCRIPT.errands) {
      expect(e.blurb.length, e.id).toBeGreaterThan(0);
      lines.push(e.blurb);
      if (e.after !== undefined) lines.push(e.after);
      if (e.letter) lines.push(e.letter.text);
      for (const step of e.steps) {
        lines.push(...texts(step.lines));
        lines.push(...(step.during ?? []).map((entry) => entry.line.text));
      }
    }
    for (const scene of Object.values(SCRIPT.cards)) lines.push(scene.caption);
    lines.push(...SCRIPT.ending.lines);
    // 25 spoken lines, 5 passing remarks, 10 blurbs, 4 pets, 9 letters, 4 cards and the ending's 2.
    expect(lines.length).toBeGreaterThanOrEqual(59);
    for (const text of lines) expect(text.length, text).toBeLessThanOrEqual(110);
  });

  it("uses no line twice", () => {
    const spoken = SCRIPT.errands.flatMap((e) => [e.blurb, ...e.steps.flatMap((step) => [...texts(step.lines), ...(step.during ?? []).map((entry) => entry.line.text)])]);
    expect(new Set(spoken).size).toBe(spoken.length);
  });
});
