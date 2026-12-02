import { MATCH_RULES, type Vec3 } from "@clockwork/shared";
import { DISTRICTS } from "../city/districts";
import { CHIMNEY_POT_HEIGHT, planeTreeCrown } from "../city/kit";
import { FURNITURE_SIZE, createStreetFurniture, type CityLayout } from "../city/layout";
import { getLandmarkSolids } from "../city/londonSolids";
import { createHomeCameraWorld } from "../courier/cameraWorld";
import type { Pad } from "../courier/outpost";
import type { SkyWorld, SolidIsland } from "../courier/skyFlight";
import type { CourierTakeoff } from "../courier/story";
import type { WalkWorld } from "../courier/walkWorld";
import { MOORING_PAST_BRIDGE, riverBelowTowerBridge, riverMooring, type ErrandAnchors } from "./anchors";
import { SKY_EDGE } from "./types";

/**
 * The mail plane's world: where she rides at her mooring, the sky she flies in, and the shape of her take-off.
 *
 * Everything is read from the island as built. The mooring is on the plan's river below Tower Bridge; the take-off
 * runs straight down the last reach of the river and out over open sea; the sky's one solid, a low dome over the
 * town, is as tall as the tallest chimney pot really is, so the flight model lifts her over the roofs and never into
 * them. The courier controller is handed `pad`, `sky`, `ashore`, `cameraFloor` and `takeoff` (story.ts
 * CourierFlight); `mooring` is for whoever draws the plane and its pontoon.
 */
export type FlightWorld = {
  /** Where the controller parks the plane. It adds its own lift to `position.y`: the plane's origin ends at `mooring.y`. */
  pad: Pad;
  sky: SkyWorld;
  /** On the quay beside the plane, facing it: where she stands when the plane is brought home. */
  ashore: { x: number; z: number; heading: number };
  /** The chase camera never goes below this: just above the water. */
  cameraFloor: number;
  takeoff: CourierTakeoff;
  /** The moored plane's own origin and heading (a flight yaw: 0 north, a quarter turn east), for its props. */
  mooring: { x: number; y: number; z: number; yaw: number };
};

/** The numbers the plane's world is cut to. Heights are above the river's water unless they say otherwise. */
export const FLIGHT_SHAPE = {
  /**
   * The moored plane's origin above the water. Her hull is 1.2 (tail) to 1.7 (nose) round that origin
   * (planeModel.ts), so it draws 0.2 to 0.7 of water like a floatplane's, with the lower wing 0.8 clear of it.
   */
  float: 1,
  /** What the controller adds to a pad's height when it parks a plane (CourierController PLANE_PAD_LIFT). */
  padLift: 1.2,
  /** The sky's floor: once flying she is never lower than this, well clear of the sea with her propeller turning. */
  floor: 7,
  /** The sky's ceiling, above the sea. */
  ceiling: 300,
  cameraFloor: 1.5,
  /** The dome's roof stands this far above the tallest thing in town (the flight model adds its own headroom of 6). */
  domeAbove: 2,
  /** The dome's solid edge comes no nearer than this to the mooring or to any of the take-off run. */
  domeClear: 12,
  /** The take-off: this long, climbing this far by the hand-over. */
  seconds: 6,
  rise: 36,
  /** The camera that watches the take-off: about this far down-river of the mooring, this high above the quay. */
  shotAhead: 32,
  shotHeight: 4.4,
} as const;

/** The flight model treats a solid as this much wider than its radius (skyFlight.ts ISLAND_MARGIN). */
const SOLID_MARGIN = 4;

/**
 * The height of the tallest thing standing on the island: a chimney pot, a landmark's tower or dome, a plane tree's
 * crown or a lamp. Read from the same data the town is drawn from.
 */
export function tallestOnIsland(layout: CityLayout): number {
  let top = 0;
  for (const house of layout.houses) {
    // kit.ts addHouse: the roof's height, a pyramid roof 1.15 as tall, and the chimney stack with its pots.
    const roof = Math.min(7, Math.max(4.5, house.depth * 0.55));
    top = Math.max(top, house.y + house.height + roof * (house.roof === "pyramid" ? 1.15 : 1));
    if (house.chimney) top = Math.max(top, house.y + house.height + roof + 1.35 + CHIMNEY_POT_HEIGHT);
  }
  for (const landmark of layout.landmarks) {
    const kind = DISTRICTS[landmark.district]?.kind;
    if (!kind) continue;
    for (const solid of getLandmarkSolids(kind, landmark)) top = Math.max(top, landmark.y + ("col" in solid ? solid.col[4] : solid.box[5]));
  }
  for (const tree of layout.trees) {
    const crown = planeTreeCrown(tree.height);
    top = Math.max(top, tree.y + (tree.round ? crown.centre + crown.halfHeight : tree.height + 4));
  }
  for (const item of createStreetFurniture(layout)) top = Math.max(top, item.y + FURNITURE_SIZE[item.kind].height);
  return top;
}

export function createFlightWorld(sources: { layout: CityLayout; walkWorld: WalkWorld; anchors: ErrandAnchors }): FlightWorld {
  const { layout, walkWorld, anchors } = sources;
  const plan = layout.plan;
  if (!plan) throw new Error("createFlightWorld: the mail plane is moored on the London plan's river; this layout has none");

  const moor = riverMooring(plan);
  const surface = walkWorld.surfaceAt(moor.x, moor.z);
  if (surface.walkable) throw new Error("createFlightWorld: the mooring is not on the water");
  const water = surface.height;
  const planeY = water + FLIGHT_SHAPE.float;
  const mooring = { x: moor.x, y: planeY, z: moor.z, yaw: moor.yaw };
  const pad: Pad = { island: "home", position: { x: moor.x, y: planeY - FLIGHT_SHAPE.padLift, z: moor.z }, yaw: moor.yaw };

  // The controller runs her run × t² along the yaw, so she starts from rest and is doing 2 × run / seconds at the
  // hand-over: the cruise speed free flight begins at.
  const run = MATCH_RULES.aircraft.cruiseSpeed * FLIGHT_SHAPE.seconds / 2;
  const release: Vec3 = { x: moor.x + moor.tx * run, y: planeY + FLIGHT_SHAPE.rise, z: moor.z + moor.tz * run };

  // One dome over the town, centred on the island, as wide as it can be without reaching the mooring or the run. Its
  // foot is below the sky's floor, so the flight model can only ever lift her over it, never push her under.
  let nearest = Infinity;
  for (let s = 0; s <= run; s += 1) nearest = Math.min(nearest, Math.hypot(moor.x + moor.tx * s, moor.z + moor.tz * s));
  const dome: SolidIsland = {
    x: 0, y: 0, z: 0,
    radius: nearest - FLIGHT_SHAPE.domeClear - SOLID_MARGIN,
    top: tallestOnIsland(layout) + FLIGHT_SHAPE.domeAbove,
    depth: 0,
  };
  const sky: SkyWorld = { islands: [dome], edgeRadius: SKY_EDGE, floor: water + FLIGHT_SHAPE.floor, ceiling: water + FLIGHT_SHAPE.ceiling };

  const quay = anchors.get("mooring").stand;
  const ashore = { x: quay.x, z: quay.z, heading: Math.atan2(moor.x - quay.x, -(moor.z - quay.z)) };

  return {
    pad, sky, ashore, mooring,
    cameraFloor: water + FLIGHT_SHAPE.cameraFloor,
    takeoff: { seconds: FLIGHT_SHAPE.seconds, run, rise: FLIGHT_SHAPE.rise, shot: chooseShot(layout, walkWorld, mooring, release) },
  };
}

/**
 * Where the camera stands to watch her go: on the north bank's riverside paving below Tower Bridge, a little above
 * head height, a short way down-river of the plane so she runs toward it, lifts and passes. The first such place that
 * is in the open, with nothing solid between it and any of the run.
 */
function chooseShot(layout: CityLayout, walkWorld: WalkWorld, mooring: FlightWorld["mooring"], release: Readonly<Vec3>): Vec3 {
  const plan = layout.plan!;
  const river = riverBelowTowerBridge(plan);
  const cameraWorld = createHomeCameraWorld(walkWorld, layout);
  // She keeps to the water for the first part of the run, then climbs to the hand-over: the line of sight is checked
  // to the mooring, to where she lifts, and along the climb.
  const start = river.at(MOORING_PAST_BRIDGE);
  const length = Math.hypot(release.x - mooring.x, release.z - mooring.z);
  const liftAt = length / 8;
  const lift: Vec3 = { x: start.x + start.tx * liftAt, y: mooring.y, z: start.z + start.tz * liftAt };
  const watched: Vec3[] = [{ x: mooring.x, y: mooring.y, z: mooring.z }, lift];
  for (let i = 1; i <= 8; i += 1) {
    watched.push({ x: lift.x + (release.x - lift.x) * i / 8, y: lift.y + (release.y - lift.y) * i / 8, z: lift.z + (release.z - lift.z) * i / 8 });
  }
  for (const ahead of [0, 4, -4, 8, -8, 12, -12, 16]) {
    for (const inland of [2.4, 3.2, 1.8, 4]) {
      const centre = river.at(MOORING_PAST_BRIDGE + FLIGHT_SHAPE.shotAhead + ahead);
      // The bank on the north (−Z) side of the stream.
      const side = centre.tx >= 0 ? -1 : 1;
      const x = centre.x - centre.tz * side * (plan.river.halfWidth + inland);
      const z = centre.z + centre.tx * side * (plan.river.halfWidth + inland);
      const ground = walkWorld.surfaceAt(x, z);
      if (!ground.walkable) continue;
      const shot: Vec3 = { x, y: ground.height + FLIGHT_SHAPE.shotHeight, z };
      // In the open (nothing solid at the spot or over it), and every watched point in plain sight.
      if (cameraWorld.clearFraction({ x, y: shot.y + 30, z }, shot) < 1) continue;
      if (watched.every((point) => cameraWorld.clearFraction(shot, point) >= 1)) return shot;
    }
  }
  throw new Error("createFlightWorld: no clear place on the bank to watch the take-off from");
}
