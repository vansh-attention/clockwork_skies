import { describe, expect, it } from "vitest";
import { WALK, createWalker, stepWalker, type Walker } from "./walker";
import type { WalkWorld } from "./walkWorld";
import { ROUTE, RouteFollower, findRoute, lineOfSight, nearestStandable, standable, stoppingDistance, type Point } from "./walkTo";

const DT = 1 / 60;
const flat = (blocked: WalkWorld["blocked"]): WalkWorld => ({ surfaceAt: () => ({ height: 0, walkable: true }), blocked });
const open = flat(() => false);
/** A wall across the way at z = −10 from x = −20 to 20, with open ground round its ends. */
const wall = flat((x, z, r) => Math.abs(z + 10) < 0.5 + r && Math.abs(x) < 20 + r);
/** A closed square pen round (0, −30): walls 6 units out, 1 unit thick. */
const pen = flat((x, z, r) => Math.abs(Math.max(Math.abs(x), Math.abs(z + 30)) - 6) < 0.5 + r);

/** Walk her along `route` the way the controller does: one steer per fixed step, keys let go once she is close. */
function follow(walker: Walker, world: WalkWorld, points: Point[], seconds = 20) {
  const route = new RouteFollower(points);
  for (let i = 0; i < seconds / DT; i += 1) {
    const way = route.steer(walker.x, walker.z, walker.speed);
    const input = way ? { forward: -way.dz, strafe: way.dx, run: false, cameraYaw: 0 } : { forward: 0, strafe: 0, run: false, cameraYaw: 0 };
    stepWalker(walker, input, DT, world);
    expect(world.blocked(walker.x, walker.z, WALK.radius)).toBe(false);
  }
}

describe("walkTo: click a spot", () => {
  it("a clear way is a straight line, and she stops on the spot", () => {
    const route = findRoute(open, { x: 0, z: 0 }, { x: 6, z: -25 })!;
    expect(route.points).toHaveLength(2);
    expect(route.reached).toBe(true);
    const walker = createWalker(0, 0, open);
    follow(walker, open, route.points);
    expect(Math.hypot(walker.x - 6, walker.z + 25)).toBeLessThan(0.3);
    expect(walker.speed).toBeLessThan(0.05);
  });

  it("finds a way round a wall, and every leg of it is walkable", () => {
    const route = findRoute(wall, { x: 0, z: 0 }, { x: 0, z: -20 })!;
    expect(route.reached).toBe(true);
    expect(route.points.length).toBeGreaterThan(2);
    for (let i = 0; i + 1 < route.points.length; i += 1) expect(lineOfSight(wall, route.points[i]!, route.points[i + 1]!)).toBe(true);
    const walker = createWalker(0, 0, wall);
    follow(walker, wall, route.points, 30);
    expect(Math.hypot(walker.x, walker.z + 20)).toBeLessThan(0.3);
  });

  it("an unreachable spot sends her to the nearest open ground instead", () => {
    const route = findRoute(pen, { x: 0, z: 0 }, { x: 0, z: -30 })!;
    expect(route.reached).toBe(false);
    const end = route.points[route.points.length - 1]!;
    expect(standable(pen, end.x, end.z)).toBe(true);
    // Up against the pen's near side, not somewhere far off.
    expect(Math.hypot(end.x, end.z + 30)).toBeLessThan(10);
  });

  it("re-planning round someone in the way: a busy spot shuts the straight line, but only for that search", () => {
    // Someone standing on the straight line, 10 units ahead.
    const person = (x: number, z: number) => Math.hypot(x, z + 10) < 2;
    const round = findRoute(open, { x: 0, z: 0 }, { x: 0, z: -20 }, person)!;
    expect(round.reached).toBe(true);
    expect(round.points.length).toBeGreaterThan(2);
    for (const p of round.points) expect(person(p.x, p.z)).toBe(false);
    // The walk world itself is untouched: without them the way is straight again.
    expect(findRoute(open, { x: 0, z: 0 }, { x: 0, z: -20 })!.points).toHaveLength(2);
  });

  it("a clicked spot inside something moves to the nearest ground she can stand on", () => {
    const spot = nearestStandable(wall, 0, -10)!;
    expect(standable(wall, spot.x, spot.z)).toBe(true);
    expect(Math.hypot(spot.x, spot.z + 10)).toBeLessThanOrEqual(ROUTE.settle);
    expect(Math.hypot(spot.x, spot.z + 10)).toBeLessThan(3);
  });

  it("lets go where the walker's own stop carries her onto the spot", () => {
    expect(stoppingDistance(WALK.walkSpeed)).toBeCloseTo((WALK.walkSpeed * 2) / WALK.brake, 9);
    const walker = createWalker(0, 0, open);
    const route = new RouteFollower([{ x: 0, z: 0 }, { x: 0, z: -40 }]);
    let released = false;
    for (let i = 0; i < 20 / DT; i += 1) {
      const way = route.steer(walker.x, walker.z, walker.speed);
      if (!way) released = true;
      stepWalker(walker, way ? { forward: -way.dz, strafe: way.dx, run: false, cameraYaw: 0 } : { forward: 0, strafe: 0, run: false, cameraYaw: 0 }, DT, open);
    }
    expect(released).toBe(true);
    expect(Math.abs(walker.z + 40)).toBeLessThan(0.3);
  });
});
