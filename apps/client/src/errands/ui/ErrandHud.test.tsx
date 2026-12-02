import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { CourierHud as CourierHudData, FlightHud } from "../../courier/CourierController";
import { CourierHud, ERRAND_FLY_HINT, ERRAND_WALK_HINT } from "../../courier/CourierHud";
import type { ErrandSnapshot } from "../types";
import { ErrandHud, errandAnnouncement } from "./ErrandHud";
import { STAMP_GLYPHS } from "./Stamps";
import { ENDING, OPENING, PHRASES, activeOf, letters, link, snapshot, stamps } from "./snapshots.fixture";

const render = (shown: ErrandSnapshot, mode: "walk" | "fly" = "walk", pointerLocked = false) =>
  renderToStaticMarkup(<ErrandHud {...link(shown)} mode={mode} pointerLocked={pointerLocked} />);

/** The words on the screen, without the markup around them. */
const wordsOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0;

/** What must hold however the screen is drawn. */
function expectSound(html: string): void {
  // One region, named for the errand; never the old round's name (a browser test looks for that one being absent).
  expect(count(html, /<section class="errand-chip[^"]*" aria-label="Current errand">/g)).toBe(1);
  expect(html).not.toContain("Current task");
  // One status region, always there; nothing announces itself beside it.
  expect(count(html, /role="status"/g)).toBe(1);
  expect(html).toMatch(/<p class="errand-toast" role="status">/);
  expect(html).not.toContain("aria-live");
  // The three words the browser test forbids on screen, even inside a longer word.
  expect(wordsOf(html)).not.toMatch(/oil|launch|sky flight/i);
  expect(html).not.toMatch(/oil|launch|sky flight/i);
  // The ten glyphs are drawn once, for every stamp to point at.
  for (const glyph of STAMP_GLYPHS) expect(count(html, new RegExp(`<symbol id="errand-glyph-${glyph}"`, "g"))).toBe(1);
  // The arrow: the old marker's two parts, hidden until the scene paints it.
  expect(html).toContain('<div class="courier-marker errand-marker" aria-hidden="true" hidden=""><i></i><span></span></div>');
}

const walkingWithPrompt = snapshot({ prompt: { action: "Empty the pillar box" } });
const speaking = snapshot({
  active: activeOf("morning-collection", "Take the letter to the Palm House", "deliver"),
  dialogue: { who: "Mr Fenn", text: "From my sister, across the water. She writes every spring and posts it by summer.", more: true },
});
const narrating = snapshot({
  dialogue: { who: null, text: "Mabel's had a sniff and approves. Here, a fern cutting.", more: false },
});
const captioned = snapshot({
  chapter: "morning", done: 1,
  stamps: stamps(1, { "marmalades-breakfast": "open", "pages-on-the-wind": "active" }),
  active: activeOf("pages-on-the-wind", "Gather the waltz pages (4/5)", "collect", [4, 5]),
  caption: { who: null, text: "Pippin is sitting on page five. He lifts one paw. Reluctantly.", seq: 3 },
});
const ringing = snapshot({
  chapter: "evening", clock: "6:05", done: 7,
  stamps: stamps(7, { "evening-quarters": "active", "paper-boats": "open" }),
  active: activeOf("evening-quarters", "Ring the quarters on the beat (1/3)", "beat", [1, 3]),
  prompt: { action: "Pull the rope" },
  beat: { epochMs: 1000, periodMs: 1760, windowMs: 300, hits: 1, of: 3 },
});
const inTheAir = snapshot({
  chapter: "finale", clock: "LAST LIGHT", done: 9,
  stamps: stamps(9, { "sky-road": "active" }),
  active: activeOf("sky-road", PHRASES.horizonReady, "escape"),
  flight: "away", letters: letters(4), horizon: "offered",
});
const flyingOn = snapshot({
  chapter: "finale", clock: "LAST LIGHT", done: 10, stamps: stamps(10), active: null, flight: "free",
});
const ended = snapshot({
  chapter: "finale", clock: "LAST LIGHT", done: 10, stamps: stamps(10, {}, true), active: null,
  flight: "gone", letters: letters(9), ending: ENDING,
});
const newGame = snapshot({ opening: OPENING });
const allDone = snapshot({ chapter: "finale", clock: "LAST LIGHT", done: 10, stamps: stamps(10), active: null });

describe("ErrandHud", () => {
  it("walking with a prompt: the chip names the errand and the prompt is a button with its key", () => {
    const html = render(walkingWithPrompt);
    expectSound(html);
    expect(html).toContain('<span class="errand-eyebrow">ERRAND 1 OF 10</span>');
    expect(html).toContain("<h2>The Morning Collection</h2>");
    expect(html).toContain('<p class="errand-objective"><span>Empty the pillar box on Kew Road</span></p>');
    expect(html).toContain('<button class="errand-prompt" aria-keyshortcuts="E"><kbd>E</kbd> <span>Empty the pillar box</span></button>');
    // The stamp card's button is on the chip, shut, with its key told to assistive technology.
    expect(html).toMatch(/<button class="errand-chip-card" aria-haspopup="dialog" aria-expanded="false" aria-keyshortcuts="C">STAMP CARD<\/button>/);
    expect(html).not.toContain('role="dialog"');
    // Nothing is said, nothing is in the air, and the day has not ended.
    expect(html).not.toContain("errand-talk");
    expect(html).not.toContain("errand-air");
    expect(html).not.toContain("errand-ending");
    expect(html).not.toContain("errand-scene");
    // On foot there is a JUMP button (errands.css shows it to fingers only).
    expect(html).toContain('<button class="errand-jump">JUMP</button>');
  });

  it("shows no prompt when E does nothing here", () => {
    expect(render(snapshot())).not.toContain("errand-prompt");
  });

  it("a counted objective is shown once with its count, whether or not the label already carries it", () => {
    const line = '<p class="errand-objective"><span>Gather the waltz pages</span> <span class="errand-count">(4/5)</span></p>';
    expect(render(captioned)).toContain(line);
    const bare = snapshot({ active: activeOf("pages-on-the-wind", "Gather the waltz pages", "collect", [4, 5]) });
    expect(render(bare)).toContain(line);
    expect(wordsOf(render(captioned))).toContain("Gather the waltz pages (4/5)");
  });

  it("a dialogue: who is speaking, the whole line, and an E to carry on; no dialog, no role", () => {
    const html = render(speaking);
    expectSound(html);
    expect(html).toContain('<div class="errand-talk">');
    expect(html).toContain('<span class="errand-talk-who">Mr Fenn</span>');
    expect(html).toContain('<p class="errand-talk-text">From my sister, across the water. She writes every spring and posts it by summer.</p>');
    expect(html).toMatch(/<button class="errand-talk-more" aria-label="Next line" aria-keyshortcuts="E"><kbd>E<\/kbd><i aria-hidden="true"><\/i><\/button>/);
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain("aria-modal");
    // She stands and listens: no prompt and no JUMP while it is up.
    expect(html).not.toContain("errand-prompt");
    expect(html).not.toContain("errand-jump");
  });

  it("the narrator's lines have no name and are marked to be set in italic; a last line has no more to come", () => {
    const html = render(narrating);
    expectSound(html);
    expect(html).toContain('<div class="errand-talk is-narrator">');
    expect(html).not.toContain("errand-talk-who");
    expect(html).toMatch(/<button class="errand-talk-more" aria-label="Carry on" aria-keyshortcuts="E"><kbd>E<\/kbd><\/button>/);
  });

  it("a dialogue comes before a caption, and before the prompt", () => {
    const html = render(snapshot({
      dialogue: { who: "Mr Fenn", text: "From my sister.", more: false },
      caption: { who: null, text: "A caption that waits.", seq: 2 },
      prompt: { action: "Give Mr Fenn his letter" },
    }));
    expect(html).toContain("From my sister.");
    expect(html).not.toContain("A caption that waits.");
    expect(html).not.toContain("errand-prompt");
  });

  it("a caption: the same card made lighter, with nothing to press, and she can still act", () => {
    const html = render({ ...captioned, prompt: { action: "Pick up the page" } });
    expectSound(html);
    expect(html).toContain('<div class="errand-talk is-caption is-narrator"><p class="errand-talk-text">Pippin is sitting on page five. He lifts one paw. Reluctantly.</p></div>');
    expect(html).not.toContain("errand-talk-more");
    expect(html).toContain("errand-prompt");
    expect(html).toContain("ERRAND 3 OF 10");
    const named = render(snapshot({ caption: { who: "Mr Tolliver", text: "One. Now wait for her.", seq: 1 } }));
    expect(named).toContain('<div class="errand-talk is-caption"><span class="errand-talk-who">Mr Tolliver</span>');
  });

  it("the bell: a rope, a bar for reduced motion, three pips with the hits inked, all hidden from screen readers", () => {
    const html = render(ringing);
    expectSound(html);
    expect(html).toContain('<div class="errand-bell" aria-hidden="true">');
    expect(html).toContain('<div class="errand-bell-swing"><i class="errand-bell-rope"></i></div>');
    expect(html).toContain('<div class="errand-bell-bar"><i></i></div>');
    expect(html).toContain('<div class="errand-bell-pips"><i class="is-hit"></i><i></i><i></i></div>');
    expect(html).toContain("<kbd>E</kbd> <span>Pull the rope</span>");
    expect(html).toContain('<span>Ring the quarters on the beat</span> <span class="errand-count">(1/3)</span>');
    expect(render(snapshot())).not.toContain("errand-bell");
  });

  it("standing still: a ring that fills over the wait, running or not", () => {
    const waiting = snapshot({
      active: activeOf("marmalades-breakfast", "Stand still. She is deciding.", "linger"),
      linger: { running: true, seconds: 5, seq: 2 },
    });
    const html = render(waiting);
    expectSound(html);
    expect(html).toMatch(/<div class="errand-wait is-running" aria-hidden="true" style="--wait:5s;--step:[\d.]+s">/);
    expect(html).toContain('class="errand-ring-fill"');
    expect(html).not.toContain("errand-sketch");
    const stopped = render({ ...waiting, linger: { running: false, seconds: 5, seq: 3 } });
    expect(stopped).toContain('<div class="errand-wait" aria-hidden="true"');
    expect(stopped).not.toContain("is-running");
  });

  it("the postcard errand's wait is a postcard: a sketch of at most 24 strokes, each with a length of one", () => {
    const html = render(snapshot({
      chapter: "afternoon", clock: "1:15", done: 3,
      stamps: stamps(3, { "overdue-book": "open", "postcard-of-the-horizon": "active", hopscotch: "open" }),
      active: activeOf("postcard-of-the-horizon", "Stand still and watch the horizon", "linger"),
      linger: { running: true, seconds: 8, seq: 1 },
    }));
    expectSound(html);
    expect(html).toContain('<div class="errand-wait has-postcard is-running" aria-hidden="true"');
    const sketch = /<svg class="errand-sketch"[^>]*>(.*?)<\/svg>/.exec(html)?.[1] ?? "";
    const strokes = sketch.match(/<path /g) ?? [];
    expect(strokes.length).toBeGreaterThan(8);
    expect(strokes.length).toBeLessThanOrEqual(24);
    expect(count(sketch, /pathLength="1"/g)).toBe(strokes.length);
    // Each stroke starts where the one before it ends: the last begins before the wait is over.
    const starts = [...sketch.matchAll(/--at:([\d.]+)s/g)].map((match) => Number(match[1]));
    expect(starts).toHaveLength(strokes.length);
    expect(starts[0]).toBe(0);
    expect(Math.max(...starts)).toBeLessThan(8);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
  });

  it("in the air: nine letters, the open ones broken open, the newest laid out, and the horizon offered", () => {
    const html = render(inTheAir, "fly");
    expectSound(html);
    expect(html).toContain('<div class="errand-letters" role="img" aria-label="Letters opened: 4 of 9">');
    expect(count(html, /<svg class="errand-letter( is-open)?"/g)).toBe(9);
    expect(count(html, /<svg class="errand-letter is-open"/g)).toBe(4);
    // The newest opened letter (the fourth): its words, who it is from, and its errand's stamp as the postmark.
    expect(html).toContain("The book&#x27;s due back in thirty years. Bring it yourself.");
    expect(html).toContain('<span class="errand-letter-from">Nan P.</span>');
    expect(html).toMatch(/<div class="errand-letter-card">.*?<use href="#errand-glyph-book"/);
    expect(html).not.toContain("The cutting wants water on Sundays.");
    expect(html).toMatch(/<button class="errand-cta" aria-keyshortcuts="Enter">HEAD FOR THE HORIZON<\/button>/);
    expect(html).not.toContain("RETURN TO THE QUAY");
    expect(html).toContain('<div class="errand-steer">CLICK TO STEER</div>');
    // The chip follows her up; what belongs to the walk does not.
    expect(html).toContain("ERRAND 10 OF 10");
    expect(html).toContain("Head for the horizon when ready");
    expect(html).not.toContain("errand-prompt");
    expect(html).not.toContain("errand-jump");
  });

  it("in the air with the mouse captured, the reminder to click is put away", () => {
    expect(render(inTheAir, "fly", true)).not.toContain("CLICK TO STEER");
  });

  it("offers the horizon only when it is offered", () => {
    expect(render({ ...inTheAir, horizon: "hidden" }, "fly")).not.toContain("HEAD FOR THE HORIZON</button>");
    expect(render({ ...inTheAir, horizon: "going" }, "fly")).not.toContain("HEAD FOR THE HORIZON</button>");
  });

  it("a letter with no words is its postmark and its sender alone", () => {
    const wordless = letters(2).map((letter, index) => (index === 1 ? { ...letter, text: "" } : letter));
    const html = render({ ...inTheAir, letters: wordless, horizon: "hidden" }, "fly");
    expect(html).toMatch(/<div class="errand-letter-card"><svg class="errand-stamp"[^>]*>.*?<use href="#errand-glyph-paw"[^>]*><\/use><\/g><\/g><\/svg><span class="errand-letter-from">Marmalade<\/span><\/div>/);
  });

  it("during the take-off there is nothing in the strip yet, and no reminder to steer", () => {
    const html = render(snapshot({ flight: "leaving", active: activeOf("sky-road", "Follow the river to the sea", "escape") }), "fly");
    expectSound(html);
    expect(html).not.toContain("errand-air-strip");
    expect(html).not.toContain("CLICK TO STEER");
  });

  it("flying on: the way back to the quay, and no letters", () => {
    const html = render(flyingOn, "fly");
    expectSound(html);
    expect(html).toMatch(/<button class="errand-moor">RETURN TO THE QUAY<\/button>/);
    expect(html).not.toContain("errand-letters");
    expect(html).not.toContain("HEAD FOR THE HORIZON");
    expect(html).toContain("CLICK TO STEER");
    expect(html).toContain("Ten of ten. The island is yours.");
  });

  it("the ending: two lines, ten stamps and three ways on, the first the call to action", () => {
    const html = render(ended, "fly");
    expectSound(html);
    expect(html).toContain('<section class="errand-ending" aria-labelledby="errand-ending-title">');
    expect(html).toContain('<h2 id="errand-ending-title">The island grew small, then smaller, then exactly the size of a postage stamp. She kept it.</h2>');
    expect(html).toContain("<p>Ten stamps. Post delivered. Next collection: when the wind allows.</p>");
    expect(html).toContain('<div class="errand-ending-stamps" role="img" aria-label="The stamp card: 10 of 10 stamped">');
    const row = /<div class="errand-ending-stamps"[^>]*>(.*?)<\/div>/.exec(html)?.[1] ?? "";
    expect(count(row, /<span class="errand-ending-stamp"/g)).toBe(10);
    for (const glyph of STAMP_GLYPHS) expect(row).toContain(`href="#errand-glyph-${glyph}"`);
    // The waltz she stayed for: one stamp has its second ring.
    expect(count(row, /errand-stamp-encore/g)).toBe(1);
    expect(html).toContain('<div class="errand-ending-actions"><button class="errand-cta">FLY ON</button><button>ONE MORE EVENING</button><button>BACK TO THE MORNING</button></div>');
    // The card has the screen: the letters and the ways on in the air are put away under it.
    expect(html).not.toContain("errand-air");
    expect(html).not.toContain("errand-foot");
  });

  it("a new game's opening: a note that takes no part in the page's controls", () => {
    const html = render(newGame);
    expectSound(html);
    expect(html).toContain(`<p class="errand-note">${OPENING}</p>`);
    expect(render(snapshot())).not.toContain("errand-note");
    // The note holds nothing that could take a click or the focus.
    const note = /<p class="errand-note">(.*?)<\/p>/.exec(html)?.[1] ?? "";
    expect(note).not.toMatch(/<(button|a|input)/);
  });

  it("all ten done: the chip reads the day's last line", () => {
    const html = render(allDone);
    expectSound(html);
    expect(html).toContain('<span class="errand-eyebrow">10 OF 10 STAMPED</span>');
    expect(html).toContain("<h2>Ten of ten. The island is yours.</h2>");
    expect(html).not.toContain("errand-objective");
    expect(html).not.toContain("ERRAND 10 OF 10");
  });

  it("between errands, before all ten are done, the chip keeps only its tally", () => {
    const html = render(snapshot({ done: 3, stamps: stamps(3), active: null }));
    expect(html).toContain('<span class="errand-eyebrow">3 OF 10 STAMPED</span>');
    expect(html).not.toContain("errand-chip-body");
    expect(html).not.toContain(PHRASES.allDone);
  });

  it("the toast speaks through the one status region", () => {
    const html = render(snapshot({ toast: { text: "Stamp added: The Morning Collection", seq: 4 } }));
    expectSound(html);
    expect(html).toContain('<p class="errand-toast" role="status"><span>Stamp added: The Morning Collection</span></p>');
    expect(render(snapshot())).toContain('<p class="errand-toast" role="status"></p>');
  });

  it("a scene card: the chapter's name and its line on a sheet of their own", () => {
    const html = render(snapshot({ card: { scene: "afternoon", title: "AFTERNOON", caption: "The tarpaulin comes off. Nobody says so; everybody&apos;s heard.".replace("&apos;", "'"), seq: 1 } }));
    expectSound(html);
    expect(html).toContain('<div class="errand-scene"><div class="errand-scene-words"><h2>AFTERNOON</h2><i aria-hidden="true"></i><p>The tarpaulin comes off. Nobody says so; everybody&#x27;s heard.</p></div></div>');
  });

  it("a stamp that landed before the screen was drawn does not thump again", () => {
    const html = render(snapshot({ done: 1, stamps: stamps(1, { "marmalades-breakfast": "active" }), stamped: { id: "morning-collection", seq: 1 },
      active: activeOf("marmalades-breakfast", "Say good morning to Marmalade") }));
    expect(html).not.toContain("is-thumping");
    expect(html).toContain("ERRAND 2 OF 10");
  });
});

describe("errandAnnouncement", () => {
  it("reads the line being said, with who says it", () => {
    expect(errandAnnouncement(speaking)).toBe("Mr Fenn: From my sister, across the water. She writes every spring and posts it by summer.");
  });
  it("reads the narrator's line without a name", () => {
    expect(errandAnnouncement(narrating)).toBe("Mabel's had a sniff and approves. Here, a fern cutting.");
  });
  it("reads a caption when nothing is being said", () => {
    expect(errandAnnouncement(captioned)).toBe("Pippin is sitting on page five. He lifts one paw. Reluctantly.");
    expect(errandAnnouncement(snapshot({ caption: { who: "Mr Tolliver", text: "One. Now wait for her.", seq: 1 } }))).toBe("Mr Tolliver: One. Now wait for her.");
  });
  it("puts a dialogue before a caption", () => {
    expect(errandAnnouncement({ ...captioned, dialogue: { who: null, text: "First this.", more: false } })).toBe("First this.");
  });
  it("otherwise reads the errand and what to do, with the count once", () => {
    expect(errandAnnouncement(walkingWithPrompt)).toBe("The Morning Collection. Empty the pillar box on Kew Road");
    expect(errandAnnouncement({ ...captioned, caption: null })).toBe("Pages on the Wind. Gather the waltz pages (4/5)");
    expect(errandAnnouncement(snapshot({ active: activeOf("pages-on-the-wind", "Gather the waltz pages", "collect", [0, 5]) }))).toBe("Pages on the Wind. Gather the waltz pages (0/5)");
  });
  it("is empty when there is no errand in hand", () => {
    expect(errandAnnouncement(allDone)).toBe("");
    expect(errandAnnouncement(ended)).toBe("");
  });
});

// --- the walk screen around it ----------------------------------------------------------------------------------------

const noop = () => {};

function makeHud(patch: Partial<CourierHudData> = {}): CourierHudData {
  return {
    mode: "walk",
    task: {
      taskIndex: 0, stepIndex: 0, taskId: "market-parcel", title: "Market parcel", stepLabel: "Pick up the parcel", prompt: null,
      target: "market-parcel", targetPosition: { x: 0, y: 0, z: 0 }, tickHits: 0, done: false, elapsedMs: 0, checklist: [],
    },
    marker: { visible: false, x: 50, y: 50, offscreen: false, bearing: 0, distance: 0 },
    feedback: null,
    prompt: null,
    flight: null,
    ...patch,
  };
}
const flight = (patch: Partial<FlightHud> = {}): FlightHud => ({
  speed: 60, altitude: 120, boost: 40, boostLocked: false, gateDistance: 800, landingSpeed: 45, tooFast: false, pointerLocked: false, turningBack: false, ...patch,
});

/** The plain walk's markup at the commit the errands were built on, to the letter. */
const PLAIN_WALK = '<header class="flight-header city-header courier-header"><div class="wordmark"><span class="mark" aria-hidden="true">L</span><strong>LITTLE ISLANDS</strong></div>'
  + '<div class="phase"><span>ON FOOT</span><b>10:42:07</b></div><div class="header-actions"><button aria-expanded="false">MAP</button><button aria-expanded="false">GUIDE</button></div></header>'
  + '<button class="island-map-button">VIEW THE ISLAND ↗</button>'
  + '<div class="courier-hint">CLICK OR WASD WALK · SHIFT RUN · SPACE JUMP · DRAG LOOK · SCROLL ZOOM</div>';

describe("CourierHud and the errands", () => {
  const roam = (hud: CourierHudData, shown?: ErrandSnapshot) => renderToStaticMarkup(
    <CourierHud roam hud={hud} time="10:42:07" onGuide={noop} onMap={noop} onRestart={noop} onLookAround={noop} errands={shown ? link(shown) : undefined} />);

  it("without the errands the walk screen is exactly what it was", () => {
    expect(roam(makeHud())).toBe(PLAIN_WALK);
    // Not even in the air (which the plain walk cannot reach) does it change.
    expect(roam(makeHud({ mode: "fly", flight: flight() }))).toBe(PLAIN_WALK);
    expect(renderToStaticMarkup(<CourierHud roam hud={makeHud()} time="10:42:07" onGuide={noop} onRestart={noop} onLookAround={noop} />))
      .toBe(PLAIN_WALK.replace('<button aria-expanded="false">MAP</button>', ""));
  });

  it("with the errands, on foot: the story's time, the errand screen, the way to the overview, and E in the hint", () => {
    const html = roam(makeHud(), walkingWithPrompt);
    expectSound(html);
    expect(html).toContain('<div class="phase"><span>ON FOOT</span><b>7:40</b></div>');
    expect(html).not.toContain("10:42:07");
    expect(html).toContain("ERRAND 1 OF 10");
    expect(html).toContain("VIEW THE ISLAND ↗");
    expect(html).toContain(`<div class="control-hint courier-hint errand-hint">${ERRAND_WALK_HINT}</div>`);
    expect(ERRAND_WALK_HINT).toBe("CLICK OR WASD WALK · SHIFT RUN · SPACE JUMP · E ACT · DRAG LOOK · SCROLL ZOOM");
    expect(html).toContain("MAP");
    expect(html).toContain("GUIDE");
    // The errand screen comes after the header and before the way to the overview, which is the order Tab takes.
    expect(html.indexOf("</header>")).toBeLessThan(html.indexOf("errand-chip"));
    expect(html.indexOf("errand-chip")).toBeLessThan(html.indexOf("island-map-button"));
  });

  it("with the errands, in the air: the flight's keys, no way to the overview, and the mouse's state passed on", () => {
    const free = roam(makeHud({ mode: "fly", flight: flight({ pointerLocked: false }) }), inTheAir);
    expectSound(free);
    expect(free).toContain('<div class="phase"><span>IN THE AIR</span><b>LAST LIGHT</b></div>');
    expect(free).not.toContain("VIEW THE ISLAND");
    expect(free).toContain(`<div class="control-hint courier-hint errand-hint">${ERRAND_FLY_HINT}</div>`);
    expect(ERRAND_FLY_HINT).toBe("MOUSE STEER · W/S THROTTLE · A/D BANK · SPACE BOOST · ESC FREES MOUSE");
    expect(free).not.toContain("E ACT");
    expect(free).toContain("CLICK TO STEER");
    expect(free).toContain("HEAD FOR THE HORIZON");
    const captured = roam(makeHud({ mode: "fly", flight: flight({ pointerLocked: true }) }), inTheAir);
    expect(captured).not.toContain("CLICK TO STEER");
    // In the air before the first flight readout arrives: the mouse counts as free.
    expect(roam(makeHud({ mode: "fly", flight: null }), inTheAir)).toContain("CLICK TO STEER");
  });

  it("leaves the old round's screen alone", () => {
    const html = renderToStaticMarkup(<CourierHud hud={makeHud()} time="1" onGuide={noop} onRestart={noop} onLookAround={noop} errands={link(walkingWithPrompt)} />);
    expect(html).toContain('aria-label="Current task"');
    expect(html).not.toContain("Current errand");
  });
});
