import type { FlightInputLike } from "../courier/CourierController";
import type { FlightInput } from "../courier/skyFlight";

/**
 * Drag to steer, for the flight on a phone: a finger put down anywhere and dragged sideways banks her, up and down
 * tips the nose a little. There is no stick to find: the place the finger went down is the centre.
 *
 * It only listens and remembers; `withTouchSteer` lays it over the ordinary flight controls, so a finger on the glass
 * flies her and everything else (keys, mouse, pad) works as before when no finger is down.
 */
export type TouchSteer = {
  /** What the finger asks for while it is down; null when no finger is. The object is replaced, never changed. */
  latest(): Readonly<FlightInput> | null;
  /** Stop listening and forget any finger. Safe to call twice. */
  dispose(): void;
};

/** Anything pointer events can be heard on: the canvas, the window, or a stand-in in a test. */
export type TouchSteerTarget = {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
  /** An element's own style, when the target is one (see createTouchSteer). */
  style?: { touchAction: string };
};

export const TOUCH_STEER = {
  /** Pixels of sideways drag for a full bank; the same drag up or down gives the gentle pitch below. */
  range: 90,
  /** The most the nose is asked to tip (aimY), of a full stick's 1. */
  pitch: 0.5,
} as const;

/** The parts of a pointer event this reads. */
type Pointer = { pointerType?: unknown; pointerId?: unknown; clientX?: unknown; clientY?: unknown; isPrimary?: unknown };

const EVENTS = ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const;
const clamp = (value: number) => Math.min(1, Math.max(-1, value));
const finite = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/**
 * Listen for a finger on `target`. Only touches count (a mouse or a pen is the ordinary controls' business), and only
 * the first finger down: a second one is ignored until the first lifts.
 *
 * Dragging right banks right (aimX up to 1 over TOUCH_STEER.range pixels). Dragging up brings the nose up, as moving
 * the mouse up the screen does (aimY down to −TOUCH_STEER.pitch).
 *
 * A browser takes a drag on the glass for a scroll and takes the touch away after a few pixels unless the element
 * says otherwise. So while this listens, a target that is an element (it has a `style`) is given `touch-action: none`;
 * `dispose` puts back what was there. A target without one (the window) must be seen to by the caller.
 */
export function createTouchSteer(target: TouchSteerTarget): TouchSteer {
  let finger: { id: number; x: number; y: number } | null = null;
  let current: Readonly<FlightInput> | null = null;
  let disposed = false;
  const style = target.style ?? null;
  const touchActionBefore = style ? style.touchAction : "";
  if (style) style.touchAction = "none";

  const listener = (event: Event): void => {
    const pointer = event as Pointer;
    if (pointer.pointerType !== "touch") return;
    const id = finite(pointer.pointerId) ?? 0;
    if (event.type === "pointerdown") {
      const x = finite(pointer.clientX), y = finite(pointer.clientY);
      if (x === null || y === null) return;
      // A second finger is ignored. But only one touch at a time is the primary one, so a new primary touch while a
      // finger is remembered means that finger's lift was never heard: forget it, or the controls would stay wedged.
      if (finger && pointer.isPrimary !== true) return;
      finger = { id, x, y };
      current = { aimX: 0, aimY: 0, throttle: 0, fineRoll: 0, boost: false };
      return;
    }
    if (!finger || finger.id !== id) return;
    if (event.type === "pointermove") {
      const x = finite(pointer.clientX), y = finite(pointer.clientY);
      if (x === null || y === null) return;
      current = {
        aimX: clamp((x - finger.x) / TOUCH_STEER.range),
        aimY: clamp((y - finger.y) / TOUCH_STEER.range) * TOUCH_STEER.pitch,
        throttle: 0, fineRoll: 0, boost: false,
      };
      return;
    }
    // pointerup or pointercancel: the finger has gone.
    finger = null;
    current = null;
  };

  for (const type of EVENTS) target.addEventListener(type, listener);
  return {
    latest: () => current,
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const type of EVENTS) target.removeEventListener(type, listener);
      if (style) style.touchAction = touchActionBefore;
      finger = null;
      current = null;
    },
  };
}

/**
 * The flight controls with drag-to-steer laid over them: the finger's input while one is down, `base`'s otherwise.
 * Turning the controls on and off is passed straight through to `base`.
 */
export function withTouchSteer(base: FlightInputLike, touch: TouchSteer): FlightInputLike {
  return {
    enable: () => base.enable(),
    disable: () => base.disable(),
    latest: () => touch.latest() ?? base.latest(),
  };
}
