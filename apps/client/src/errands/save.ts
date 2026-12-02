import { ERRAND_IDS, SAVE_KEY, type ErrandId, type ErrandSave } from "./types";

/**
 * The errands' place in the browser's storage: one small JSON value under `SAVE_KEY`.
 *
 * Storage can be missing (Node, the unit tests), switched off, full, or hold something written by hand or by an older
 * build. None of that may stop the game, so every call here is wrapped: reading gives null, writing gives false, and
 * the story simply starts from the morning.
 *
 * This file checks a save's shape only. Whether it fits the script (steps that exist, chapters in order) is the
 * engine's to judge, since only the engine holds the script.
 */

/** As much of `Storage` as a save needs, so a test can hand in a plain object. */
export type SaveStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The page's own storage, or null where there is none or it may not be touched. */
function pageStorage(): SaveStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 0x3fffffff;

const isErrandId = (value: unknown): value is ErrandId =>
  typeof value === "string" && (ERRAND_IDS as readonly string[]).includes(value);

/**
 * Reads a save out of whatever was stored. Null for anything that is not a well-formed version 1 save.
 * - Errand ids this build does not know are dropped (from `done`, `steps` and `active`), so a save from a build with
 *   an extra errand still loads.
 * - A step or mask that is not a whole number of sensible size makes the whole save bad: it was not written by us.
 * - `done` comes back in stamp-card order without repeats, and `encore` is always a boolean.
 */
export function parseSave(value: unknown): ErrandSave | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.v !== 1 || !Array.isArray(raw.done) || typeof raw.escaped !== "boolean") return null;
  if (raw.encore !== undefined && typeof raw.encore !== "boolean") return null;
  if (raw.active !== null && typeof raw.active !== "string") return null;
  if (typeof raw.steps !== "object" || raw.steps === null || Array.isArray(raw.steps)) return null;

  const stamped = new Set<unknown>(raw.done);
  const done = ERRAND_IDS.filter((id) => stamped.has(id));
  const steps: ErrandSave["steps"] = {};
  for (const [id, entry] of Object.entries(raw.steps as Record<string, unknown>)) {
    if (!isErrandId(id)) continue;
    if (typeof entry !== "object" || entry === null) return null;
    const { step, mask } = entry as Record<string, unknown>;
    if (!isCount(step) || !isCount(mask)) return null;
    steps[id] = { step, mask };
  }
  return { v: 1, done, active: isErrandId(raw.active) ? raw.active : null, steps, escaped: raw.escaped, encore: raw.encore === true };
}

/** The stored save, or null when there is none, it cannot be read, or it is not a save. */
export function loadSave(storage: SaveStorage | null = pageStorage()): ErrandSave | null {
  try {
    const text = storage?.getItem(SAVE_KEY);
    return typeof text === "string" ? parseSave(JSON.parse(text)) : null;
  } catch {
    return null;
  }
}

/** Keeps a save. False when it could not be kept (no storage, storage full or refused); the game goes on regardless. */
export function storeSave(save: ErrandSave, storage: SaveStorage | null = pageStorage()): boolean {
  try {
    if (!storage) return false;
    storage.setItem(SAVE_KEY, JSON.stringify(save));
    return true;
  } catch {
    return false;
  }
}

/** Forgets the save. */
export function clearSave(storage: SaveStorage | null = pageStorage()): void {
  try {
    storage?.removeItem(SAVE_KEY);
  } catch { /* Storage can be disabled. */ }
}
