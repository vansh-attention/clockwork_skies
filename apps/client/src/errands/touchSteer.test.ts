import { describe, expect, it, vi } from "vitest";
import type { FlightInputLike } from "../courier/CourierController";
import type { FlightInput } from "../courier/skyFlight";
import { TOUCH_STEER, createTouchSteer, withTouchSteer, type TouchSteerTarget } from "./touchSteer";

/** A stand-in for the canvas: remembers its listeners and hands them plain objects for events. */
function fakeTarget() {
  const listeners = new Map<string, Set<(event: Event) => void>>();
  const target: TouchSteerTarget = {
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
  };
  const send = (type: string, fields: { pointerType?: string; pointerId?: number; clientX?: number; clientY?: number; isPrimary?: boolean } = {}) => {
    const event = { type, pointerType: "touch", pointerId: 1, clientX: 0, clientY: 0, ...fields } as unknown as Event;
    for (const listener of [...(listeners.get(type) ?? [])]) listener(event);
  };
  const count = () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0);
  return { target, send, count };
}

const NEUTRAL: FlightInput = { aimX: 0, aimY: 0, throttle: 0, fineRoll: 0, boost: false };

describe("createTouchSteer", () => {
  it("has nothing to say until a finger goes down, and is centred where it does", () => {
    const { target, send } = fakeTarget();
    const touch = createTouchSteer(target);
    expect(touch.latest()).toBeNull();
    send("pointermove", { clientX: 300, clientY: 300 });
    expect(touch.latest()).toBeNull();
    send("pointerdown", { clientX: 200, clientY: 400 });
    expect(touch.latest()).toEqual(NEUTRAL);
  });

  it("banks with a sideways drag: a full bank over the range, held there beyond it", () => {
    const { target, send } = fakeTarget();
    const touch = createTouchSteer(target);
    send("pointerdown", { clientX: 200, clientY: 400 });
    send("pointermove", { clientX: 200 + TOUCH_STEER.range / 2, clientY: 400 });
    expect(touch.latest()!.aimX).toBeCloseTo(0.5, 6);
    expect(touch.latest()!.aimY).toBe(0);
    send("pointermove", { clientX: 200 - TOUCH_STEER.range, clientY: 400 });
    expect(touch.latest()!.aimX).toBe(-1);
    send("pointermove", { clientX: 200 + TOUCH_STEER.range * 4, clientY: 400 });
    expect(touch.latest()!.aimX).toBe(1);
  });

  it("pitches gently: up the screen brings the nose up, and never by more than the small range", () => {
    const { target, send } = fakeTarget();
    const touch = createTouchSteer(target);
    send("pointerdown", { clientX: 200, clientY: 400 });
    send("pointermove", { clientX: 200, clientY: 400 - TOUCH_STEER.range / 2 });
    expect(touch.latest()!.aimY).toBeCloseTo(-TOUCH_STEER.pitch / 2, 6);
    expect(touch.latest()!.aimX).toBe(0);
    send("pointermove", { clientX: 200, clientY: 400 - TOUCH_STEER.range * 3 });
    expect(touch.latest()!.aimY).toBe(-TOUCH_STEER.pitch);
    send("pointermove", { clientX: 200, clientY: 400 + TOUCH_STEER.range * 3 });
    expect(touch.latest()!.aimY).toBe(TOUCH_STEER.pitch);
    expect(TOUCH_STEER.pitch).toBeLessThan(1);
  });

  it("never asks for throttle, roll or boost", () => {
    const { target, send } = fakeTarget();
    const touch = createTouchSteer(target);
    send("pointerdown", { clientX: 0, clientY: 0 });
    send("pointermove", { clientX: 500, clientY: -500 });
    expect(touch.latest()).toMatchObject({ throttle: 0, fineRoll: 0, boost: false });
  });

  it("goes back to nothing when the finger lifts or the touch is cancelled", () => {
    const { target, send } = fakeTarget();
    const touch = createTouchSteer(target);
    send("pointerdown", { clientX: 10, clientY: 10 });
    send("pointermove", { clientX: 60, clientY: 10 });
    send("pointerup", { clientX: 60, clientY: 10 });
    expect(touch.latest()).toBeNull();
    // A move with no finger down (a late event) changes nothing.
    send("pointermove", { clientX: 90, clientY: 10 });
    expect(touch.latest()).toBeNull();
    send("pointerdown", { clientX: 10, clientY: 10 });
    send("pointermove", { clientX: 60, clientY: 10 });
    send("pointercancel");
    expect(touch.latest()).toBeNull();
  });

  it("starts from a new centre each time a finger goes down", () => {
    const { target, send } = fakeTarget();
    const touch = createTouchSteer(target);
    send("pointerdown", { clientX: 100, clientY: 100 });
    send("pointermove", { clientX: 190, clientY: 100 });
    send("pointerup");
    send("pointerdown", { clientX: 190, clientY: 100 });
    expect(touch.latest()).toEqual(NEUTRAL);
    send("pointermove", { clientX: 190 - TOUCH_STEER.range / 2, clientY: 100 });
    expect(touch.latest()!.aimX).toBeCloseTo(-0.5, 6);
  });

  it("only follows a finger: a mouse or a pen is left to the ordinary controls", () => {
    const { target, send } = fakeTarget();
    const touch = createTouchSteer(target);
    send("pointerdown", { pointerType: "mouse", clientX: 10, clientY: 10 });
    send("pointermove", { pointerType: "mouse", clientX: 90, clientY: 10 });
    expect(touch.latest()).toBeNull();
    send("pointerdown", { pointerType: "pen", clientX: 10, clientY: 10 });
    expect(touch.latest()).toBeNull();
  });

  it("follows the first finger only: a second one neither steers nor lets go", () => {
    const { target, send } = fakeTarget();
    const touch = createTouchSteer(target);
    send("pointerdown", { pointerId: 7, clientX: 100, clientY: 100 });
    send("pointerdown", { pointerId: 8, clientX: 400, clientY: 400 });
    send("pointermove", { pointerId: 8, clientX: 480, clientY: 400 });
    expect(touch.latest()).toEqual(NEUTRAL);
    send("pointermove", { pointerId: 7, clientX: 100 + TOUCH_STEER.range, clientY: 100 });
    expect(touch.latest()!.aimX).toBe(1);
    send("pointerup", { pointerId: 8 });
    expect(touch.latest()!.aimX).toBe(1);
    send("pointerup", { pointerId: 7 });
    expect(touch.latest()).toBeNull();
  });

  it("is not wedged by a lift it never heard: a new first finger takes over", () => {
    const { target, send } = fakeTarget();
    const touch = createTouchSteer(target);
    send("pointerdown", { pointerId: 3, isPrimary: true, clientX: 100, clientY: 100 });
    send("pointermove", { pointerId: 3, isPrimary: true, clientX: 190, clientY: 100 });
    expect(touch.latest()!.aimX).toBe(1);
    // No pointerup for finger 3 ever arrives. The next touch is the only one on the glass, so it is the primary one.
    send("pointerdown", { pointerId: 4, isPrimary: true, clientX: 300, clientY: 300 });
    expect(touch.latest()).toEqual(NEUTRAL);
    send("pointermove", { pointerId: 4, isPrimary: true, clientX: 300 - TOUCH_STEER.range / 2, clientY: 300 });
    expect(touch.latest()!.aimX).toBeCloseTo(-0.5, 6);
    send("pointerup", { pointerId: 4, isPrimary: true });
    expect(touch.latest()).toBeNull();
  });

  it("stops the browser taking a drag for a scroll while it listens, and puts the element back as it was", () => {
    const { target } = fakeTarget();
    const canvas = { ...target, style: { touchAction: "manipulation" } };
    const touch = createTouchSteer(canvas);
    expect(canvas.style.touchAction).toBe("none");
    touch.dispose();
    expect(canvas.style.touchAction).toBe("manipulation");
    // A second dispose does not write again.
    canvas.style.touchAction = "pan-y";
    touch.dispose();
    expect(canvas.style.touchAction).toBe("pan-y");
  });

  it("replaces its answer rather than changing it, and gives the same one until the finger moves", () => {
    const { target, send } = fakeTarget();
    const touch = createTouchSteer(target);
    send("pointerdown", { clientX: 0, clientY: 0 });
    send("pointermove", { clientX: 45, clientY: 0 });
    const first = touch.latest()!;
    expect(touch.latest()).toBe(first);
    send("pointermove", { clientX: 90, clientY: 0 });
    expect(first.aimX).toBeCloseTo(0.5, 6);
    expect(touch.latest()!.aimX).toBe(1);
  });

  it("ignores an event whose position is not a number", () => {
    const { target, send } = fakeTarget();
    const touch = createTouchSteer(target);
    send("pointerdown", { clientX: Number.NaN, clientY: 0 });
    expect(touch.latest()).toBeNull();
    send("pointerdown", { clientX: 0, clientY: 0 });
    send("pointermove", { clientX: 45, clientY: 0 });
    send("pointermove", { clientX: Number.POSITIVE_INFINITY, clientY: 0 });
    expect(touch.latest()!.aimX).toBeCloseTo(0.5, 6);
  });

  it("stops listening when disposed, and forgets the finger", () => {
    const { target, send, count } = fakeTarget();
    const touch = createTouchSteer(target);
    expect(count()).toBe(4);
    send("pointerdown", { clientX: 0, clientY: 0 });
    send("pointermove", { clientX: 90, clientY: 0 });
    touch.dispose();
    expect(count()).toBe(0);
    expect(touch.latest()).toBeNull();
    send("pointerdown", { clientX: 0, clientY: 0 });
    expect(touch.latest()).toBeNull();
    expect(() => touch.dispose()).not.toThrow();
  });

  it("can be given the real canvas or the window (checked by the compiler)", () => {
    const accepts = (target: TouchSteerTarget) => target;
    const check = (canvas: HTMLCanvasElement, win: Window) => [accepts(canvas), accepts(win)];
    expect(typeof check).toBe("function");
  });
});

describe("withTouchSteer", () => {
  const keys: FlightInput = { aimX: -0.3, aimY: 0.2, throttle: 1, fineRoll: -1, boost: true };

  it("gives the finger's input while one is down and the base input otherwise", () => {
    const { target, send } = fakeTarget();
    const touch = createTouchSteer(target);
    const base: FlightInputLike = { enable: vi.fn(), disable: vi.fn(), latest: () => keys };
    const controls = withTouchSteer(base, touch);
    expect(controls.latest()).toBe(keys);
    send("pointerdown", { clientX: 0, clientY: 0 });
    send("pointermove", { clientX: TOUCH_STEER.range, clientY: 0 });
    expect(controls.latest()).toEqual({ aimX: 1, aimY: 0, throttle: 0, fineRoll: 0, boost: false });
    send("pointerup");
    expect(controls.latest()).toBe(keys);
  });

  it("passes enable and disable through to the base", () => {
    const { target } = fakeTarget();
    const base = { enable: vi.fn(), disable: vi.fn(), latest: () => keys };
    const controls = withTouchSteer(base, createTouchSteer(target));
    controls.enable();
    expect(base.enable).toHaveBeenCalledTimes(1);
    expect(base.disable).not.toHaveBeenCalled();
    controls.disable();
    controls.disable();
    expect(base.disable).toHaveBeenCalledTimes(2);
  });
});
