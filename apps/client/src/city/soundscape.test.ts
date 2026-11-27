import { describe, expect, it } from "vitest";
import { createLondonPlan } from "./londonPlan";
import { BANDSTAND, fit, footfalls, groundAt, hear, LANDMARK_ZONE, mixFor, SEA_ZONE, zoneLevels, type Listener } from "./soundscape";

const plan = createLondonPlan();
const site = (district: number) => plan.sites.find((item) => item.district === district)!;
const listener = (over: Partial<Listener>): Listener => ({ mode: "play", x: 0, z: 0, rightX: 1, rightZ: 0, closeness: 1, ...over });

describe("fit", () => {
  it("carries one range to another and holds at the ends", () => {
    expect(fit(5, 0, 10, 0, 1)).toBe(0.5);
    expect(fit(-3, 0, 10, 0, 1)).toBe(0);
    expect(fit(30, 0, 10, 0, 1)).toBe(1);
    expect(fit(2, 10, 0, 0, 1)).toBeCloseTo(0.8);
  });
});

describe("where each place is heard", () => {
  it("gives a landmark its own bed, full at the landmark and gone a zone's radius away", () => {
    const park = site(0), market = site(6), works = site(3), cathedral = site(1);
    expect(zoneLevels(park.x, park.z, plan).garden).toBe(1);
    expect(zoneLevels(market.x, market.z, plan)).toMatchObject({ market: 1, works: 0, bells: 0 });
    expect(zoneLevels(works.x, works.z, plan).works).toBe(1);
    expect(zoneLevels(cathedral.x, cathedral.z, plan).bells).toBe(1);
    expect(zoneLevels(market.x + LANDMARK_ZONE.radius, market.z, plan).market).toBe(0);
    const edge = zoneLevels(market.x + LANDMARK_ZONE.radius - LANDMARK_ZONE.margin / 2, market.z, plan).market;
    expect(edge).toBeGreaterThan(0.4);
    expect(edge).toBeLessThan(0.6);
  });

  it("hears the river on its banks and the sea at the shore, and neither in the middle of the town", () => {
    const bank = plan.river.points[3]!;
    expect(zoneLevels(bank.x, bank.z, plan).river).toBe(1);
    expect(zoneLevels(0, -100, plan).river).toBe(0);
    expect(zoneLevels(0, 0, plan).sea).toBe(0);
    expect(zoneLevels(0, -SEA_ZONE.shore, plan).sea).toBe(1);
  });

  it("clears the last frame's levels when a result is reused", () => {
    const out = zoneLevels(site(6).x, site(6).z, plan);
    expect(zoneLevels(0, -100, plan, out).market).toBe(0);
  });
});

describe("what is underfoot", () => {
  it("is a deck on a bridge, lawn in a garden square and stone elsewhere", () => {
    const bridge = plan.bridges[1]!;
    expect(groundAt(bridge.x, bridge.z, plan)).toBe("deck");
    expect(groundAt(site(0).x, site(0).z, plan)).toBe("grass");
    expect(groundAt(0, 0, plan)).toBe("stone");
  });
});

describe("footfalls", () => {
  it("counts a foot each time the stride passes 0 or one half", () => {
    expect(footfalls(0.45, 0.55)).toBe(1);
    expect(footfalls(0.95, 0.05)).toBe(1);
    expect(footfalls(0.1, 0.2)).toBe(0);
    expect(footfalls(0.3, 0.3)).toBe(0);
  });

  it("does not take a reset, a step backwards or the first reading for a step", () => {
    expect(footfalls(0.2, 0.1)).toBe(0);
    expect(footfalls(0.1, 0.9)).toBe(0);
    expect(footfalls(NaN, 0.5)).toBe(0);
  });

  it("makes two steps a stride however finely the stride is read", () => {
    let feet = 0, previous = 0.02;
    for (let i = 1; i <= 400; i += 1) {
      const phase = (0.02 + i * 0.0125) % 1;
      feet += footfalls(previous, phase);
      previous = phase;
    }
    expect(feet).toBe(10);
  });
});

describe("hearing a place in the world", () => {
  it("is full close by, silent far off and falls in a straight line between", () => {
    const at = listener({});
    expect(hear(at, 0, 3, 5, 30).gain).toBe(1);
    expect(hear(at, 0, 17.5, 5, 30).gain).toBeCloseTo(0.5);
    expect(hear(at, 0, 40, 5, 30).gain).toBe(0);
  });

  it("puts a source on the side it is on, and one straight ahead in the middle", () => {
    const at = listener({});
    expect(hear(at, 20, 0, 5, 30).pan).toBeGreaterThan(0.5);
    expect(hear(at, -20, 0, 5, 30).pan).toBeLessThan(-0.5);
    expect(hear(at, 0, -20, 5, 30).pan).toBeCloseTo(0);
    expect(hear(at, 0, 0, 5, 30).pan).toBe(0);
  });
});

describe("the mix", () => {
  it("keeps the air going everywhere and sets the music back while walking", () => {
    const street = mixFor(listener({}), plan);
    expect(street.air).toBeGreaterThan(0.5);
    expect(street.music).toBeLessThan(mixFor(listener({ mode: "title", closeness: 0 }), plan).music);
  });

  it("from high above hears the sea and little of the streets", () => {
    const market = site(6);
    const above = mixFor(listener({ mode: "explore", x: market.x, z: market.z, closeness: 0 }), plan);
    const below = mixFor(listener({ x: market.x, z: market.z }), plan);
    expect(below.market).toBe(1);
    expect(above.market).toBeLessThan(0.5);
    expect(above.sea).toBeGreaterThan(0.5);
    expect(below.sea).toBe(0);
    expect(above.air).toBeGreaterThan(below.air);
  });

  it("plays the bandstand's tune only near the bandstand, and only from the street", () => {
    const stand = site(BANDSTAND.district);
    expect(mixFor(listener({ x: stand.x, z: stand.z }), plan).band.gain).toBe(1);
    expect(mixFor(listener({ x: stand.x + BANDSTAND.max, z: stand.z }), plan).band.gain).toBe(0);
    expect(mixFor(listener({ mode: "explore", x: stand.x, z: stand.z, closeness: 0 }), plan).band.gain).toBe(0);
  });
});
