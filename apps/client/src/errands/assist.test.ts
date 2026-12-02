import { MATCH_RULES, type Vec3 } from "@clockwork/shared";
import { describe, expect, it } from "vitest";
import { createSkyPlane, stepSkyPlane, type FlightInput, type SkyPlane, type SkyWorld } from "../courier/skyFlight";
import { ASSIST, createFlightAssist, type FlightAssist, type FlightAssistOptions } from "./assist";
import { ESCAPE_RADIUS, SKY_EDGE, type FlightCourse } from "./types";

const STEP = 1 / 60;
const CRUISE = MATCH_RULES.aircraft.cruiseSpeed;

/** A sky built by hand in the shape of the real one: one low dome over the town, open sea all round. */
const DOME = { x: 0, y: 0, z: 0, radius: 133, top: 34, depth: 0 };
const sky: SkyWorld = { islands: [DOME], edgeRadius: SKY_EDGE, floor: 4, ceiling: 297 };
/** What the flight model makes of the dome: it reaches 4 beyond its radius and lifts her to 6 above its top. */
const REACH = DOME.radius + 4;
const LIFT = DOME.y + DOME.top + 6;
/** The height the hands-off circuit is flown at. */
const CIRCUIT_HEIGHT = LIFT + ASSIST.circuitAbove;
/** Where the take-off hands her over: out past the river's mouth, heading on out to sea at cruise. */
const HANDOVER = { position: { x: 281, y: 34, z: 88 }, yaw: 1.69 };

const NEUTRAL: FlightInput = { aimX: 0, aimY: 0, throttle: 0, fineRoll: 0, boost: false };
const stick = (fields: Partial<FlightInput>): FlightInput => ({ ...NEUTRAL, ...fields });
const radiusOf = (plane: SkyPlane) => Math.hypot(plane.position.x, plane.position.z);
/** Compass bearing of the plane from the sky's centre, radians (0 north, a quarter turn east). */
const bearingOf = (plane: SkyPlane) => Math.atan2(plane.position.x, -plane.position.z);
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const at = (bearing: number, radius: number, height: number): Vec3 => ({ x: Math.sin(bearing) * radius, y: height, z: -Math.cos(bearing) * radius });

type Moment = { t: number; radius: number; height: number; bearing: number; yaw: number; speed: number; asked: FlightInput };
type Flown = { plane: SkyPlane; assist: FlightAssist; moments: Moment[]; bumps: number; contacts: number; turnedBack: number; passed: number | null; endMs: number };

/**
 * Fly as the controller does: ask the assist, then one fixed step, sixty times a second. `hands` is what the player
 * holds at each time; `passed` is when she first went beyond the story's edge.
 */
function fly(options: {
  seconds: number;
  from?: Vec3; yaw?: number; speed?: number;
  course?: FlightCourse | ((t: number) => FlightCourse);
  hands?: (t: number) => FlightInput;
  plane?: SkyPlane; assist?: FlightAssist; world?: SkyWorld; startMs?: number; assistOptions?: FlightAssistOptions;
}): Flown {
  const world = options.world ?? sky;
  const plane = options.plane ?? createSkyPlane(options.from ?? HANDOVER.position, options.yaw ?? HANDOVER.yaw);
  if (options.speed !== undefined) {
    plane.speed = options.speed;
    plane.throttle = (options.speed - MATCH_RULES.aircraft.minSpeed) / (MATCH_RULES.aircraft.maxSpeed - MATCH_RULES.aircraft.minSpeed);
  }
  const assist = options.assist ?? createFlightAssist(world, options.assistOptions);
  const startMs = options.startMs ?? 0;
  const flown: Flown = { plane, assist, moments: [], bumps: 0, contacts: 0, turnedBack: 0, passed: null, endMs: startMs };
  const steps = Math.round(options.seconds * 60);
  for (let i = 0; i < steps; i += 1) {
    const t = i * STEP;
    const course = typeof options.course === "function" ? options.course(t) : options.course ?? "auto";
    const asked = { ...assist.steer(plane, options.hands?.(t) ?? NEUTRAL, startMs + t * 1000, course) };
    const step = stepSkyPlane(plane, asked, STEP, world);
    if (step.bumped) flown.bumps += 1;
    if (step.contact) flown.contacts += 1;
    if (step.turningBack) flown.turnedBack += 1;
    const radius = radiusOf(plane);
    if (flown.passed === null && radius > ESCAPE_RADIUS) flown.passed = t + STEP;
    flown.moments.push({ t: t + STEP, radius, height: plane.position.y, bearing: bearingOf(plane), yaw: plane.yaw, speed: plane.speed, asked });
  }
  flown.endMs = startMs + steps * STEP * 1000;
  return flown;
}

const least = (moments: readonly Moment[], pick: (moment: Moment) => number) => moments.reduce((low, moment) => Math.min(low, pick(moment)), Infinity);
const most = (moments: readonly Moment[], pick: (moment: Moment) => number) => moments.reduce((high, moment) => Math.max(high, pick(moment)), -Infinity);
const untouched = (flown: Flown) => ({ bumps: flown.bumps, contacts: flown.contacts });
const CLEAN = { bumps: 0, contacts: 0 };

/** A small seeded generator, so a run that goes wrong can be flown again. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("the flight model the assist is written against", () => {
  // assist.ts keeps its own copies of four of skyFlight.ts's private numbers. These pin the model's behaviour to them.
  it("settles the nose at 0.55 radians for each unit of aim, and never past half a radian", () => {
    const gentle = createSkyPlane(at(1, 400, 100), 1);
    for (let i = 0; i < 600; i += 1) stepSkyPlane(gentle, stick({ aimY: -0.4 }), STEP, sky);
    expect(gentle.pitch).toBeCloseTo(0.4 * 0.55, 6);
    const hard = createSkyPlane(at(1, 400, 100), 1);
    for (let i = 0; i < 300; i += 1) stepSkyPlane(hard, stick({ aimY: 1 }), STEP, sky);
    expect(hard.pitch).toBeCloseTo(-0.5, 6);
    expect(hard.pitch).toBeGreaterThanOrEqual(-0.5);
  });

  it("treats a solid as 4 wider than its radius and lifts her to 6 above its top", () => {
    const inside = createSkyPlane(at(0, REACH - 0.5, LIFT - 0.5), Math.PI);
    expect(stepSkyPlane(inside, NEUTRAL, STEP, sky).contact).toBe(true);
    expect(inside.position.y).toBeCloseTo(LIFT + 0.01, 6);
    const beside = createSkyPlane(at(0, REACH + 2, LIFT - 0.5), Math.PI / 2);
    expect(stepSkyPlane(beside, NEUTRAL, STEP, sky).contact).toBe(false);
    const above = createSkyPlane(at(0, 50, LIFT + 0.5), 0);
    expect(stepSkyPlane(above, NEUTRAL, STEP, sky).contact).toBe(false);
  });

  it("turns her back by itself beyond the sky's edge: the thing the turn out to sea must never reach", () => {
    const far = createSkyPlane(at(2, SKY_EDGE + 5, 60), 2);
    expect(stepSkyPlane(far, NEUTRAL, STEP, sky).turningBack).toBe(true);
  });
});

describe("hands off from the hand-over", () => {
  const flown = fly({ seconds: 90 });
  const settled = flown.moments.filter((moment) => moment.t >= 25);

  it("never bumps, and never touches the floor or the ceiling", () => {
    expect(untouched(flown)).toEqual(CLEAN);
    expect(flown.turnedBack).toBe(0);
    expect(least(flown.moments, (moment) => moment.height)).toBeGreaterThan(sky.floor + 20);
    expect(most(flown.moments, (moment) => moment.height)).toBeLessThan(sky.ceiling - 100);
  });

  it("comes round long before the story's edge", () => {
    expect(flown.passed).toBeNull();
    expect(most(flown.moments, (moment) => moment.radius)).toBeLessThan(ESCAPE_RADIUS - 120);
  });

  it("settles into a band: the circuit's radius and a steady height", () => {
    expect(least(settled, (moment) => moment.radius)).toBeGreaterThan(ASSIST.circuitRadius - 3);
    expect(most(settled, (moment) => moment.radius)).toBeLessThan(ASSIST.circuitRadius + 3);
    expect(least(settled, (moment) => moment.height)).toBeGreaterThan(CIRCUIT_HEIGHT - 0.5);
    expect(most(settled, (moment) => moment.height)).toBeLessThan(CIRCUIT_HEIGHT + 0.5);
    // Clear of the town by the whole width of the sea between, and above anything the dome stands for.
    expect(ASSIST.circuitRadius).toBe(260);
    expect(CIRCUIT_HEIGHT).toBeGreaterThan(LIFT + 10);
  });

  it("flies it left-handed, a lap in about thirty-three seconds", () => {
    let swept = 0;
    for (let i = 1; i < settled.length; i += 1) {
      const turn = wrap(settled[i]!.bearing - settled[i - 1]!.bearing);
      // Anticlockwise seen from above: her bearing from the island falls, and the island stays off her left wing.
      expect(turn).toBeLessThan(0);
      swept += turn;
    }
    const lap = 2 * Math.PI / (-swept / (settled[settled.length - 1]!.t - settled[0]!.t));
    expect(lap).toBeGreaterThan(31);
    expect(lap).toBeLessThan(35);
    const last = settled[settled.length - 1]!;
    // Flying along the circle, the centre a quarter turn to her left.
    expect(wrap(last.yaw - (last.bearing - Math.PI / 2))).toBeCloseTo(0, 1);
  });

  it("is wide and slow: never much stick, hardly any once it is round, and at cruising speed", () => {
    expect(most(flown.moments, (moment) => Math.abs(moment.asked.aimX))).toBeLessThanOrEqual(0.6);
    expect(most(settled, (moment) => Math.abs(moment.asked.aimX))).toBeLessThan(0.25);
    expect(most(settled, (moment) => Math.abs(moment.asked.aimY))).toBeLessThan(0.02);
    expect(least(settled, (moment) => moment.speed)).toBeGreaterThan(CRUISE - 0.2);
    expect(most(settled, (moment) => moment.speed)).toBeLessThan(CRUISE + 0.2);
    for (const moment of flown.moments) expect(moment.asked.boost).toBe(false);
  });

  it("eases in: nothing at the hand-over itself, and no step in the stick after", () => {
    expect(flown.moments[0]!.asked).toMatchObject({ aimX: 0, aimY: 0, fineRoll: 0, boost: false });
    for (let i = 1; i < flown.moments.length; i += 1) {
      expect(Math.abs(flown.moments[i]!.asked.aimX - flown.moments[i - 1]!.asked.aimX), `at ${flown.moments[i]!.t.toFixed(2)} s`).toBeLessThan(0.03);
      expect(Math.abs(flown.moments[i]!.asked.aimY - flown.moments[i - 1]!.asked.aimY), `at ${flown.moments[i]!.t.toFixed(2)} s`).toBeLessThan(0.03);
    }
    // Half-way through the ease it is turning, but not yet as hard as it will.
    const early = flown.moments.find((moment) => moment.t >= ASSIST.easeMs / 2000)!;
    expect(early.asked.aimX).toBeLessThan(-0.05);
    expect(early.asked.aimX).toBeGreaterThan(-0.45);
  });

  it("finds the same circuit from anywhere she is left: inside it, far outside it, over the town, any heading", () => {
    const starts: [Vec3, number][] = [
      [at(0.3, 180, 70), 2.2], [at(-2, 520, 20), -2 + Math.PI], [at(1.2, 20, 80), 0.4], [at(2.6, 260, 150), 2.6 + Math.PI / 2],
      [at(-0.8, 400, 250), -0.8], [at(3, 100, 60), 0],
    ];
    for (const [from, yaw] of starts) {
      const run = fly({ seconds: 80, from, yaw });
      const label = `from (${from.x.toFixed(0)}, ${from.y}, ${from.z.toFixed(0)})`;
      expect(untouched(run), label).toEqual(CLEAN);
      expect(run.passed, label).toBeNull();
      const end = run.moments.filter((moment) => moment.t >= 60);
      expect(least(end, (moment) => moment.radius), label).toBeGreaterThan(ASSIST.circuitRadius - 3);
      expect(most(end, (moment) => moment.radius), label).toBeLessThan(ASSIST.circuitRadius + 3);
      expect(Math.abs(end[end.length - 1]!.height - CIRCUIT_HEIGHT), label).toBeLessThan(1);
      expect(wrap(end[end.length - 1]!.bearing - end[0]!.bearing - 0), label).not.toBe(0);
    }
  });
});

describe("her hands on the controls", () => {
  const SAFE = at(1.4, 320, 90);

  it("passes a full left stick through unchanged at a safe height", () => {
    const plane = createSkyPlane(SAFE, 0.2);
    const assist = createFlightAssist(sky);
    const hers = stick({ aimX: -1 });
    expect(assist.steer(plane, hers, 0, "auto")).toEqual(hers);
    expect(hers).toEqual({ aimX: -1, aimY: 0, throttle: 0, fineRoll: 0, boost: false });
    // And keeps doing so for as long as she holds it.
    const held = fly({ seconds: 6, plane, assist, hands: () => hers });
    for (const moment of held.moments) expect(moment.asked).toEqual(hers);
  });

  it("passes pitch, roll and throttle through too", () => {
    const plane = createSkyPlane(SAFE, 0.2);
    const assist = createFlightAssist(sky);
    for (const hers of [stick({ aimY: -0.6 }), stick({ aimY: 0.7, throttle: 1 }), stick({ fineRoll: 1, throttle: -1 }), stick({ aimX: 0.4, aimY: -0.3, fineRoll: -0.5, throttle: 0.5 })]) {
      expect(assist.steer(plane, hers, 0, "auto")).toEqual(hers);
    }
  });

  it("never boosts, whatever she holds", () => {
    const plane = createSkyPlane(SAFE, 0.2);
    const assist = createFlightAssist(sky);
    expect(assist.steer(plane, stick({ aimX: -1, boost: true }), 0, "auto")).toEqual(stick({ aimX: -1, boost: false }));
    expect(assist.steer(plane, stick({ boost: true }), 10_000, "auto").boost).toBe(false);
    expect(assist.steer(plane, stick({ aimX: 1, boost: true }), 20_000, "out").boost).toBe(false);
    const fast = fly({ seconds: 20, from: SAFE, yaw: 1.4, hands: () => stick({ aimX: 0.2, throttle: 1, boost: true }) });
    expect(most(fast.moments, (moment) => moment.speed)).toBeLessThan(MATCH_RULES.aircraft.maxSpeed + 0.5);
  });

  it("lets go of the circuit the moment she steers", () => {
    const circling = fly({ seconds: 30 });
    expect(circling.moments[circling.moments.length - 1]!.asked.aimX).toBeLessThan(-0.1);
    const hers = stick({ aimX: 1, aimY: -0.2 });
    expect(circling.assist.steer(circling.plane, hers, circling.endMs, "auto")).toEqual(hers);
  });

  it("waits three seconds after she lets go, then eases back into the circuit", () => {
    const circling = fly({ seconds: 30 });
    // One touch of the stick, then nothing.
    const after = fly({ seconds: 12, plane: circling.plane, assist: circling.assist, startMs: circling.endMs, hands: (t) => (t < 0.5 ? stick({ aimX: 1 }) : NEUTRAL) });
    expect(ASSIST.idleMs).toBe(3000);
    for (const moment of after.moments) {
      // Her last steering was the step before 0.5 s: three seconds of flying straight on, as she left it.
      if (moment.t > 0.51 && moment.t < 3.45) expect(moment.asked, `at ${moment.t.toFixed(2)} s`).toEqual(NEUTRAL);
    }
    const back = after.moments.filter((moment) => moment.t > 3.6);
    expect(least(back, (moment) => moment.asked.aimX)).toBeLessThan(-0.1);
    for (let i = 1; i < after.moments.length; i += 1) {
      if (after.moments[i]!.t < 0.6) continue;
      expect(Math.abs(after.moments[i]!.asked.aimX - after.moments[i - 1]!.asked.aimX), `at ${after.moments[i]!.t.toFixed(2)} s`).toBeLessThan(0.03);
    }
    // And it is the same circuit she is brought back to.
    const later = fly({ seconds: 40, plane: after.plane, assist: after.assist, startMs: after.endMs });
    expect(Math.abs(radiusOf(later.plane) - ASSIST.circuitRadius)).toBeLessThan(3);
  });

  it("counts a resting mouse's fading aim as hands off, and anything more as steering", () => {
    const plane = createSkyPlane(SAFE, 0.2);
    const idle = createFlightAssist(sky);
    // Never steered, so the circuit is already easing in; four seconds on it has the controls.
    idle.steer(plane, stick({ aimX: 0.08, aimY: -0.08, fineRoll: 0.05 }), 0, "auto");
    const flying = idle.steer(plane, stick({ aimX: 0.08, aimY: -0.08, fineRoll: 0.05 }), 4000, "auto");
    expect(flying.aimX).not.toBe(0.08);
    expect(flying.fineRoll).toBe(0);
    const held = createFlightAssist(sky);
    held.steer(plane, stick({ aimX: 0.12 }), 0, "auto");
    expect(held.steer(plane, stick({ aimX: 0.12 }), 4000, "auto")).toEqual(stick({ aimX: 0.12 }));
  });

  it("holds cruise for her while it is flying, unless she sets the throttle herself", () => {
    const plane = createSkyPlane(SAFE, 0.2);
    const assist = createFlightAssist(sky);
    assist.steer(plane, NEUTRAL, 0, "auto");
    const cruise = assist.steer(plane, NEUTRAL, 5000, "auto").throttle;
    // The throttle that settles at exactly cruising speed.
    const { minSpeed, maxSpeed } = MATCH_RULES.aircraft;
    expect(minSpeed + (cruise + 1) / 2 * (maxSpeed - minSpeed)).toBeCloseTo(CRUISE, 9);
    expect(assist.steer(plane, stick({ throttle: 1 }), 6000, "auto").throttle).toBe(1);
    expect(assist.steer(plane, stick({ throttle: -1 }), 7000, "auto").throttle).toBe(-1);
    // With her hands on the stick the throttle is as she left it.
    expect(assist.steer(plane, stick({ aimX: 0.5 }), 8000, "auto").throttle).toBe(0);
  });

  it("answers with its own object, the same one each time, and leaves hers alone", () => {
    const plane = createSkyPlane(SAFE, 0.2);
    const assist = createFlightAssist(sky);
    const hers = Object.freeze(stick({ aimX: 0.3, boost: true }));
    const first = assist.steer(plane, hers, 0, "auto");
    expect(first).not.toBe(hers);
    expect(assist.steer(plane, hers, 16, "auto")).toBe(first);
  });
});

describe("out of trouble, whoever is flying", () => {
  const DIVE = stick({ aimY: 1, throttle: 1, boost: true });

  it("brings the nose up low over the sea: a full dive levels off above the water", () => {
    // Outward over open sea from 380 out: seven seconds at full throttle is still well inside the sky's edge.
    const flown = fly({ seconds: 7, from: at(1.5, 380, 90), yaw: 1.5, hands: () => DIVE });
    expect(untouched(flown)).toEqual(CLEAN);
    expect(flown.turnedBack).toBe(0);
    expect(least(flown.moments, (moment) => moment.height)).toBeGreaterThan(sky.floor + 3);
    const end = flown.moments[flown.moments.length - 1]!;
    expect(end.height).toBeLessThan(sky.floor + 8);
    expect(Math.abs(flown.plane.pitch)).toBeLessThan(0.03);
    // It was her dive until the water was near: untouched at first, held off at the end.
    expect(flown.moments[0]!.asked.aimY).toBe(1);
    expect(end.asked.aimY).toBeLessThan(0.1);
    expect(end.asked).toMatchObject({ aimX: 0, throttle: 1, fineRoll: 0 });
  });

  it("leaves a dive alone while there is height to spare", () => {
    const plane = createSkyPlane(at(1.5, 420, 150), 1.5);
    expect(createFlightAssist(sky).steer(plane, stick({ aimY: 1, aimX: 0.2 }), 0, "auto")).toEqual(stick({ aimY: 1, aimX: 0.2 }));
  });

  it("brings the nose down near the ceiling", () => {
    const flown = fly({ seconds: 60, from: at(1.5, 320, 120), yaw: -1.6, hands: () => stick({ aimY: -1, aimX: 0.15, throttle: 1 }) });
    expect(untouched(flown)).toEqual(CLEAN);
    expect(most(flown.moments, (moment) => moment.height)).toBeLessThan(sky.ceiling - 3);
    expect(most(flown.moments, (moment) => moment.height)).toBeGreaterThan(sky.ceiling - 8);
    expect(flown.moments[0]!.asked.aimY).toBe(-1);
    expect(flown.moments[flown.moments.length - 1]!.asked.aimY).toBeGreaterThan(-0.1);
  });

  it("brings the nose up when she is about to meet the town: a dive at it from any side goes over the dome", () => {
    let lowestOver = Infinity;
    for (let turn = 0; turn < 12; turn += 1) {
      const bearing = turn * Math.PI / 6;
      for (const [radius, height, aimX] of [[230, 60, 0], [300, 34, 0], [420, 120, 0.12], [700, 280, 0], [260, 45, -0.3]] as const) {
        const flown = fly({ seconds: 16, from: at(bearing, radius, height), yaw: bearing + Math.PI, speed: MATCH_RULES.aircraft.maxSpeed, hands: () => stick({ aimY: 1, aimX, throttle: 1, boost: true }) });
        const label = `from bearing ${turn * 30}, ${radius} out at ${height}`;
        expect(untouched(flown), label).toEqual(CLEAN);
        expect(least(flown.moments, (moment) => moment.height), label).toBeGreaterThan(sky.floor + 3);
        const over = flown.moments.filter((moment) => moment.radius < REACH);
        if (aimX === 0) expect(over.length, label).toBeGreaterThan(60);
        if (over.length) lowestOver = Math.min(lowestOver, least(over, (moment) => moment.height));
      }
    }
    // Over the dome she is always above the height it would have lifted her to, with a little to spare.
    expect(lowestOver).toBeGreaterThan(LIFT + 2);
  });

  it("keeps her up over the town's fringe as well: the skirt beyond the dome's own edge", () => {
    // Circling low and tight just outside the dome, nose hard down: she is held above the dome's height there too.
    const flown = fly({ seconds: 40, from: at(0.5, REACH + 30, 80), yaw: 0.5 - Math.PI / 2, hands: () => stick({ aimY: 1, aimX: -0.33, throttle: -1 }) });
    expect(untouched(flown)).toEqual(CLEAN);
    const fringe = flown.moments.filter((moment) => moment.t > 10 && moment.radius < REACH + ASSIST.skirt);
    expect(fringe.length).toBeGreaterThan(600);
    expect(least(fringe, (moment) => moment.height)).toBeGreaterThan(LIFT + 2);
  });

  it("survives a hundred flights of wild steering without a bump or a touch", () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      const random = seeded(seed);
      let held = NEUTRAL, until = 0;
      const pick = () => { const r = random(); return r < 0.25 ? -1 : r < 0.5 ? 1 : r < 0.65 ? 0 : random() * 2 - 1; };
      const flown = fly({
        seconds: 60,
        hands: (t) => {
          if (t >= until) {
            // Seeds take turns at being spiteful (mostly nose down), slow, and frantic.
            until = t + (seed % 3 === 1 ? 1 + random() * 10 : seed % 3 === 2 ? random() * 0.4 : 0.2 + random() * 3);
            held = { aimX: pick(), aimY: seed % 3 === 0 && random() < 0.8 ? 1 : pick(), throttle: random() < 0.6 ? 1 : pick(), fineRoll: pick(), boost: random() < 0.7 };
          }
          return held;
        },
      });
      expect(untouched(flown), `seed ${seed}`).toEqual(CLEAN);
      expect(least(flown.moments, (moment) => moment.height), `seed ${seed}`).toBeGreaterThan(sky.floor + 3);
      expect(most(flown.moments, (moment) => moment.height), `seed ${seed}`).toBeLessThan(sky.ceiling - 3);
    }
  });
});

describe("the course out to sea", () => {
  it("flies her straight out from the hand-over: past the story's edge in a few seconds, level all the way", () => {
    const flown = fly({ seconds: 12, course: "out" });
    expect(untouched(flown)).toEqual(CLEAN);
    expect(flown.passed).not.toBeNull();
    expect(flown.passed!).toBeLessThan(8);
    const crossing = flown.moments.find((moment) => moment.radius > ESCAPE_RADIUS)!;
    // Heading straight away from the island's middle.
    expect(Math.abs(wrap(crossing.yaw - crossing.bearing))).toBeLessThan(0.05);
    expect(Math.abs(crossing.height - HANDOVER.position.y)).toBeLessThan(2);
    expect(Math.abs(flown.plane.pitch)).toBeLessThan(0.01);
    expect(crossing.speed).toBeCloseTo(CRUISE, 0);
  });

  it("gets her out from anywhere, facing any way, in sensible time, with her stick ignored", () => {
    const starts: [Vec3, number][] = [
      [at(1.57, 260, 56), 0], [at(1.57, 260, 56), 1.57 + Math.PI], [at(0, 260, 56), -Math.PI / 2], [at(-2.4, 300, 30), -2.4 + Math.PI],
      [{ x: 0, y: 60, z: 0 }, 0.7], [at(0.8, 140, 60), 0.8 + Math.PI], [at(3, 500, 200), 3 - Math.PI / 2], [at(-1, 400, 12), -1 + Math.PI],
      [at(2, 590, 50), 2 + Math.PI], [at(-0.3, 30, 44), 2],
    ];
    for (const [from, yaw] of starts) {
      for (const hands of [stick({ aimX: -1, aimY: 1, boost: true }), stick({ aimX: 1, aimY: -1, fineRoll: 1 }), NEUTRAL]) {
        const flown = fly({ seconds: 25, from, yaw, course: "out", hands: () => hands });
        const label = `from (${from.x.toFixed(0)}, ${from.y}, ${from.z.toFixed(0)}) heading ${yaw.toFixed(2)}, stick ${hands.aimX}`;
        expect(untouched(flown), label).toEqual(CLEAN);
        expect(flown.turnedBack, label).toBe(0);
        expect(flown.passed, label).not.toBeNull();
        // No slower than flying there at cruise after a full turn-about.
        expect(flown.passed!, label).toBeLessThan((ESCAPE_RADIUS - Math.hypot(from.x, from.z)) / CRUISE + 9);
        expect(least(flown.moments, (moment) => moment.height), label).toBeGreaterThan(sky.floor + 3);
        expect(most(flown.moments, (moment) => moment.height), label).toBeLessThan(sky.ceiling - 3);
      }
    }
  });

  it("takes the controls over about a second rather than snatching them, then ignores her", () => {
    const plane = createSkyPlane(at(0.4, 300, 80), 0.4 - Math.PI / 2);
    const assist = createFlightAssist(sky);
    const hers = stick({ aimX: 1, aimY: -0.5, fineRoll: 1 });
    // The first moment is still hers; from then on less and less of it.
    expect(assist.steer(plane, hers, 1000, "out")).toMatchObject({ aimX: 1, aimY: -0.5, fineRoll: 1 });
    const half = { ...assist.steer(plane, hers, 1000 + ASSIST.outEaseMs / 2, "out") };
    expect(half.aimX).toBeLessThan(1);
    expect(half.aimY).toBeCloseTo(-0.25, 6);
    expect(half.fineRoll).toBeCloseTo(0.5, 6);
    const full = { ...assist.steer(plane, hers, 1000 + ASSIST.outEaseMs, "out") };
    expect(full).toEqual({ ...assist.steer(plane, NEUTRAL, 1000 + ASSIST.outEaseMs, "out") });
    expect(full.fineRoll).toBe(0);
    expect(full.aimY).toBe(0);
    // Flying along the circuit with the sea on her right: out is a turn to the right, taken without full stick.
    expect(full.aimX).toBeGreaterThan(0.3);
    expect(full.aimX).toBeLessThanOrEqual(0.7);
    // Her throttle is still hers.
    expect(assist.steer(plane, stick({ throttle: 1 }), 5000, "out").throttle).toBe(1);
  });

  it("levels her off without letting her down: low over the sea it still holds her up", () => {
    // She holds the nose hard down throughout. The second it takes the assist to take over costs some height; after
    // that she is level and stays level.
    const flown = fly({ seconds: 10, from: at(2.2, 320, 60), yaw: 2.2, course: "out", hands: () => stick({ aimY: 1 }) });
    expect(Math.abs(flown.plane.pitch)).toBeLessThan(0.01);
    expect(least(flown.moments, (moment) => moment.height)).toBeGreaterThan(60 - 20);
    const level = flown.moments.filter((moment) => moment.t > 3.5);
    expect(most(level, (moment) => moment.height) - least(level, (moment) => moment.height)).toBeLessThan(0.5);
    // Begun low, the same dive is held off the water.
    const low = fly({ seconds: 10, from: at(2.2, 400, 14), yaw: 2.2, course: "out", hands: () => stick({ aimY: 1, throttle: 1 }) });
    expect(untouched(low)).toEqual(CLEAN);
    expect(least(low.moments, (moment) => moment.height)).toBeGreaterThan(sky.floor + 3);
  });

  it("never reaches the sky's own turn-back: far out it bends her round inside the edge", () => {
    const flown = fly({ seconds: 120, course: "out" });
    expect(untouched(flown)).toEqual(CLEAN);
    expect(flown.turnedBack).toBe(0);
    expect(most(flown.moments, (moment) => moment.radius)).toBeLessThan(SKY_EDGE - 30);
    // And she does not wander back in while the story is ending.
    const gone = flown.moments.filter((moment) => moment.t > flown.passed! + 3);
    expect(least(gone, (moment) => moment.radius)).toBeGreaterThan(ESCAPE_RADIUS + 100);
    for (let i = 1; i < flown.moments.length; i += 1) {
      expect(Math.abs(flown.moments[i]!.asked.aimX - flown.moments[i - 1]!.asked.aimX), `at ${flown.moments[i]!.t.toFixed(2)} s`).toBeLessThan(0.03);
    }
  });

  it("gives the controls back the moment she touches them once the course is hers again", () => {
    const out = fly({ seconds: 10, course: "out" });
    const hers = stick({ aimX: -0.8, aimY: 0.2 });
    expect(out.assist.steer(out.plane, hers, out.endMs, "auto")).toEqual(hers);
    // And they stay hers when she lets go, for the usual three seconds.
    expect(out.assist.steer(out.plane, NEUTRAL, out.endMs + 1000, "auto")).toEqual(NEUTRAL);
    // A touch some while after the course came back does the same.
    const later = fly({ seconds: 10, course: "out" });
    later.assist.steer(later.plane, NEUTRAL, later.endMs, "auto");
    later.assist.steer(later.plane, NEUTRAL, later.endMs + 1500, "auto");
    expect(later.assist.steer(later.plane, hers, later.endMs + 1600, "auto")).toEqual(hers);
    expect(later.assist.steer(later.plane, NEUTRAL, later.endMs + 1700, "auto")).toEqual(NEUTRAL);
  });

  it("with her hands off when the course comes back, flies on as it was, then eases into the circuit", () => {
    // Whenever the ending is answered: still heading out, on the bend, or long settled on the far circle.
    for (const seconds of [4, 7, 10, 13, 40]) {
      const out = fly({ seconds, course: "out" });
      const last = out.moments[out.moments.length - 1]!;
      const after = fly({ seconds: 75, plane: out.plane, assist: out.assist, startMs: out.endMs });
      const label = `after ${seconds} s out`;
      // No step in the stick as the course changes hands, nor at any time after.
      expect(Math.abs(after.moments[0]!.asked.aimX - last.asked.aimX), label).toBeLessThan(0.03);
      for (let i = 1; i < after.moments.length; i += 1) {
        expect(Math.abs(after.moments[i]!.asked.aimX - after.moments[i - 1]!.asked.aimX), `${label}, at ${after.moments[i]!.t.toFixed(2)} s`).toBeLessThan(0.03);
      }
      // It never lets her run on into the sky's own turn-back.
      expect(untouched(after), label).toEqual(CLEAN);
      expect(after.turnedBack, label).toBe(0);
      expect(most(after.moments, (moment) => moment.radius), label).toBeLessThan(SKY_EDGE - 20);
      // And it is the island's circuit she ends on, at its height.
      expect(Math.abs(radiusOf(after.plane) - ASSIST.circuitRadius), label).toBeLessThan(5);
      expect(Math.abs(after.plane.position.y - CIRCUIT_HEIGHT), label).toBeLessThan(1);
    }
  });
});

describe("reset", () => {
  it("forgets when she last steered: the circuit eases in from the reset, not from three seconds after her hand", () => {
    const fresh = () => {
      const plane = createSkyPlane(at(1, 400, 80), 1);
      const assist = createFlightAssist(sky);
      assist.steer(plane, stick({ aimX: 1 }), 10_000, "auto");
      return { plane, assist };
    };
    // Without a reset: a second and a quarter after her hand left the stick, it is still hers.
    const kept = fresh();
    expect(kept.assist.steer(kept.plane, NEUTRAL, 11_250, "auto")).toEqual(NEUTRAL);
    // With one: the same moment is a second and a quarter into a new hands-off flight, and the circuit is coming in.
    const cleared = fresh();
    cleared.assist.reset();
    expect(cleared.assist.steer(cleared.plane, NEUTRAL, 10_000, "auto").aimX).toBe(0);
    expect(cleared.assist.steer(cleared.plane, NEUTRAL, 11_250, "auto").aimX).toBeLessThan(-0.1);
  });

  it("forgets the turn out to sea: asked again, it takes the controls gently again", () => {
    const plane = createSkyPlane(at(0.4, 300, 80), 0.4 - Math.PI / 2);
    const assist = createFlightAssist(sky);
    const hers = stick({ aimX: -1 });
    assist.steer(plane, hers, 0, "out");
    expect(assist.steer(plane, hers, 5000, "out").aimX).toBeGreaterThan(0);
    assist.reset();
    expect(assist.steer(plane, hers, 5016, "out").aimX).toBe(-1);
  });

  it("is not wedged by a clock that starts again", () => {
    const flown = fly({ seconds: 20, startMs: 500_000, hands: (t) => (t < 1 ? stick({ aimX: 0.5 }) : NEUTRAL) });
    // A new game on the same assist, its clock back at nought: hands off, the circuit comes in as on a first flight.
    const again = fly({ seconds: 60, plane: flown.plane, assist: flown.assist, startMs: 0 });
    expect(again.moments[0]!.asked.aimX).toBe(0);
    expect(untouched(again)).toEqual(CLEAN);
    expect(Math.abs(radiusOf(again.plane) - ASSIST.circuitRadius)).toBeLessThan(3);
  });
});

describe("the assist's options and odd inputs", () => {
  it("flies the circuit it is given", () => {
    const flown = fly({ seconds: 80, assistOptions: { circuitRadius: 200, circuitHeight: 90 } });
    expect(untouched(flown)).toEqual(CLEAN);
    expect(Math.abs(radiusOf(flown.plane) - 200)).toBeLessThan(3);
    expect(Math.abs(flown.plane.position.y - 90)).toBeLessThan(1);
  });

  it("waits as long as it is told to", () => {
    const plane = createSkyPlane(at(1, 400, 80), 1);
    const quick = createFlightAssist(sky, { idleMs: 500 });
    quick.steer(plane, stick({ aimX: 1 }), 0, "auto");
    expect(quick.steer(plane, NEUTRAL, 400, "auto")).toEqual(NEUTRAL);
    expect(quick.steer(plane, NEUTRAL, 500 + ASSIST.easeMs, "auto").aimX).toBeLessThan(-0.1);
  });

  it("guards as wide a skirt as it is told to", () => {
    // 150 beyond the dome's edge, low: inside a wide skirt she is brought up, outside a narrow one she is left alone.
    const plane = createSkyPlane(at(1, REACH + 150, 30), 1 - Math.PI / 2);
    const hers = stick({ aimY: 0.2, aimX: 0.2 });
    expect(createFlightAssist(sky, { skirt: 0 }).steer(plane, hers, 0, "auto")).toEqual(hers);
    expect(createFlightAssist(sky, { skirt: 200 }).steer(plane, hers, 0, "auto").aimY).toBeLessThan(0);
  });

  it("makes sense of a sky with no town in it", () => {
    const sea: SkyWorld = { islands: [], edgeRadius: SKY_EDGE, floor: 4, ceiling: 297 };
    const flown = fly({ seconds: 60, world: sea });
    expect(untouched(flown)).toEqual(CLEAN);
    expect(Math.abs(radiusOf(flown.plane) - ASSIST.circuitRadius)).toBeLessThan(3);
    expect(flown.plane.position.y).toBeGreaterThan(sea.floor + 10);
    expect(flown.plane.position.y).toBeLessThan(sea.ceiling - 10);
  });

  it("answers with real numbers when it is handed nonsense", () => {
    const plane = createSkyPlane(at(1, 300, 60), 1);
    const assist = createFlightAssist(sky);
    const mad = { aimX: Number.NaN, aimY: Number.POSITIVE_INFINITY, throttle: Number.NaN, fineRoll: Number.NEGATIVE_INFINITY, boost: true };
    for (const [now, course] of [[Number.NaN, "auto"], [0, "auto"], [4000, "auto"], [Number.POSITIVE_INFINITY, "out"], [9000, "out"]] as const) {
      const asked = assist.steer(plane, mad, now, course);
      for (const value of [asked.aimX, asked.aimY, asked.fineRoll]) expect(Number.isFinite(value), `${now} ${course}`).toBe(true);
      expect(asked.boost).toBe(false);
      // The flight model reads anything that is not a number as a centred control, throttle included.
      expect(() => stepSkyPlane(plane, asked, STEP, sky)).not.toThrow();
      expect(Number.isFinite(plane.position.x + plane.position.y + plane.position.z + plane.yaw + plane.speed)).toBe(true);
    }
  });
});
