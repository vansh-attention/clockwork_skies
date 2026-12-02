import { useEffect, useState } from "react";
import type { ErrandSnapshot } from "../types";

/**
 * Small things the parts of the errand screen share: where the keys go, what else has the screen, how an objective is
 * worded, and how long a passing moment stays up.
 */

/**
 * A mouse press on a button of the errand screen must not take keyboard focus from the town, or E, Space and the walk
 * keys would go to the button instead of the courier. The click still fires; Tab still reaches the buttons. (The same
 * as `keepTownFocus` in CourierHud.tsx, repeated here so the errand screen does not import the HUD that draws it.)
 */
export const keepTownFocus = (event: { preventDefault(): void }): void => event.preventDefault();

/** Hands the keys back to the town: its canvas reads the walk and flight keys only while it has focus. */
export function focusTown(): void {
  if (typeof document === "undefined") return;
  document.querySelector<HTMLElement>(".game-canvas canvas")?.focus();
}

type Pressed = { tagName?: unknown; isContentEditable?: unknown } | null;
const tagOf = (target: unknown): string => {
  const tag = (target as Pressed)?.tagName;
  return typeof tag === "string" ? tag.toUpperCase() : "";
};

/** Whether a key press landed in something being typed into. */
export function isTyping(target: unknown): boolean {
  return (target as Pressed)?.isContentEditable === true || /^(INPUT|SELECT|TEXTAREA)$/.test(tagOf(target));
}

/** Whether a key press landed on something Enter already works: a button, a link, a field. */
export function ownsEnter(target: unknown): boolean {
  return isTyping(target) || /^(BUTTON|A|SUMMARY)$/.test(tagOf(target));
}

type KeyPress = { key: string; repeat?: boolean; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; target?: unknown };

/** Whether a key press is a plain press of `letter` (either case): not held down, not a shortcut, not typed into a field. */
export function isPlainKey(event: KeyPress, letter: string): boolean {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || isTyping(event.target)) return false;
  return event.key.toLowerCase() === letter.toLowerCase();
}

/** Whether something else has the screen: a dialog (the map, the guide, the stamp card) or a scene card. */
export function screenTaken(): boolean {
  if (typeof document === "undefined") return false;
  return document.querySelector('[role="dialog"], .errand-scene') !== null;
}

type Active = NonNullable<ErrandSnapshot["active"]>;

/**
 * An objective as the chip prints it: its words, and its count ("(2/5)") where the step is a counted one. The engine
 * may hand the label over with the count already on its end or without it; either way it is shown once.
 */
export function objectiveParts(active: Pick<Active, "label" | "count">): { words: string; count: string | null } {
  if (!active.count) return { words: active.label, count: null };
  const tail = /\s*\(\s*\d+\s*\/\s*\d+\s*\)\s*$/.exec(active.label);
  return { words: tail ? active.label.slice(0, tail.index) : active.label, count: `(${active.count[0]}/${active.count[1]})` };
}

/** The objective as one line of text. */
export function objectiveLine(active: Pick<Active, "label" | "count">): string {
  const { words, count } = objectiveParts(active);
  return count ? `${words} ${count}` : words;
}

/**
 * Whether a passing moment is still up. A moment is known by its `seq`: each new number starts the wait again, and
 * `ms` later it is over. With `fromStart` false, the number the screen was first drawn with counts as already over
 * (a stamp that landed before the screen was there does not thump again).
 *
 * When the moment goes (`seq` null) it is forgotten, so a day that is started again, and counts from one again, is not
 * mistaken for the moments already seen.
 */
export function usePassing(seq: number | null, ms: number, fromStart = true): boolean {
  const [spent, setSpent] = useState<number | null>(fromStart ? null : seq);
  useEffect(() => {
    if (seq === null) { setSpent(null); return; }
    if (seq === spent) return;
    const timer = setTimeout(() => setSpent(seq), ms);
    return () => clearTimeout(timer);
  }, [seq, spent, ms]);
  return seq !== null && seq !== spent;
}

/**
 * Keeps a value on the screen for `ms` after it has gone, so it can be seen leaving. `shown` is the value, or the
 * last one while `leaving`.
 */
export function useLeaving(value: string | null, ms: number): { shown: string | null; leaving: boolean } {
  const [kept, setKept] = useState(value);
  useEffect(() => {
    if (value !== null) { setKept(value); return; }
    const timer = setTimeout(() => setKept(null), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return { shown: value ?? kept, leaving: value === null && kept !== null };
}
