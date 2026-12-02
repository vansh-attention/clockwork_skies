import { describe, expect, it } from "vitest";
import type { MarkerState } from "../../courier/CourierController";
import { paintErrandMarker } from "./marker";

/**
 * A stand-in for the arrow's element (the tests run without a page): it keeps what is written to it and counts every
 * write, so "written only when it changes" can be checked.
 */
function fakeArrow() {
  const writes: string[] = [];
  const styleOf = (name: string) => new Proxy({} as Record<string, string>, {
    set(target, key, value: string) {
      writes.push(`${name}.${String(key)}=${value}`);
      target[String(key)] = value;
      return true;
    },
  });
  const classes = new Set<string>();
  let hidden = true;
  let text = "";
  const arrow = { style: styleOf("arrow") };
  const label = {
    get textContent() { return text; },
    set textContent(value: string) { writes.push(`label=${value}`); text = value; },
  };
  const box = {
    get hidden() { return hidden; },
    set hidden(value: boolean) { writes.push(`hidden=${value}`); hidden = value; },
    style: styleOf("box"),
    classList: {
      toggle(name: string, on: boolean) {
        writes.push(`class.${name}=${on}`);
        if (on) classes.add(name); else classes.delete(name);
        return on;
      },
    },
    firstElementChild: arrow,
    lastElementChild: label,
  };
  return { element: box as unknown as HTMLElement, box, arrow, label, classes, writes };
}

const marker = (patch: Partial<MarkerState> = {}): MarkerState => ({ visible: true, x: 96, y: 40, offscreen: true, bearing: 90, distance: 128.4, ...patch });

describe("paintErrandMarker", () => {
  it("does nothing without an element", () => {
    expect(() => paintErrandMarker(null, marker())).not.toThrow();
    expect(() => paintErrandMarker(null, null)).not.toThrow();
  });

  it("shows the arrow at the edge, turned to the bearing, with the distance in whole metres", () => {
    const fake = fakeArrow();
    paintErrandMarker(fake.element, marker());
    expect(fake.box.hidden).toBe(false);
    expect(fake.box.style.left).toBe("96%");
    expect(fake.box.style.top).toBe("40%");
    expect(fake.arrow.style.transform).toBe("rotate(90deg)");
    expect(fake.label.textContent).toBe("128 m");
    expect(fake.classes.has("flip")).toBe(false);
  });

  it("hides the arrow when there is no place, when the place is on screen, and when it is not to be shown", () => {
    for (const state of [null, marker({ offscreen: false }), marker({ visible: false })]) {
      const fake = fakeArrow();
      paintErrandMarker(fake.element, marker());
      expect(fake.box.hidden).toBe(false);
      paintErrandMarker(fake.element, state);
      expect(fake.box.hidden).toBe(true);
    }
  });

  it("keeps a hidden arrow hidden, and writes nothing else to it", () => {
    const fake = fakeArrow();
    paintErrandMarker(fake.element, null);
    paintErrandMarker(fake.element, marker({ offscreen: false, x: 20, y: 30, distance: 5 }));
    expect(fake.box.hidden).toBe(true);
    expect(fake.writes).toEqual(["hidden=true"]);
  });

  it("clamps the position inside the screen and reads anything non-finite as the middle, straight up and no distance", () => {
    const far = fakeArrow();
    paintErrandMarker(far.element, marker({ x: 150, y: -20 }));
    expect(far.box.style.left).toBe("96%");
    expect(far.box.style.top).toBe("4%");
    const broken = fakeArrow();
    paintErrandMarker(broken.element, marker({ x: Number.NaN, y: Infinity, bearing: Number.NaN, distance: Number.NaN }));
    expect(broken.box.style.left).toBe("50%");
    expect(broken.box.style.top).toBe("50%");
    expect(broken.arrow.style.transform).toBe("rotate(0deg)");
    expect(broken.label.textContent).toBe("0 m");
    const behind = fakeArrow();
    paintErrandMarker(behind.element, marker({ distance: -3 }));
    expect(behind.label.textContent).toBe("0 m");
  });

  it("puts the label above the arrow near the bottom edge, and back below it higher up", () => {
    const fake = fakeArrow();
    paintErrandMarker(fake.element, marker({ y: 95 }));
    expect(fake.classes.has("flip")).toBe(true);
    paintErrandMarker(fake.element, marker({ y: 60 }));
    expect(fake.classes.has("flip")).toBe(false);
  });

  it("writes only what has changed from one frame to the next", () => {
    const fake = fakeArrow();
    paintErrandMarker(fake.element, marker());
    expect(fake.writes.length).toBeGreaterThan(0);
    fake.writes.length = 0;

    // The same frame again: nothing.
    paintErrandMarker(fake.element, marker());
    expect(fake.writes).toEqual([]);
    // A change too small to show (the same whole metre, the same whole degree): still nothing.
    paintErrandMarker(fake.element, marker({ distance: 128.2, bearing: 90.3 }));
    expect(fake.writes).toEqual([]);

    // One thing at a time.
    paintErrandMarker(fake.element, marker({ distance: 127.4 }));
    expect(fake.writes).toEqual(["label=127 m"]);
    fake.writes.length = 0;
    paintErrandMarker(fake.element, marker({ distance: 127.4, bearing: 45 }));
    expect(fake.writes).toEqual(["arrow.transform=rotate(45deg)"]);
    fake.writes.length = 0;
    paintErrandMarker(fake.element, marker({ distance: 127.4, bearing: 45, y: 41 }));
    expect(fake.writes).toEqual(["box.top=41%"]);
  });

  it("shows the arrow again where it left off", () => {
    const fake = fakeArrow();
    paintErrandMarker(fake.element, marker());
    paintErrandMarker(fake.element, null);
    fake.writes.length = 0;
    paintErrandMarker(fake.element, marker());
    expect(fake.writes).toEqual(["hidden=false"]);
    expect(fake.label.textContent).toBe("128 m");
  });

  it("keeps each element's last frame apart", () => {
    const one = fakeArrow();
    const two = fakeArrow();
    paintErrandMarker(one.element, marker({ distance: 10 }));
    paintErrandMarker(two.element, marker({ distance: 10 }));
    expect(two.label.textContent).toBe("10 m");
    expect(two.box.hidden).toBe(false);
  });
});
