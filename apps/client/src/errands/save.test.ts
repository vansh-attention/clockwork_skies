import { afterEach, describe, expect, it, vi } from "vitest";
import { createErrandEngine } from "./engine";
import { clearSave, loadSave, parseSave, storeSave, type SaveStorage } from "./save";
import { SCRIPT } from "./script";
import { ERRAND_IDS, SAVE_KEY, type AnchorLookup, type ErrandSave } from "./types";

/** A stand-in for the browser's storage: a map, and a note of every key asked for. */
function memory(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  const storage: SaveStorage = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => { items.set(key, String(value)); },
    removeItem: (key) => { items.delete(key); },
  };
  return { storage, items };
}

/** Storage that refuses everything, as a browser with storage switched off does. */
const refusing: SaveStorage = {
  getItem: () => { throw new Error("SecurityError"); },
  setItem: () => { throw new Error("QuotaExceededError"); },
  removeItem: () => { throw new Error("SecurityError"); },
};

const holding = (value: unknown) => memory({ [SAVE_KEY]: typeof value === "string" ? value : JSON.stringify(value) }).storage;

const PART_WAY: ErrandSave = {
  v: 1,
  done: ["morning-collection"],
  active: "pages-on-the-wind",
  steps: { "marmalades-breakfast": { step: 1, mask: 0 }, "pages-on-the-wind": { step: 1, mask: 0b101 } },
  escaped: false,
  encore: false,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the errands' save", () => {
  it("is kept under the one key and comes back as it went", () => {
    const { storage, items } = memory();
    expect(SAVE_KEY).toBe("clockwork-errands-v1");
    expect(loadSave(storage)).toBeNull();
    expect(storeSave(PART_WAY, storage)).toBe(true);
    expect([...items.keys()]).toEqual([SAVE_KEY]);
    expect(JSON.parse(items.get(SAVE_KEY)!)).toEqual(PART_WAY);
    expect(loadSave(storage)).toEqual(PART_WAY);
    // A later save replaces the earlier one.
    const later: ErrandSave = { v: 1, done: [...ERRAND_IDS], active: null, steps: {}, escaped: true, encore: true };
    expect(storeSave(later, storage)).toBe(true);
    expect(loadSave(storage)).toEqual(later);
    expect(items.size).toBe(1);
  });

  it("is forgotten by clearSave, which leaves everything else alone", () => {
    const { storage, items } = memory({ "something-else": "kept" });
    storeSave(PART_WAY, storage);
    clearSave(storage);
    expect(loadSave(storage)).toBeNull();
    expect([...items.entries()]).toEqual([["something-else", "kept"]]);
    // Clearing nothing is no trouble.
    clearSave(storage);
  });

  it("brings back what the engine saved, and the engine takes it up", () => {
    const anchors: AnchorLookup = (id) => ({ id, x: 0, y: 0, z: 0, radius: 2, stand: { x: 0, z: 0 } });
    const { storage } = memory();
    expect(storeSave(createErrandEngine({ script: SCRIPT, anchors, save: PART_WAY }).save(), storage)).toBe(true);
    const loaded = loadSave(storage);
    expect(loaded).toEqual(PART_WAY);
    const engine = createErrandEngine({ script: SCRIPT, anchors, save: loaded });
    expect(engine.snapshot().active).toMatchObject({ id: "pages-on-the-wind", label: "Gather the waltz pages (2/5)" });
    expect(engine.snapshot().done).toBe(1);
  });
});

describe("where there is no storage", () => {
  it("does nothing, quietly, in Node", () => {
    expect(typeof window).toBe("undefined");
    expect(loadSave()).toBeNull();
    expect(storeSave(PART_WAY)).toBe(false);
    expect(() => clearSave()).not.toThrow();
  });

  it("does nothing when handed no storage", () => {
    expect(loadSave(null)).toBeNull();
    expect(storeSave(PART_WAY, null)).toBe(false);
    expect(() => clearSave(null)).not.toThrow();
  });

  it("uses the page's own storage when there is a page", () => {
    const { storage, items } = memory();
    vi.stubGlobal("window", { localStorage: storage });
    expect(loadSave()).toBeNull();
    expect(storeSave(PART_WAY)).toBe(true);
    expect(items.has(SAVE_KEY)).toBe(true);
    expect(loadSave()).toEqual(PART_WAY);
    // Asked for by name, with `undefined` standing for "the page's".
    expect(loadSave(undefined)).toEqual(PART_WAY);
    clearSave();
    expect(items.size).toBe(0);
  });

  it("does not trip over a page whose storage may not even be looked at", () => {
    vi.stubGlobal("window", {
      get localStorage(): Storage { throw new Error("SecurityError: storage is disabled"); },
    });
    expect(loadSave()).toBeNull();
    expect(storeSave(PART_WAY)).toBe(false);
    expect(() => clearSave()).not.toThrow();
  });

  it("does not trip over storage that refuses to read, write or forget", () => {
    expect(loadSave(refusing)).toBeNull();
    expect(storeSave(PART_WAY, refusing)).toBe(false);
    expect(() => clearSave(refusing)).not.toThrow();
  });
});

describe("what was stored is not trusted", () => {
  const good = { v: 1, done: ["morning-collection"], active: "marmalades-breakfast", steps: { "marmalades-breakfast": { step: 2, mask: 0 } }, escaped: false, encore: false };

  it("takes a well-formed version 1 save", () => {
    expect(loadSave(holding(good))).toEqual(good);
    expect(parseSave(good)).toEqual(good);
  });

  it("gives null for anything that is not one", () => {
    const bad: unknown[] = [
      "", "not json", "{", "null", "true", "7", "\"clockwork\"", "[]", "{}",
      [good],
      { ...good, v: 2 },
      { ...good, v: "1" },
      { ...good, v: undefined },
      { ...good, done: "morning-collection" },
      { ...good, done: { 0: "morning-collection" } },
      { ...good, done: undefined },
      { ...good, active: 3 },
      { ...good, active: undefined },
      { ...good, active: ["marmalades-breakfast"] },
      { ...good, steps: null },
      { ...good, steps: [] },
      { ...good, steps: "none" },
      { ...good, steps: undefined },
      { ...good, escaped: "no" },
      { ...good, escaped: 0 },
      { ...good, escaped: undefined },
      { ...good, encore: "yes" },
      { ...good, encore: 1 },
    ];
    for (const value of bad) expect(loadSave(holding(value)), JSON.stringify(value)).toBeNull();
  });

  it("checks every number", () => {
    const withStep = (entry: unknown) => holding({ ...good, steps: { "marmalades-breakfast": entry } });
    const bad: unknown[] = [
      null, 3, "2", [], [2, 0], {},
      { step: 2 }, { mask: 0 },
      { step: "2", mask: 0 }, { step: 2, mask: "0" },
      { step: -1, mask: 0 }, { step: 2, mask: -1 },
      { step: 1.5, mask: 0 }, { step: 2, mask: 0.5 },
      { step: null, mask: 0 }, { step: 2, mask: null },
      { step: 1e12, mask: 0 }, { step: 2, mask: 2 ** 31 }, { step: 2, mask: 2 ** 53 },
      { step: true, mask: 0 },
    ];
    for (const entry of bad) expect(loadSave(withStep(entry)), JSON.stringify(entry)).toBeNull();
    // NaN and Infinity cannot be written as JSON, but a save handed over in memory is checked the same.
    for (const number of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(parseSave({ ...good, steps: { "marmalades-breakfast": { step: number, mask: 0 } } })).toBeNull();
      expect(parseSave({ ...good, steps: { "marmalades-breakfast": { step: 0, mask: number } } })).toBeNull();
    }
    expect(loadSave(withStep({ step: 0, mask: 0 }))).not.toBeNull();
    expect(loadSave(withStep({ step: 3, mask: 0b1011 }))?.steps["marmalades-breakfast"]).toEqual({ step: 3, mask: 0b1011 });
  });

  it("drops errands this build does not know, and keeps the rest", () => {
    const loaded = loadSave(holding({
      v: 1,
      done: ["morning-collection", "a-later-errand", 7, null],
      active: "a-later-errand",
      steps: { "a-later-errand": { step: 9, mask: 3 }, "pages-on-the-wind": { step: 1, mask: 4 }, "toString": { step: 0, mask: 0 } },
      escaped: false,
    }));
    expect(loaded).toEqual({
      v: 1, done: ["morning-collection"], active: null, steps: { "pages-on-the-wind": { step: 1, mask: 4 } }, escaped: false, encore: false,
    });
    // An unknown errand's entry is dropped unread, whatever state it is in.
    expect(loadSave(holding({ ...good, steps: { "a-later-errand": "rubbish" } }))).toEqual({ ...good, steps: {} });
  });

  it("gives the stamps back in card order, once each, and nothing it was not asked to keep", () => {
    const loaded = loadSave(holding({
      ...good,
      done: ["pages-on-the-wind", "morning-collection", "pages-on-the-wind", "marmalades-breakfast"],
      active: null,
      steps: { "overdue-book": { step: 1, mask: 0, extra: "ignored" } },
      encore: true,
      somethingNew: { nested: true },
    }));
    expect(loaded).toEqual({
      v: 1, done: ["morning-collection", "marmalades-breakfast", "pages-on-the-wind"], active: null,
      steps: { "overdue-book": { step: 1, mask: 0 } }, escaped: false, encore: true,
    });
    // A save from before the waltz was counted has no `encore`: it reads as not stayed for.
    const { encore: _, ...older } = good;
    expect(loadSave(holding(older))?.encore).toBe(false);
  });

  it("leaves it to the engine to say whether a well-formed save fits the story", () => {
    // Well-formed, but the afternoon cannot be stamped before the morning: the engine starts a new game from it.
    const odd = loadSave(holding({ ...good, done: ["overdue-book"], active: null, steps: {} }));
    expect(odd).not.toBeNull();
    const anchors: AnchorLookup = (id) => ({ id, x: 0, y: 0, z: 0, radius: 2, stand: { x: 0, z: 0 } });
    expect(createErrandEngine({ script: SCRIPT, anchors, save: odd }).save().done).toEqual([]);
  });
});
