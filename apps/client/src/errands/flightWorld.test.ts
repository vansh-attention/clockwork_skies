import { MATCH_RULES, type Vec3 } from "@clockwork/shared";
import { describe, expect, it } from "vitest";
import { createAnimalAgents } from "../city/animals";
import { DISTRICTS } from "../city/districts";
import { createCityLayout, createHillTownLayout } from "../city/layout";
import { riverAt } from "../city/londonPlan";
import { getLandmarkSolids, landmarkPoint } from "../city/londonSolids";
import { createResidentAgents } from "../city/residents";
import { createHomeCameraWorld } from "../courier/cameraWorld";
import { createSkyPlane, stepSkyPlane, type FlightInput } from "../courier/skyFlight";
import { standable } from "../courier/walkTo";
import { createHillTownWalkWorld } from "../courier/walkWorld";
import { createAnchors, riverMooring, type ErrandAnchors } from "./anchors";
import { ASSIST, createFlightAssist } from "./assist";
import { FLIGHT_SHAPE, createFlightWorld, tallestOnIsland } from "./flightWorld";
import { ESCAPE_RADIUS, SKY_EDGE } from "./types";

const layout = createCityLayout();
const plan = layout.plan!;
const world = createHillTownWalkWorld(layout);
const anchors = createAnchors({ layout, walkWorld: world, residents: createResidentAgents(layout), animals: createAnimalAgents(layout) });
const flight = createFlightWorld({ layout, walkWorld: world, anchors });
const cameraWorld = createHomeCameraWorld(world, layout);

type Point = { x: number; z: number };
const between = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const { pad, sky, takeoff, mooring } = flight;
const tower = plan.bridges.find((bridge) => bridge.id === "tower-bridge")!;
const water = world.surfaceAt(mooring.x, mooring.z).height;
/** The way she runs: a flight yaw's forward is (sin yaw, −cos yaw). */
const forward = { x: Math.sin(pad.yaw), z: -Math.cos(pad.yaw) };
/** The take-off run's line on the map, a point every unit from the mooring to the hand-over. */
const run: Point[] = Array.from({ length: Math.floor(takeoff.run) + 1 }, (_, s) => ({ x: mooring.x + forward.x * s, z: mooring.z + forward.z * s }));
/** Where the controller hands her to free flight (CourierController takeoffRelease). */
const release: Vec3 = { x: pad.position.x + forward.x * takeoff.run, y: pad.position.y + FLIGHT_SHAPE.padLift + takeoff.rise, z: pad.position.z + forward.z * takeoff.run };
/** Where the chase camera wants to be at the hand-over: 42 behind her and 14 above (CourierController CHASE). */
const chase: Vec3 = { x: release.x - forward.x * 42, y: release.y + 14, z: release.z - forward.z * 42 };

/** How far a point is from a rectangle given by its four corners in order (0 inside it). */
function offRectangle(point: Point, corners: readonly Point[]): number {
  let inside = true, nearest = Infinity, turn = 0;
  for (let i = 0; i < corners.length; i += 1) {
    const a = corners[i]!, b = corners[(i + 1) % corners.length]!;
    const ex = b.x - a.x, ez = b.z - a.z;
    const cross = ex * (point.z - a.z) - ez * (point.x - a.x);
    if (turn === 0) turn = Math.sign(cross);
    else if (Math.sign(cross) !== turn && cross !== 0) inside = false;
    const along = Math.min(1, Math.max(0, ((point.x - a.x) * ex + (point.z - a.z) * ez) / (ex * ex + ez * ez)));
    nearest = Math.min(nearest, Math.hypot(point.x - a.x - ex * along, point.z - a.z - ez * along));
  }
  return inside ? 0 : nearest;
}

/** Every landmark solid on the map: its middle, its top, and how far a point is from its footprint. */
const landmarkSolids = layout.landmarks.flatMap((landmark) => {
  const kind = DISTRICTS[landmark.district]!.kind;
  return getLandmarkSolids(kind, landmark).map((solid) => {
    if ("col" in solid) {
      const [lx, lz, radius, , top] = solid.col;
      const centre = landmarkPoint(landmark, lx, lz);
      return { ...centre, top: landmark.y + top, kind, off: (point: Point) => Math.max(0, between(point, centre) - radius) };
    }
    const [lx, lz, halfX, halfZ, , top] = solid.box;
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz]) => landmarkPoint(landmark, lx + sx! * halfX, lz + sz! * halfZ));
    return { ...landmarkPoint(landmark, lx, lz), top: landmark.y + top, kind, off: (point: Point) => offRectangle(point, corners) };
  });
});

describe("the mooring", () => {
  it("is on the river's centre line about 18 east of Tower Bridge, nose down-river", () => {
    expect(mooring).toMatchObject({ x: riverMooring(plan).x, z: riverMooring(plan).z, yaw: riverMooring(plan).yaw });
    expect(between(mooring, { x: 132, z: 70 })).toBeLessThan(1);
    expect(mooring.yaw * 180 / Math.PI).toBeGreaterThan(95);
    expect(mooring.yaw * 180 / Math.PI).toBeLessThan(99);
    expect(riverAt(mooring.x, mooring.z, plan).distance).toBeLessThan(1e-9);
    expect(world.surfaceAt(mooring.x, mooring.z).walkable).toBe(false);
  });

  it("hands the controller a home-island pad that parks her exactly there", () => {
    expect(pad.island).toBe("home");
    expect(pad.position.x).toBe(mooring.x);
    expect(pad.position.z).toBe(mooring.z);
    expect(pad.yaw).toBe(mooring.yaw);
    // The controller lifts a parked plane 1.2 above its pad.
    expect(pad.position.y + FLIGHT_SHAPE.padLift).toBeCloseTo(mooring.y, 9);
    expect(FLIGHT_SHAPE.padLift).toBe(1.2);
  });

  it("floats her: the hull's belly in the water, the wings and the propeller's hub out of it", () => {
    // planeModel.ts: the fuselage is 1.2 (tail) to 1.7 (nose) round her origin, the wings 0.35 thick at its height.
    expect(mooring.y - 1.2).toBeLessThan(water);
    expect(mooring.y - 0.175).toBeGreaterThan(water + 0.5);
    expect(mooring.y - water).toBeCloseTo(FLIGHT_SHAPE.float, 9);
  });

  it("has room for her wings between the banks", () => {
    // Ten units of wing in a channel 14.4 wide.
    expect(plan.river.halfWidth).toBeGreaterThan(5 + 1.5);
  });
});

describe("the take-off run", () => {
  it("starts from rest and is doing cruise speed at the hand-over, six seconds on", () => {
    expect(takeoff.seconds).toBe(6);
    expect(2 * takeoff.run / takeoff.seconds).toBeCloseTo(MATCH_RULES.aircraft.cruiseSpeed, 9);
  });

  it("runs over water all the way: down the middle of the river, then open sea", () => {
    let atSea = 0;
    for (const point of run) {
      const s = between(point, mooring);
      expect(world.surfaceAt(point.x, point.z).walkable, `${s.toFixed(0)} along`).toBe(false);
      if (Math.hypot(point.x, point.z) > plan.radius) atSea += 1;
      else expect(riverAt(point.x, point.z, plan).distance, `${s.toFixed(0)} along`).toBeLessThan(0.5);
    }
    // Most of it is beyond the island altogether.
    expect(atSea).toBeGreaterThan(run.length * 0.6);
    expect(Math.hypot(release.x, release.z)).toBeGreaterThan(plan.radius + 80);
  });

  it("never comes within 10 of a bridge or a building", () => {
    const decks = plan.bridges.map((bridge) => {
      const frame = { x: bridge.x, z: bridge.z, bearing: 0, rotation: bridge.rotation };
      const corner = (sx: number, sz: number) => landmarkPoint(frame, sx * bridge.length / 2, sz * bridge.width / 2);
      return { id: bridge.id, corners: [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)] };
    });
    let nearestDeck = Infinity, nearestHouse = Infinity, nearestSolid = Infinity;
    for (const point of run) {
      for (const deck of decks) nearestDeck = Math.min(nearestDeck, offRectangle(point, deck.corners));
      // A house by the circle round its footprint: nearer than the house itself can be.
      for (const house of layout.houses) nearestHouse = Math.min(nearestHouse, between(point, house) - Math.hypot(house.width, house.depth) / 2);
      for (const solid of landmarkSolids) nearestSolid = Math.min(nearestSolid, solid.off(point));
    }
    expect(nearestDeck).toBeGreaterThan(10);
    expect(nearestHouse).toBeGreaterThan(10);
    expect(nearestSolid).toBeGreaterThan(10);
    // The measure has teeth: Tower Bridge's deck and towers are where they should be, just up-river of the mooring.
    expect(nearestDeck).toBeLessThan(20);
    expect(nearestSolid).toBeLessThan(20);
    expect(offRectangle(tower, decks.find((deck) => deck.id === "tower-bridge")!.corners)).toBe(0);
    expect(landmarkSolids.filter((solid) => solid.kind === "port").some((solid) => solid.off(tower) < 6)).toBe(true);
  });

  it("climbs clear of the sea and ends inside the sky, clear of the dome", () => {
    expect(release.y).toBeGreaterThan(sky.floor + 10);
    expect(release.y).toBeLessThan(sky.ceiling - 50);
    const dome = sky.islands[0]!;
    expect(between(release, dome)).toBeGreaterThan(dome.radius + 4 + 100);
  });

  it("is a climb the controller's curve can fly: nose never past its limit, and over the shore's lip with room", () => {
    // CourierController stepTakeoff: along = run × t², height = rise × smoother((t − 0.35) / 0.65). These two numbers
    // are the controller's own (TAKEOFF.lift and ARC_PITCH, not exported): if they change, this must be looked at again.
    const LIFT = 0.35, STEEPEST = 0.5;
    const smoother = (u: number) => u * u * u * (u * (u * 6 - 15) + 10);
    const height = (t: number) => mooring.y + takeoff.rise * smoother(Math.min(1, Math.max(0, (t - LIFT) / (1 - LIFT))));
    let steepest = 0, atRim: number | null = null;
    for (let i = 1; i <= 600; i += 1) {
      const t = i / 600, before = (i - 1) / 600;
      const along = takeoff.run * (t * t - before * before);
      steepest = Math.max(steepest, Math.atan2(height(t) - height(before), along));
      const s = takeoff.run * t * t;
      if (atRim === null && Math.hypot(mooring.x + forward.x * s, mooring.z + forward.z * s) >= plan.radius) atRim = height(t);
    }
    expect(steepest).toBeLessThan(STEEPEST);
    // Where the river meets the sea the island's rim stands a little out of the water (its top is about 0.2 below
    // the plan's ground level): she crosses it with her propeller's tip (2.5 below her) well over it.
    expect(atRim).not.toBeNull();
    expect(atRim! - 2.5).toBeGreaterThan(0.3);
    // And she is still on the water when she passes the quay where the post was standing.
    expect(height(Math.sqrt(8 / takeoff.run))).toBe(mooring.y);
  });
});

describe("the camera that watches her go", () => {
  const shot = takeoff.shot!;

  it("stands on the north quay east of Tower Bridge, a little above head height", () => {
    expect(shot).toBeDefined();
    const river = riverAt(shot.x, shot.z, plan);
    // North is −Z: the far bank from the quay she boarded at.
    expect(shot.z).toBeLessThan(river.z);
    expect(Math.sign(shot.z - river.z)).toBe(-Math.sign(flight.ashore.z - mooring.z));
    expect(river.distance).toBeGreaterThan(plan.river.halfWidth + 1);
    expect(river.distance).toBeLessThan(plan.river.halfWidth + 6);
    expect(shot.x).toBeGreaterThan(tower.x + tower.width / 2 + 10);
    const ground = world.surfaceAt(shot.x, shot.z);
    expect(ground.walkable).toBe(true);
    expect(shot.y - ground.height).toBeCloseTo(FLIGHT_SHAPE.shotHeight, 9);
    expect(Math.hypot(shot.x, shot.z)).toBeLessThan(plan.radius - 6);
  });

  it("is down-river of the plane, so she runs toward it, lifts and passes", () => {
    const ahead = (shot.x - mooring.x) * forward.x + (shot.z - mooring.z) * forward.z;
    expect(ahead).toBeGreaterThan(15);
    expect(ahead).toBeLessThan(55);
    // Beside the run, not in it.
    const aside = Math.abs((shot.x - mooring.x) * forward.z - (shot.z - mooring.z) * forward.x);
    expect(aside).toBeGreaterThan(plan.river.halfWidth + 1);
  });

  it("is outside every camera solid", () => {
    expect(shot.y).toBeGreaterThan(cameraWorld.floorAt(shot.x, shot.z));
    // Nothing over it, and nothing round it at its own height.
    expect(cameraWorld.clearFraction({ x: shot.x, y: shot.y + 40, z: shot.z }, shot)).toBe(1);
    for (let turn = 0; turn < 8; turn += 1) {
      const angle = turn * Math.PI / 4;
      expect(cameraWorld.clearFraction(shot, { x: shot.x + Math.sin(angle) * 1.5, y: shot.y, z: shot.z + Math.cos(angle) * 1.5 }), `turn ${turn}`).toBe(1);
    }
  });

  it("has a clear line to the run's start and to its end", () => {
    expect(cameraWorld.clearFraction(shot, { x: mooring.x, y: mooring.y, z: mooring.z })).toBe(1);
    expect(cameraWorld.clearFraction(shot, release)).toBe(1);
    // And to her all the way along: on the water, at the lift, and up the climb.
    for (let i = 0; i <= 20; i += 1) {
      const t = i / 20, s = takeoff.run * t * t;
      const rise = t <= 0.35 ? 0 : takeoff.rise * (t - 0.35) / 0.65;
      expect(cameraWorld.clearFraction(shot, { x: mooring.x + forward.x * s, y: mooring.y + rise, z: mooring.z + forward.z * s }), `at ${t}`).toBe(1);
    }
    // The probe has teeth: the same camera cannot see through the town.
    expect(cameraWorld.clearFraction(shot, { x: 0, y: 2, z: 0 })).toBeLessThan(1);
  });

  it("can come round to the chase camera's place without passing through anything", () => {
    expect(cameraWorld.clearFraction(shot, chase)).toBe(1);
  });
});

describe("the chase camera at the hand-over", () => {
  it("is east of Tower Bridge, out over open water with her in plain sight", () => {
    expect(chase.x).toBeGreaterThan(tower.x + 30);
    expect(chase.x).toBeGreaterThan(mooring.x);
    expect(Math.hypot(chase.x, chase.z)).toBeGreaterThan(plan.radius);
    expect(chase.y).toBeGreaterThan(flight.cameraFloor);
    expect(cameraWorld.clearFraction(chase, release)).toBe(1);
  });
});

describe("where she stands when the plane is brought home", () => {
  const { ashore } = flight;

  it("is a spot on the quay she can stand on, beside the plane", () => {
    expect(standable(world, ashore.x, ashore.z)).toBe(true);
    expect(ashore).toMatchObject(anchors.get("mooring").stand);
    expect(between(ashore, mooring)).toBeLessThan(plan.river.halfWidth + 4);
  });

  it("faces the plane", () => {
    // A figure's heading: 0 faces −Z, positive turns toward +X.
    const facing = { x: Math.sin(ashore.heading), z: -Math.cos(ashore.heading) };
    const away = between(ashore, mooring);
    expect((facing.x * (mooring.x - ashore.x) + facing.z * (mooring.z - ashore.z)) / away).toBeCloseTo(1, 9);
  });
});

describe("the sky she flies in", () => {
  const dome = sky.islands[0]!;

  it("ends at the contract's silent edge, well beyond where the story ends", () => {
    expect(ESCAPE_RADIUS).toBeLessThan(SKY_EDGE);
    expect(sky.edgeRadius).toBe(SKY_EDGE);
    expect(SKY_EDGE - ESCAPE_RADIUS).toBeGreaterThanOrEqual(200);
  });

  it("has a floor a few units above the sea and a ceiling a few hundred up", () => {
    expect(sky.floor - water).toBeGreaterThanOrEqual(4);
    expect(sky.floor - water).toBeLessThanOrEqual(12);
    expect(sky.ceiling - water).toBeGreaterThanOrEqual(200);
    expect(sky.ceiling - water).toBeLessThanOrEqual(400);
    // The propeller (2.5 long) never reaches the water in flight.
    expect(sky.floor - 2.5).toBeGreaterThan(water + 1);
  });

  it("keeps the chase camera just above the water", () => {
    expect(flight.cameraFloor).toBeGreaterThan(water + 0.5);
    expect(flight.cameraFloor).toBeLessThan(water + 3);
    expect(flight.cameraFloor).toBeLessThan(sky.floor);
  });

  it("has exactly one solid: a dome on the island's middle", () => {
    expect(sky.islands).toHaveLength(1);
    expect(dome).toMatchObject({ x: 0, z: 0 });
    expect(dome.radius).toBeGreaterThan(100);
  });

  it("is taller than the tallest thing in town", () => {
    const tallest = tallestOnIsland(layout);
    expect(dome.y + dome.top).toBeGreaterThan(tallest);
    expect(dome.y + dome.top - tallest).toBeCloseTo(FLIGHT_SHAPE.domeAbove, 9);
    // Worked out again here from the town's data, without flightWorld's help: every landmark solid and every roof.
    const landmarkTop = Math.max(...landmarkSolids.map((solid) => solid.top));
    const roofTop = Math.max(...layout.houses.map((house) => house.y + house.height + Math.min(7, Math.max(4.5, house.depth * 0.55)) * 1.15));
    expect(dome.y + dome.top).toBeGreaterThan(landmarkTop);
    expect(dome.y + dome.top).toBeGreaterThan(roofTop);
    expect(tallest).toBeGreaterThanOrEqual(Math.max(landmarkTop, roofTop));
    expect(tallest).toBeLessThan(Math.max(landmarkTop, roofTop) + 4);
  });

  it("is above everything the camera world knows to be solid", () => {
    // Sweep the whole island at the dome's roof height: nothing stops a sight line there.
    const top = dome.y + dome.top;
    for (let z = -plan.radius; z <= plan.radius; z += 2) {
      for (let x = -plan.radius; x < plan.radius; x += 76) {
        expect(cameraWorld.clearFraction({ x, y: top, z }, { x: x + 76, y: top, z }), `row ${z} from ${x}`).toBe(1);
      }
    }
    // The sweep has teeth: a line through the tallest landmark solid, a little under its top, is stopped.
    const tall = landmarkSolids.reduce((best, solid) => (solid.top > best.top ? solid : best));
    expect(cameraWorld.clearFraction({ x: tall.x - 30, y: tall.top - 1, z: tall.z }, { x: tall.x + 30, y: tall.top - 1, z: tall.z })).toBeLessThan(1);
  });

  it("is clear of the mooring and of the whole run", () => {
    // The flight model treats a solid as 4 wider than its radius.
    const reach = dome.radius + 4;
    for (const point of run) expect(between(point, dome) - reach, `${between(point, mooring).toFixed(0)} along`).toBeGreaterThanOrEqual(FLIGHT_SHAPE.domeClear - 1e-6);
    expect(between(mooring, dome) - reach).toBeGreaterThanOrEqual(FLIGHT_SHAPE.domeClear - 1e-6);
    expect(FLIGHT_SHAPE.domeClear).toBeGreaterThanOrEqual(10);
  });

  it("can only ever lift her over the town: its foot is under the sky's floor and its roof far under the ceiling", () => {
    expect(dome.y - dome.depth).toBeLessThan(sky.floor);
    expect(dome.y + dome.top + 6).toBeLessThan(sky.ceiling - 100);
  });

  it("leaves no roof outside the ground the assist keeps her high over", () => {
    // The dome cannot cover the whole town without covering the mooring; the assist's skirt covers the rest.
    expect(dome.radius + 4 + ASSIST.skirt).toBeGreaterThanOrEqual(plan.radius);
    for (const house of layout.houses) expect(between(house, dome)).toBeLessThan(dome.radius + 4 + ASSIST.skirt);
  });
});

describe("the whole flight, in the real sky", () => {
  const NEUTRAL: FlightInput = { aimX: 0, aimY: 0, throttle: 0, fineRoll: 0, boost: false };

  it("takes the hand-over without a tug, and circles the island for a minute and a half, hands off", () => {
    const plane = createSkyPlane(release, pad.yaw);
    const assist = createFlightAssist(sky);
    // The first answer leaves the nose where it is: she is handed over above every height the assist guards.
    expect(assist.steer(plane, NEUTRAL, 0, "auto")).toMatchObject({ aimX: 0, aimY: 0, boost: false });
    let farthest = 0, lowest = Infinity, highest = -Infinity;
    for (let i = 0; i < 90 * 60; i += 1) {
      const step = stepSkyPlane(plane, assist.steer(plane, NEUTRAL, i * 1000 / 60, "auto"), 1 / 60, sky);
      expect(step.bumped || step.contact || step.turningBack, `at ${(i / 60).toFixed(1)} s`).toBe(false);
      farthest = Math.max(farthest, Math.hypot(plane.position.x, plane.position.z));
      lowest = Math.min(lowest, plane.position.y);
      highest = Math.max(highest, plane.position.y);
    }
    expect(farthest).toBeLessThan(ESCAPE_RADIUS - 100);
    expect(lowest).toBeGreaterThan(sky.floor + 10);
    expect(highest).toBeLessThan(sky.ceiling - 100);
    expect(Math.abs(Math.hypot(plane.position.x, plane.position.z) - ASSIST.circuitRadius)).toBeLessThan(5);
    // The circuit is flown above the dome's lift, over open sea.
    expect(plane.position.y).toBeGreaterThan(dome().y + dome().top + 6 + 5);
    expect(ASSIST.circuitRadius).toBeGreaterThan(plan.radius + 40);
  });

  it("is over the edge of the story a few seconds after she is told to fly out", () => {
    const plane = createSkyPlane(release, pad.yaw);
    const assist = createFlightAssist(sky);
    let passed = -1;
    for (let i = 0; i < 20 * 60 && passed < 0; i += 1) {
      const step = stepSkyPlane(plane, assist.steer(plane, NEUTRAL, i * 1000 / 60, "out"), 1 / 60, sky);
      expect(step.bumped || step.contact || step.turningBack).toBe(false);
      if (Math.hypot(plane.position.x, plane.position.z) > ESCAPE_RADIUS) passed = i / 60;
    }
    expect(passed).toBeGreaterThan(3);
    expect(passed).toBeLessThan(10);
  });

  function dome() { return sky.islands[0]!; }
});

describe("createFlightWorld", () => {
  it("gives the same world every time", () => {
    expect(createFlightWorld({ layout, walkWorld: world, anchors })).toEqual(flight);
  });

  it("gives the controller a whole CourierFlight", () => {
    expect(Object.keys(flight).sort()).toEqual(["ashore", "cameraFloor", "mooring", "pad", "sky", "takeoff"]);
    expect(takeoff).toMatchObject({ seconds: FLIGHT_SHAPE.seconds, rise: FLIGHT_SHAPE.rise });
    for (const value of [pad.position.x, pad.position.y, pad.position.z, pad.yaw, sky.floor, sky.ceiling, flight.cameraFloor, takeoff.run, takeoff.rise, takeoff.shot!.x, takeoff.shot!.y, takeoff.shot!.z, flight.ashore.heading]) {
      expect(Number.isFinite(value)).toBe(true);
    }
  });

  it("says so when the layout has no river to moor on", () => {
    const nowhere = { get: () => { throw new Error("not asked"); }, all: () => [], pick: () => null } as ErrandAnchors;
    expect(() => createFlightWorld({ layout: createHillTownLayout(), walkWorld: world, anchors: nowhere })).toThrow(/London plan/);
  });
});
