import type { MarkerState } from "../../courier/CourierController";

/**
 * Paints the arrow that points at an errand's place when the place is off the screen.
 *
 * The scene calls this every frame with the element the errand screen drew (ErrandHud's `marker` ref), so nothing goes
 * through React. Each value is written to the page only when it differs from the one written last.
 */

/** What was last written to an element. */
type Painted = { shown: boolean | null; left: string; top: string; turn: string; label: string; flip: boolean | null };
const painted = new WeakMap<HTMLElement, Painted>();

/** Keeps a percentage inside the screen's edge, as the old marker did; anything non-finite reads as the middle. */
const inside = (value: number): number => Number.isFinite(value) ? Math.min(96, Math.max(4, value)) : 50;

/**
 * Shows the arrow at the screen's edge, turned towards the place and labelled with the distance in whole metres, but
 * only while the place is off the screen. On screen the place has its own marker in the town, so the arrow is hidden;
 * `null` hides it too.
 *
 * `element` is the arrow's box: its first child is the arrow, its last the distance label.
 */
export function paintErrandMarker(element: HTMLElement | null, marker: MarkerState | null): void {
  if (!element) return;
  let last = painted.get(element);
  if (!last) {
    last = { shown: null, left: "", top: "", turn: "", label: "", flip: null };
    painted.set(element, last);
  }
  const show = marker !== null && marker.visible && marker.offscreen;
  if (last.shown !== show) {
    element.hidden = !show;
    last.shown = show;
  }
  if (!marker || !show) return;

  const y = inside(marker.y);
  const left = `${Math.round(inside(marker.x) * 10) / 10}%`;
  const top = `${Math.round(y * 10) / 10}%`;
  if (last.left !== left) { element.style.left = left; last.left = left; }
  if (last.top !== top) { element.style.top = top; last.top = top; }
  // Near the bottom edge the label goes above the arrow, where there is room for it.
  const flip = y > 90;
  if (last.flip !== flip) { element.classList.toggle("flip", flip); last.flip = flip; }

  const turn = `rotate(${Number.isFinite(marker.bearing) ? Math.round(marker.bearing) : 0}deg)`;
  if (last.turn !== turn) {
    const arrow = element.firstElementChild as HTMLElement | null;
    if (arrow) arrow.style.transform = turn;
    last.turn = turn;
  }
  const label = `${Number.isFinite(marker.distance) ? Math.max(0, Math.round(marker.distance)) : 0} m`;
  if (last.label !== label) {
    const text = element.lastElementChild;
    if (text) text.textContent = label;
    last.label = label;
  }
}
