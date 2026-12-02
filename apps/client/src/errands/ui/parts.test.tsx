import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BellRope, SWING_DEGREES, beatSwing } from "./BellRope";
import { THUMP_MS, chipFace } from "./Chip";
import { ENDING_ARM_MS, ENDING_CHOICES, Ending } from "./Ending";
import { FlightStrip, LETTER_MS, justOpened } from "./FlightStrip";
import { Linger, SKETCH_STROKES } from "./Linger";
import { SCENE_MS, SceneCard } from "./SceneCard";
import { StampCard, cardRows } from "./StampCard";
import { STAMP_GLYPHS, STAMP_TILT, Stamp, StampSheet } from "./Stamps";
import { CAPTION_MS, TalkCard } from "./TalkCard";
import { focusTown, isPlainKey, isTyping, keepTownFocus, objectiveLine, objectiveParts, ownsEnter, screenTaken } from "./helpers";
import { ENDING, ERRANDS, OPENING, PHRASES, activeOf, idleActions, letters, snapshot, stamps } from "./snapshots.fixture";

const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0;
const noop = () => {};

describe("how long each moment lasts", () => {
  it("keeps the times the engine counts by", () => {
    // The engine lets a caption go after 5 s and a scene card after 3.1 s; the screen must not outlast either.
    expect(THUMP_MS).toBe(900);
    expect(CAPTION_MS).toBe(5000);
    expect(LETTER_MS).toBe(6000);
    expect(SCENE_MS).toBe(700 + 1400 + 1000);
    expect(ENDING_ARM_MS).toBeGreaterThan(0);
    expect(ENDING_ARM_MS).toBeLessThanOrEqual(1000);
  });
});

describe("the stamps", () => {
  it("has ten glyphs, each with its own fixed tilt of a few degrees", () => {
    expect(STAMP_GLYPHS).toHaveLength(10);
    expect(new Set(STAMP_GLYPHS).size).toBe(10);
    expect(STAMP_GLYPHS).toEqual(ERRANDS.map((row) => row[6]));
    const tilts = STAMP_GLYPHS.map((glyph) => STAMP_TILT[glyph]);
    expect(new Set(tilts).size).toBe(10);
    for (const tilt of tilts) {
      expect(Math.abs(tilt)).toBeGreaterThanOrEqual(2);
      expect(Math.abs(tilt)).toBeLessThanOrEqual(8);
    }
    // Some lean one way and some the other.
    expect(tilts.some((tilt) => tilt < 0)).toBe(true);
    expect(tilts.some((tilt) => tilt > 0)).toBe(true);
  });

  it("draws the sheet once: the worn-ink mask, a postmark of two rings, and ten 48 by 48 glyphs in the ink's own colour", () => {
    const html = renderToStaticMarkup(<StampSheet />);
    expect(html).toMatch(/^<svg class="errand-sheet" width="0" height="0" aria-hidden="true" focusable="false">/);
    expect(count(html, /<mask id="errand-worn"/g)).toBe(1);
    const postmark = /<symbol id="errand-postmark" viewBox="0 0 48 48">(.*?)<\/symbol>/.exec(html)?.[1] ?? "";
    expect(count(postmark, /<circle /g)).toBeGreaterThanOrEqual(2);
    expect(postmark).toContain('stroke="currentColor"');
    // The mask wears the ink with specks, the same ones every time.
    const mask = /<mask id="errand-worn"[^>]*>(.*?)<\/mask>/.exec(html)?.[1] ?? "";
    expect(count(mask, /<circle /g)).toBeGreaterThan(30);
    expect(renderToStaticMarkup(<StampSheet />)).toBe(html);
    for (const glyph of STAMP_GLYPHS) {
      const drawing = new RegExp(`<symbol id="errand-glyph-${glyph}" viewBox="0 0 48 48">(.*?)</symbol>`).exec(html)?.[1] ?? "";
      expect(drawing, glyph).not.toBe("");
      expect(drawing, glyph).toContain("currentColor");
      // No colour of its own: the ink is whatever the stamp is given.
      expect(drawing, glyph).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
      // Drawn lines are about 2.5 wide (finer touches a little lighter) with round ends.
      const widths = [...drawing.matchAll(/stroke-width="([\d.]+)"/g)].map((match) => Number(match[1]));
      for (const width of widths) {
        expect(width, glyph).toBeGreaterThanOrEqual(1.5);
        expect(width, glyph).toBeLessThanOrEqual(2.6);
      }
      if (widths.length > 0) {
        expect(Math.max(...widths), glyph).toBeGreaterThanOrEqual(2.2);
        expect(drawing, glyph).toContain('stroke-linecap="round"');
      }
    }
    // Nine are drawn with the pen; the paw is pressed flat.
    expect(count(html, /<symbol id="errand-glyph-[a-z]+" viewBox="0 0 48 48"><g fill="none" stroke="currentColor" stroke-width="2\.[25]"/g)).toBe(9);
  });

  it("a stamp points at the postmark and its glyph, worn by the mask and turned by its tilt", () => {
    const html = renderToStaticMarkup(<Stamp glyph="envelope" />);
    expect(html).toMatch(/^<svg class="errand-stamp" viewBox="0 0 48 48" aria-hidden="true" focusable="false" style="--tilt:-6deg">/);
    expect(html).toContain('mask="url(#errand-worn)"');
    expect(html).toContain('<use href="#errand-postmark" width="48" height="48"></use>');
    expect(html).toContain('<use href="#errand-glyph-envelope" width="48" height="48"></use>');
    expect(html).not.toContain("errand-stamp-encore");
    expect(renderToStaticMarkup(<Stamp glyph="plane" className="errand-chip-stamp" />)).toContain('class="errand-stamp errand-chip-stamp"');
    expect(renderToStaticMarkup(<Stamp glyph="plane" />)).toContain("--tilt:6deg");
    // No two are worn in the same places: the mask is turned differently under each.
    const wears = STAMP_GLYPHS.map((glyph) => /<g mask="url\(#errand-worn\)" transform="([^"]+)"/.exec(renderToStaticMarkup(<Stamp glyph={glyph} />))?.[1]);
    expect(new Set(wears).size).toBe(10);
  });

  it("an encore is a second ring", () => {
    const html = renderToStaticMarkup(<Stamp glyph="quaver" encore />);
    expect(count(html, /<circle class="errand-stamp-encore"/g)).toBe(1);
  });
});

describe("the objective's words", () => {
  it("shows a count once, whether the label came with it or without", () => {
    expect(objectiveParts({ label: "Gather the waltz pages (2/5)", count: [2, 5] })).toEqual({ words: "Gather the waltz pages", count: "(2/5)" });
    expect(objectiveParts({ label: "Gather the waltz pages", count: [2, 5] })).toEqual({ words: "Gather the waltz pages", count: "(2/5)" });
    // The count is the snapshot's, not the label's, should they ever differ.
    expect(objectiveParts({ label: "Gather the waltz pages ( 1 / 5 )", count: [2, 5] })).toEqual({ words: "Gather the waltz pages", count: "(2/5)" });
    expect(objectiveLine({ label: "Gather the waltz pages (2/5)", count: [2, 5] })).toBe("Gather the waltz pages (2/5)");
    expect(objectiveLine({ label: "Ring the quarters on the beat", count: [0, 3] })).toBe("Ring the quarters on the beat (0/3)");
  });
  it("leaves an uncounted label exactly as it is, brackets and all", () => {
    expect(objectiveParts({ label: "Take the book to the wharf (mind the cat)", count: null })).toEqual({ words: "Take the book to the wharf (mind the cat)", count: null });
    expect(objectiveLine({ label: "Meet her at platform (3/4)", count: null })).toBe("Meet her at platform (3/4)");
  });
});

describe("where the keys go", () => {
  it("a plain press of a letter, either case; not held, not a shortcut, not while typing", () => {
    expect(isPlainKey({ key: "c" }, "c")).toBe(true);
    expect(isPlainKey({ key: "C" }, "c")).toBe(true);
    expect(isPlainKey({ key: "c", target: { tagName: "CANVAS" } }, "C")).toBe(true);
    expect(isPlainKey({ key: "c", target: { tagName: "BUTTON" } }, "c")).toBe(true);
    expect(isPlainKey({ key: "x" }, "c")).toBe(false);
    expect(isPlainKey({ key: "c", repeat: true }, "c")).toBe(false);
    expect(isPlainKey({ key: "c", ctrlKey: true }, "c")).toBe(false);
    expect(isPlainKey({ key: "c", metaKey: true }, "c")).toBe(false);
    expect(isPlainKey({ key: "c", altKey: true }, "c")).toBe(false);
    expect(isPlainKey({ key: "c", target: { tagName: "INPUT" } }, "c")).toBe(false);
    expect(isPlainKey({ key: "c", target: { tagName: "div", isContentEditable: true } }, "c")).toBe(false);
  });
  it("knows a field from a button from the town", () => {
    for (const tagName of ["INPUT", "SELECT", "TEXTAREA", "textarea"]) expect(isTyping({ tagName })).toBe(true);
    for (const target of [{ tagName: "BUTTON" }, { tagName: "CANVAS" }, {}, null, undefined, "INPUT"]) expect(isTyping(target)).toBe(false);
    for (const tagName of ["BUTTON", "A", "SUMMARY", "INPUT"]) expect(ownsEnter({ tagName })).toBe(true);
    for (const target of [{ tagName: "CANVAS" }, { tagName: "MAIN" }, null]) expect(ownsEnter(target)).toBe(false);
  });
  it("a mouse press on a button does not take the keys from the town", () => {
    let prevented = 0;
    keepTownFocus({ preventDefault() { prevented += 1; } });
    expect(prevented).toBe(1);
  });
  it("is harmless where there is no page at all", () => {
    expect(() => focusTown()).not.toThrow();
    expect(screenTaken()).toBe(false);
  });
});

describe("the chip's face", () => {
  const second = snapshot({
    done: 1, stamps: stamps(1, { "marmalades-breakfast": "active", "pages-on-the-wind": "open" }),
    active: activeOf("marmalades-breakfast", "Say good morning to Marmalade"), stamped: { id: "morning-collection", seq: 1 },
  });

  it("reads the errand in hand", () => {
    expect(chipFace(second, false)).toEqual({
      eyebrow: "ERRAND 2 OF 10", title: "Marmalade's Breakfast", line: "Say good morning to Marmalade", count: null, stamp: null, key: "marmalades-breakfast",
    });
  });
  it("while a stamp lands, stays on the errand just done: its title, what it left aboard, and its stamp", () => {
    expect(chipFace(second, true)).toEqual({
      eyebrow: "ERRAND 1 OF 10", title: "The Morning Collection", line: "A fern cutting in a jam jar", count: null,
      stamp: { glyph: "envelope", encore: false }, key: "morning-collection",
    });
  });
  it("turns to another errand with another key, so the body unfolds afresh", () => {
    expect(chipFace(second, true).key).not.toBe(chipFace(second, false).key);
  });
  it("carries the waltz's second ring onto the chip", () => {
    const waltz = snapshot({ done: 3, stamps: stamps(3, {}, true), active: null, stamped: { id: "pages-on-the-wind", seq: 3 } });
    expect(chipFace(waltz, true).stamp).toEqual({ glyph: "quaver", encore: true });
  });
  it("the last stamp leaves nothing aboard: only its title", () => {
    const last = snapshot({ done: 10, stamps: stamps(10), active: null, stamped: { id: "sky-road", seq: 10 } });
    expect(chipFace(last, true)).toMatchObject({ eyebrow: "ERRAND 10 OF 10", title: "The Sky Road", line: null, stamp: { glyph: "plane", encore: false } });
  });
  it("splits a counted objective into its words and its count", () => {
    const pages = snapshot({ active: activeOf("pages-on-the-wind", "Gather the waltz pages (4/5)", "collect", [4, 5]) });
    expect(chipFace(pages, false)).toMatchObject({ eyebrow: "ERRAND 3 OF 10", line: "Gather the waltz pages", count: "(4/5)" });
  });
  it("with no errand in hand reads the tally, and with all ten the day's last line", () => {
    expect(chipFace(snapshot({ done: 3, stamps: stamps(3), active: null }), false)).toEqual({
      eyebrow: "3 OF 10 STAMPED", title: null, line: null, count: null, stamp: null, key: "rest",
    });
    expect(chipFace(snapshot({ done: 10, stamps: stamps(10), active: null }), false)).toMatchObject({ eyebrow: "10 OF 10 STAMPED", title: PHRASES.allDone, line: null });
  });
  it("a stamp it cannot find does not stop it reading the errand in hand", () => {
    const odd = { ...second, stamps: second.stamps.filter((stamp) => stamp.id !== "morning-collection") };
    expect(chipFace(odd, true).title).toBe("Marmalade's Breakfast");
  });
});

describe("the stamp card", () => {
  const morning = snapshot({
    done: 1, stamps: stamps(1, { "marmalades-breakfast": "open", "pages-on-the-wind": "active" }),
    active: activeOf("pages-on-the-wind", "Gather the waltz pages (0/5)", "collect", [0, 5]),
  });
  const card = (shown = morning) => renderToStaticMarkup(<StampCard snapshot={shown} onChoose={noop} onClose={noop} onPause={noop} />);

  it("lays the ten out in rows of three, three and four", () => {
    const rows = cardRows(stamps(0));
    expect(rows.map((row) => row.label)).toEqual(["MORNING", "AFTERNOON", "GOLDEN HOUR"]);
    expect(rows.map((row) => row.cells.length)).toEqual([3, 3, 4]);
    expect(rows.flatMap((row) => row.cells.map((cell) => cell.number))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(rows[2]!.cells.map((cell) => cell.chapter)).toEqual(["evening", "evening", "evening", "finale"]);
  });

  it("is a modal dialog with a name, the story's opening words, and three named rows", () => {
    const html = card();
    expect(html).toContain('<section class="errand-card" tabindex="-1" role="dialog" aria-modal="true" aria-label="Stamp card">');
    expect(count(html, /role="dialog"/g)).toBe(1);
    expect(html).toContain('<div class="errand-card-scrim"></div>');
    expect(html).toContain("<span>THE STAMP CARD</span><b>1 OF 10 STAMPED</b>");
    expect(html).toMatch(/<button aria-label="Close stamp card"><svg class="errand-icon"[^>]*aria-hidden="true"/);
    expect(html).toContain(`<p class="errand-premise">${OPENING}</p>`);
    expect(html.indexOf("errand-premise")).toBeLessThan(html.indexOf("<h3>"));
    expect([...html.matchAll(/<h3>([^<]+)<\/h3>/g)].map((match) => match[1])).toEqual(["MORNING", "AFTERNOON", "GOLDEN HOUR"]);
    expect([...html.matchAll(/<ol style="--n:(\d)">/g)].map((match) => match[1])).toEqual(["3", "3", "4"]);
    expect(count(html, /<li class="errand-cell /g)).toBe(10);
    // It announces nothing itself, and has nothing a browser test forbids.
    expect(html).not.toContain("aria-live");
    expect(html).not.toContain('role="status"');
    expect(html).not.toMatch(/oil|launch|sky flight/i);
  });

  it("a stamped errand is inked, with what it left aboard named beneath", () => {
    const html = card();
    expect(count(html, /<li class="errand-cell is-done">/g)).toBe(1);
    expect(html).toMatch(/<li class="errand-cell is-done"><div class="errand-cell-face"><span class="errand-cell-ring" aria-hidden="true"><svg class="errand-stamp".*?<use href="#errand-glyph-envelope"[^>]*><\/use><\/g><\/g><\/svg><\/span><span class="errand-cell-title">The Morning Collection<\/span> <span class="errand-sr">Stamped\.<\/span> <span class="errand-cell-keepsake">A fern cutting in a jam jar<\/span><\/div><\/li>/);
  });

  it("an open errand is a button with its title, where it starts and a line about it; the one in hand is marked", () => {
    const html = card();
    expect(html).toContain('<li class="errand-cell is-open"><button class="errand-cell-face"><span class="errand-cell-ring" aria-hidden="true">2</span>'
      + '<span class="errand-cell-title">Marmalade&#x27;s Breakfast</span> <span class="errand-cell-place">Covent Garden</span> '
      + '<span class="errand-cell-blurb">The market cat has views about breakfast.</span></button></li>');
    expect(html).toContain('<li class="errand-cell is-open is-current"><button class="errand-cell-face" aria-current="true"><span class="errand-cell-ring" aria-hidden="true">3</span>'
      + '<span class="errand-cell-now">CURRENT ERRAND</span> <span class="errand-cell-title">Pages on the Wind</span> <span class="errand-cell-place">Regent&#x27;s Park</span> ');
    expect(count(html, /aria-current="true"/g)).toBe(1);
    // Two errands to choose from, and the way out: three buttons in all.
    expect(count(html, /<button/g)).toBe(3);
    expect(html).toContain('<p class="errand-card-foot">Choose an open errand and the arrow will point the way to it.</p>');
  });

  it("an errand not yet open is a faint ring that tells nothing of what is to come", () => {
    const html = card();
    expect(count(html, /<li class="errand-cell is-locked">/g)).toBe(7);
    expect(html).toContain('<li class="errand-cell is-locked"><div class="errand-cell-face"><span class="errand-cell-ring" aria-hidden="true">7</span><span class="errand-sr">Errand 7: not yet open.</span></div></li>');
    for (const [, , title, place, blurb, keepsake] of ERRANDS.slice(3)) {
      expect(html).not.toContain(title);
      expect(html).not.toContain(blurb);
      expect(html).not.toContain(place);
      if (keepsake) expect(html).not.toContain(keepsake);
    }
  });

  it("with all ten stamped it is ten stamps and the day's last line, with nothing left to choose", () => {
    const html = card(snapshot({ chapter: "finale", clock: "LAST LIGHT", done: 10, stamps: stamps(10, {}, true), active: null }));
    expect(count(html, /<li class="errand-cell is-done">/g)).toBe(10);
    for (const glyph of STAMP_GLYPHS) expect(html).toContain(`href="#errand-glyph-${glyph}"`);
    expect(count(html, /errand-stamp-encore/g)).toBe(1);
    expect(html).toContain("<b>10 OF 10 STAMPED</b>");
    expect(html).toContain(`<p class="errand-card-foot">${PHRASES.allDone}</p>`);
    expect(count(html, /<button/g)).toBe(1);
    // The last errand leaves nothing aboard: no empty line under its stamp.
    expect(count(html, /errand-cell-keepsake/g)).toBe(9);
  });

  it("with nothing open says nothing about choosing", () => {
    const html = card(snapshot({ done: 3, stamps: stamps(3), active: null }));
    expect(html).not.toContain("errand-card-foot");
  });
});

describe("the bell", () => {
  const swing = (afterMs: number) => beatSwing(1000 + afterMs, 1000, 1760, 300);

  it("stands at the end of its swing on each beat, one side then the other, and hangs straight between", () => {
    expect(swing(0)).toEqual({ angle: SWING_DEGREES, fill: 0, on: true });
    expect(swing(1760).angle).toBeCloseTo(-SWING_DEGREES, 6);
    expect(swing(3520).angle).toBeCloseTo(SWING_DEGREES, 6);
    expect(swing(880).angle).toBeCloseTo(0, 6);
    expect(swing(880).fill).toBeCloseTo(0.5, 6);
    expect(swing(880).on).toBe(false);
  });
  it("counts a pull within the window either side of a beat, and not outside it", () => {
    expect(swing(299).on).toBe(true);
    expect(swing(301).on).toBe(false);
    expect(swing(1760 - 299).on).toBe(true);
    expect(swing(1760 - 301).on).toBe(false);
    expect(swing(1760 + 150).on).toBe(true);
  });
  it("fills from nought to one through each beat, before the first beat as after it", () => {
    expect(swing(440).fill).toBeCloseTo(0.25, 6);
    expect(swing(1760 + 440).fill).toBeCloseTo(0.25, 6);
    const early = swing(-440);
    expect(early.fill).toBeCloseTo(0.75, 6);
    expect(early.on).toBe(false);
  });
  it("hangs still when the beat makes no sense", () => {
    const still = { angle: 0, fill: 0, on: false };
    expect(beatSwing(5000, 1000, 0, 300)).toEqual(still);
    expect(beatSwing(5000, 1000, -5, 300)).toEqual(still);
    expect(beatSwing(Number.NaN, 1000, 1760, 300)).toEqual(still);
    expect(beatSwing(5000, 1000, Number.NaN, 300)).toEqual(still);
  });
  it("draws a pip for each pull wanted, inked as they land", () => {
    const pips = (hits: number, of: number) => /<div class="errand-bell-pips">(.*?)<\/div>/.exec(
      renderToStaticMarkup(<BellRope beat={{ epochMs: 0, periodMs: 1760, windowMs: 300, hits, of }} now={() => 0} />))?.[1];
    expect(pips(0, 3)).toBe("<i></i><i></i><i></i>");
    expect(pips(2, 3)).toBe('<i class="is-hit"></i><i class="is-hit"></i><i></i>');
    expect(pips(5, 3)).toBe('<i class="is-hit"></i><i class="is-hit"></i><i class="is-hit"></i>');
    expect(pips(0, Number.NaN)).toBe("");
  });
});

describe("the wait", () => {
  it("has a sketch within its budget of strokes", () => {
    expect(SKETCH_STROKES).toBeGreaterThan(8);
    expect(SKETCH_STROKES).toBeLessThanOrEqual(24);
    const html = renderToStaticMarkup(<Linger linger={{ running: true, seconds: 8, seq: 1 }} postcard />);
    expect(count(html, /<path /g)).toBe(SKETCH_STROKES);
    // The sun is in the stamps' ink; the rest in pen.
    expect(count(html, /class="is-sun"/g)).toBeGreaterThan(0);
    expect(count(html, /class="is-sun"/g)).toBeLessThan(SKETCH_STROKES);
  });
  it("counts a wait of no sensible length as one second, so the ring still fills", () => {
    for (const seconds of [0, -3, Number.NaN, Infinity]) {
      expect(renderToStaticMarkup(<Linger linger={{ running: true, seconds, seq: 1 }} postcard={false} />)).toContain("--wait:1s");
    }
  });
  it("gives the ring a length of one, to be let out over the wait", () => {
    const html = renderToStaticMarkup(<Linger linger={{ running: false, seconds: 5, seq: 1 }} postcard={false} />);
    expect(html).toMatch(/<circle class="errand-ring-fill"[^>]*pathLength="1"/);
  });
});

describe("the letters", () => {
  it("finds the letter just opened", () => {
    expect(justOpened([], letters(3))).toBe(2);
    expect(justOpened([true, true, true], letters(3))).toBe(-1);
    expect(justOpened([true, true, false], letters(3))).toBe(2);
    expect(justOpened([true, false, false, false], letters(4))).toBe(3);
    expect(justOpened([], letters(0))).toBe(-1);
    expect(justOpened([], [])).toBe(-1);
  });
  it("with none opened yet, shows nine sealed and lays none out", () => {
    const html = renderToStaticMarkup(<FlightStrip snapshot={snapshot({ flight: "away", letters: letters(0) })} actions={idleActions} pointerLocked />);
    expect(html).toContain('aria-label="Letters opened: 0 of 9"');
    expect(count(html, /<svg class="errand-letter"/g)).toBe(9);
    expect(html).not.toContain("errand-letter-card");
    expect(html).not.toContain("<button");
  });
  it("the ninth letter carries the ninth errand's stamp", () => {
    const html = renderToStaticMarkup(<FlightStrip snapshot={snapshot({ flight: "away", letters: letters(9), stamps: stamps(9) })} actions={idleActions} pointerLocked />);
    expect(html).toContain('aria-label="Letters opened: 9 of 9"');
    expect(html).toMatch(/<div class="errand-letter-card">.*?<use href="#errand-glyph-boat"/);
    expect(html).toContain("Safe home, wherever that turns out to be.");
  });
  it("with no flight to speak of is an empty place: no strip, no ways on, no reminder to steer", () => {
    expect(renderToStaticMarkup(<FlightStrip snapshot={snapshot({ flight: "none" })} actions={idleActions} pointerLocked={false} />)).toBe('<div class="errand-air"></div>');
    expect(renderToStaticMarkup(<FlightStrip snapshot={snapshot({ flight: "gone", letters: null })} actions={idleActions} pointerLocked={false} />)).toBe('<div class="errand-air"></div>');
  });
});

describe("the small parts by themselves", () => {
  it("says nothing when nothing is said", () => {
    expect(renderToStaticMarkup(<TalkCard dialogue={null} caption={null} onAct={noop} />)).toBe("");
  });
  it("lays no paper when there is no scene card", () => {
    expect(renderToStaticMarkup(<SceneCard card={null} memory={{}} />)).toBe("");
    expect(renderToStaticMarkup(<SceneCard card={{ scene: "evening", title: "GOLDEN HOUR", caption: "The light goes long.", seq: 2 }} memory={{}} />))
      .toBe('<div class="errand-scene"><div class="errand-scene-words"><h2>GOLDEN HOUR</h2><i aria-hidden="true"></i><p>The light goes long.</p></div></div>');
  });
  it("offers the three ways on in their order, and leaves a place for a stamp not yet struck", () => {
    expect(ENDING_CHOICES).toEqual(["fly-on", "one-more-evening", "back-to-morning"]);
    const html = renderToStaticMarkup(<Ending ending={ENDING} stamps={stamps(9)} onChoose={noop} />);
    expect(html).toContain('aria-label="The stamp card: 9 of 10 stamped"');
    expect(count(html, /<span class="errand-ending-stamp" style="--i:\d"><svg/g)).toBe(9);
    expect(html).toContain('<span class="errand-ending-stamp" style="--i:9"></span>');
    expect([...html.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((match) => match[1])).toEqual(["FLY ON", "ONE MORE EVENING", "BACK TO THE MORNING"]);
    // It is a named region, not a dialog: the town is still there behind it.
    expect(html).not.toContain('role="dialog"');
  });
});

// --- errands.css --------------------------------------------------------------------------------------------------

const here = new URL(".", import.meta.url);
const css = readFileSync(new URL("../errands.css", here), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Every block at the top of `sheet`: what stands before its brace, and what is inside. */
function blocksOf(sheet: string): { prelude: string; body: string }[] {
  const blocks: { prelude: string; body: string }[] = [];
  let at = 0;
  for (;;) {
    const open = sheet.indexOf("{", at);
    if (open < 0) return blocks;
    let depth = 1;
    let close = open + 1;
    for (; close < sheet.length && depth > 0; close += 1) {
      if (sheet[close] === "{") depth += 1;
      else if (sheet[close] === "}") depth -= 1;
    }
    blocks.push({ prelude: sheet.slice(at, open).trim(), body: sheet.slice(open + 1, close - 1) });
    at = close;
  }
}

/** Every style rule's selectors, inside media and support queries too (keyframes and the like are not style rules). */
function selectorsOf(sheet: string): string[] {
  return blocksOf(sheet).flatMap((block) => {
    if (/^@(media|supports)/.test(block.prelude)) return selectorsOf(block.body);
    return block.prelude.startsWith("@") ? [] : block.prelude.split(",").map((part) => part.trim());
  });
}

describe("errands.css", () => {
  const selectors = selectorsOf(css);

  it("starts every rule with .city-app, so styles.css (which loads last) cannot undo it", () => {
    expect(selectors.length).toBeGreaterThan(150);
    expect(selectors.filter((selector) => !/^\.city-app(?![\w-])/.test(selector))).toEqual([]);
  });

  it("styles nothing but the errands' own parts", () => {
    // Beyond .city-app itself, every rule is about an errand-* class: nothing that was on the page before is restyled.
    expect(selectors.filter((selector) => selector !== ".city-app" && !selector.includes(".errand-"))).toEqual([]);
    expect(css).not.toMatch(/\bstrong\b/);
  });

  it("needs nothing from the network", () => {
    expect(css).not.toMatch(/@import|url\(|https?:\/\//);
  });

  it("keeps the layers: the stamp card over the screen's furniture, a scene card over all, under the loading page", () => {
    const layer = (selector: string) => {
      const rule = blocksOf(css).find((block) => block.prelude === selector);
      return Number(/z-index:(\d+)/.exec(rule?.body ?? "")?.[1]);
    };
    expect(layer(".city-app .errand-chip")).toBe(2);
    expect(layer(".city-app .errand-talk")).toBe(3);
    expect(layer(".city-app .errand-ending")).toBe(3);
    expect(layer(".city-app .errand-card-scrim")).toBe(5);
    expect(layer(".city-app .errand-card")).toBe(6);
    expect(layer(".city-app .errand-scene")).toBe(10);
    const layers = [...css.matchAll(/z-index:(\d+)/g)].map((match) => Number(match[1]));
    expect(Math.max(...layers)).toBe(10);
  });

  it("has a phone layout, and JUMP for fingers only", () => {
    const phone = blocksOf(css).find((block) => block.prelude === "@media(max-width:700px)");
    expect(selectorsOf(phone?.body ?? "").length).toBeGreaterThan(20);
    const jump = blocksOf(css).find((block) => block.prelude === ".city-app .errand-jump");
    expect(jump?.body).toContain("display:none");
    const finger = blocksOf(css).find((block) => block.prelude === "@media(pointer:coarse)");
    expect(finger?.body).toContain(".city-app .errand-jump{display:grid}");
  });

  it("gives buttons a finger can find: the prompt, the ending's ways on and the card's way out are 44px or more", () => {
    const bodyOf = (selector: string) => blocksOf(css).find((block) => block.prelude === selector)?.body ?? "";
    expect(Number(/min-height:(\d+)px/.exec(bodyOf(".city-app .errand-prompt"))?.[1])).toBeGreaterThanOrEqual(44);
    expect(Number(/min-height:(\d+)px/.exec(bodyOf(".city-app .errand-ending-actions button"))?.[1])).toBeGreaterThanOrEqual(44);
    expect(Number(/min-height:(\d+)px/.exec(bodyOf(".city-app .errand-talk-more"))?.[1])).toBeGreaterThanOrEqual(44);
    expect(bodyOf(".city-app .errand-card-head button")).toContain("width:44px;height:44px");
    expect(Number(/min-height:(\d+)px/.exec(bodyOf(".city-app .errand-air-strip"))?.[1])).toBeGreaterThanOrEqual(44);
    expect(bodyOf(".city-app .errand-jump")).toContain("width:64px;height:64px");
  });

  it("answers reduced motion both ways, with the same rules for the system's setting and the page's switch", () => {
    const system = blocksOf(css).find((block) => block.prelude === "@media(prefers-reduced-motion:reduce)");
    const bySystem = blocksOf(system?.body ?? "").map((block) => `${block.prelude}{${block.body}}`);
    const bySwitch = blocksOf(css).filter((block) => block.prelude.startsWith(".city-app.reduced-motion "))
      .map((block) => `${block.prelude.replace(".city-app.reduced-motion ", ".city-app ")}{${block.body}}`);
    expect(bySystem.length).toBeGreaterThan(3);
    expect(bySwitch).toEqual(bySystem);
    // A scene card is still shown for its 3.1 s, as a plain fade; styles.css's stop is outranked on purpose.
    expect(bySystem.join("")).toContain(".city-app .errand-scene{-webkit-mask-image:none;mask-image:none;animation:errand-scene-fade 3.1s linear both!important}");
  });

  it("times the scene card as the engine does: closed by 0.7 s, held 1.4 s, open at 3.1 s", () => {
    expect(css).toContain("animation:errand-iris 3.1s linear both");
    const iris = blocksOf(css).find((block) => block.prelude === "@keyframes errand-iris");
    const stops = blocksOf(iris?.body ?? "").map((block) => Number.parseFloat(block.prelude));
    expect(stops).toHaveLength(4);
    expect(stops[1]! / 100 * SCENE_MS).toBeCloseTo(700, 0);
    expect(stops[2]! / 100 * SCENE_MS).toBeCloseTo(2100, 0);
    expect(stops[3]).toBe(100);
    expect(css).toContain(`.city-app .errand-chip.is-thumping{animation:errand-dip ${THUMP_MS / 1000}s`.replace("0.", "."));
    expect(css).toContain(`animation:errand-caption ${CAPTION_MS / 1000}s`);
    expect(css).toContain(`animation:errand-letter ${LETTER_MS / 1000}s`);
  });

  it("defines every animation it plays, and plays every one it defines", () => {
    const defined = blocksOf(css).filter((block) => block.prelude.startsWith("@keyframes ")).map((block) => block.prelude.slice("@keyframes ".length)).sort();
    const played = [...new Set([...css.matchAll(/animation:(errand-[a-z-]+)/g)].map((match) => match[1]!))].sort();
    expect(played).toEqual(defined);
    expect(defined.every((name) => name.startsWith("errand-"))).toBe(true);
  });

  it("shows the player no forbidden word of its own", () => {
    const shown = [...css.matchAll(/content:"([^"]*)"/g)].map((match) => match[1]);
    expect(shown.join(" ")).not.toMatch(/oil|launch|sky flight/i);
  });

  it("has a rule for every class the screen uses, and no rule for a class it does not", () => {
    const files = readdirSync(here).filter((name) => name.endsWith(".tsx") && !name.includes(".test."));
    const source = files.map((name) => readFileSync(new URL(name, here), "utf8")).join("\n")
      + readFileSync(new URL("../../courier/CourierHud.tsx", here), "utf8");
    const styled = new Set([...css.matchAll(/\.(errand-[a-z-]+)/g)].map((match) => match[1]!));
    // Ids and the prefix the glyphs' ids are built from are not classes.
    const notClasses = new Set(["errand-worn", "errand-postmark", "errand-glyph-", "errand-ending-title"]);
    const used = new Set([...source.matchAll(/errand-[a-z]+(?:-[a-z]+)*-?/g)].map((match) => match[0]).filter((name) => !notClasses.has(name)));
    expect(styled.size).toBeGreaterThan(60);
    expect(used.size).toBeGreaterThan(60);
    expect([...styled].filter((name) => !used.has(name)).sort()).toEqual([]);
    expect([...used].filter((name) => !styled.has(name)).sort()).toEqual([]);
  });
});
