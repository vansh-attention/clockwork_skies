import type { Vec3 } from "@clockwork/shared";
import type { AnimalAgent } from "../city/animals";
import { DISTRICTS, type DistrictKind } from "../city/districts";
import { FURNITURE_SIZE, createStreetFurniture, type CityLayout, type Landmark } from "../city/layout";
import { nearestOnPolyline, type LondonPlan, type PlanBridge } from "../city/londonPlan";
import { getLandmarkSolids, landmarkPoint } from "../city/londonSolids";
import type { ResidentAgent } from "../city/residents";
import { chooseIslandSpawn } from "../courier/CourierController";
import { standable } from "../courier/walkTo";
import { WALK } from "../courier/walker";
import type { WalkWorld } from "../courier/walkWorld";
import { ANCHOR_IDS, type AnchorId, type AnchorLookup, type ErrandAnchor } from "./types";

/**
 * Where each step of the ten errands happens, found on the island as it is really built.
 *
 * Nothing here is a typed-in coordinate where the thing exists in the data: the islanders are residents picked by id,
 * the cats and the corgi are the town's own pets, the pillar box is a real postbox, and the bridges, the quay and the
 * river's mouth are read from the plan's river. Each anchor also carries a spot she can really stand on (`stand`):
 * clear of walls and furniture for her whole body, on walkable ground, off every resident's beat and outside every
 * pet, so a click on the place can walk her there and E can be offered when she arrives.
 */

type Point = { x: number; z: number };

export type AnchorSources = {
  layout: CityLayout;
  /** The home island's walk world (createHillTownWalkWorld(layout)): the same one she walks in. */
  walkWorld: WalkWorld;
  /** The town's people as they were seeded (createResidentAgents, or BuiltResidents.agents). */
  residents: readonly ResidentAgent[];
  /** The town's pets (createAnimalAgents, or BuiltAnimals.agents). */
  animals: readonly AnimalAgent[];
};

export type ErrandAnchors = {
  /** The anchor for an id; throws for an id that is not in ANCHOR_IDS. */
  get: AnchorLookup;
  /** Every anchor, in ANCHOR_IDS order. */
  all(): readonly ErrandAnchor[];
  /**
   * The anchor a click's ray lands on (island-local origin and direction, any length), or null. A click counts when
   * the ray passes within a person's reach of the place: of its spot on the ground for something flat, of the whole
   * figure for an islander or a pet, of the whole beat for a walker. Of several, the nearest clump to the eye wins,
   * and in it the one the click was nearest the middle of; of two at the very same place ("quay-view" and "mooring")
   * the later in the story. `among` narrows the choice to those ids: pass the active step's places when only they
   * should answer, because without it a neighbour that is not wanted now can take the click.
   */
  pick(from: Readonly<Vec3>, direction: Readonly<Vec3>, among?: readonly AnchorId[]): ErrandAnchor | null;
};

/**
 * The nine islanders, by the resident each one is. Casting follows the seeded looks: the standing ones (slots 2 and
 * 3) are men, and the two elders, Old Wren and Nan Pearl, are walkers with a beat of their own.
 */
export const CAST = {
  "Old Wren": "resident-2-0",
  "Alfie": "resident-2-2",
  "Mr Fenn": "resident-5-2",
  "Mr Quince": "resident-6-2",
  "Mr Linnet": "resident-0-2",
  "Nan Pearl": "resident-7-1",
  "Kit": "resident-1-2",
  "Gaffer Reed": "resident-3-2",
  "Mr Tolliver": "resident-4-3",
} as const;
export type CastName = keyof typeof CAST;

/** How near she must come, by kind of place (ErrandAnchor.radius). A walker's is half the beat plus `beat`. */
export const ANCHOR_RADIUS = { person: 4, thing: 4, pet: 3.5, page: 1.6, square: 1.3, bridge: 4, visit: 6, beat: 3 } as const;
/** One chalked hopscotch square's side. */
export const CHALK_SQUARE = 2.2;
/** The plane rides this far down-river of Tower Bridge's centre line. */
export const MOORING_PAST_BRIDGE = 18;

/**
 * The room a stand keeps from the living: this far from a resident (and from every point of a walker's beat, so she
 * never stops one by standing in the way: residents.ts MAKE_WAY), and this far from a pet.
 */
const KEEP_CLEAR = { person: 1.7, pet: 1.5 } as const;
/** She stands this far in front of whoever she has come to see, and this far to the side of a walker's beat. */
const TALKING_DISTANCE = { person: 2.2, pet: 2, beat: 2.4, thing: 2.5 } as const;
/** A stand is kept this far inside its anchor's radius, so arriving on it always counts. */
const STAND_INSET = 0.3;
/**
 * A click is judged against a line through the place: a point on the ground for something flat, an upright as tall
 * as the thing for whatever stands there, a walker's beat at chest height. The ray must pass within `reach` of it
 * (or the anchor's own radius, if that is less). Places entered within `clump` of the first along the ray are told
 * apart by which the ray passes nearest; anything farther back is hidden behind them.
 */
const PICK = { reach: 2.6, clump: 5.2, person: 1.8, pet: 0.6, sack: 0.6, door: 3, chest: 1 } as const;

/** A line a click is judged against, end to end, island-local. */
type PickLine = readonly [ax: number, ay: number, az: number, bx: number, by: number, bz: number];

/**
 * How near a ray (from `o` along the unit direction `u`, never backwards) passes to a line, and how far along the ray
 * that is. The usual closest points of two segments, with the ray's far end left open.
 */
function approach(o: Readonly<Vec3>, ux: number, uy: number, uz: number, line: PickLine): { miss: number; along: number } {
  const [ax, ay, az, bx, by, bz] = line;
  const vx = bx - ax, vy = by - ay, vz = bz - az;
  const wx = o.x - ax, wy = o.y - ay, wz = o.z - az;
  const b = ux * vx + uy * vy + uz * vz, c = vx * vx + vy * vy + vz * vz;
  const d = ux * wx + uy * wy + uz * wz, e = vx * wx + vy * wy + vz * wz;
  let along = Math.max(0, -d), share = 0;
  if (c > 1e-12) {
    const spread = c - b * b;
    along = spread > 1e-12 ? Math.max(0, (b * e - c * d) / spread) : 0;
    share = (b * along + e) / c;
    if (share < 0) { share = 0; along = Math.max(0, -d); }
    else if (share > 1) { share = 1; along = Math.max(0, b - d); }
  }
  return { miss: Math.hypot(wx + ux * along - vx * share, wy + uy * along - vy * share, wz + uz * along - vz * share), along };
}

// --- the river, the mooring and the quay ---------------------------------------------------------------------------

/** A point on the river's centre line and the unit direction down-river (toward the mouth) there. */
export type RiverPoint = { x: number; z: number; tx: number; tz: number };

/**
 * The river from Tower Bridge down to the sea: `at(s)` is the centre line `s` units down-river of the bridge's own
 * centre line (carried straight on past the plan's last river point, out over open sea), and `mouth` is how far the
 * plan's river runs. Down-river is toward whichever end of the river is nearer the bridge: Tower Bridge is the last
 * crossing before the sea.
 */
export function riverBelowTowerBridge(plan: LondonPlan): { bridge: PlanBridge; at(s: number): RiverPoint; mouth: number } {
  const bridge = plan.bridges.find((candidate) => candidate.id === "tower-bridge") ?? plan.bridges[plan.bridges.length - 1];
  const points = plan.river.points;
  if (!bridge || points.length < 2) throw new Error("riverBelowTowerBridge: the plan has no bridge over a river");
  const foot = nearestOnPolyline(bridge, points);
  const span = (i: number) => Math.hypot(points[i + 1]!.x - points[i]!.x, points[i + 1]!.z - points[i]!.z);
  let before = span(foot.segment) * foot.t;
  for (let i = 0; i < foot.segment; i += 1) before += span(i);
  let after = span(foot.segment) * (1 - foot.t);
  for (let i = foot.segment + 1; i < points.length - 1; i += 1) after += span(i);
  // The river's points in down-river order, starting at the bridge's foot on the centre line.
  const down = after <= before ? points.slice(foot.segment + 1) : points.slice(0, foot.segment + 1).reverse();
  const line = [{ x: foot.x, z: foot.z }, ...down].filter((point, i, all) => i === 0 || Math.hypot(point.x - all[i - 1]!.x, point.z - all[i - 1]!.z) > 1e-6);
  if (line.length < 2) throw new Error("riverBelowTowerBridge: the river ends under the bridge");
  return {
    bridge,
    mouth: Math.min(before, after),
    at(s: number): RiverPoint {
      let left = Math.max(0, s);
      for (let i = 1; i < line.length; i += 1) {
        const a = line[i - 1]!, b = line[i]!;
        const length = Math.hypot(b.x - a.x, b.z - a.z);
        const tx = (b.x - a.x) / length, tz = (b.z - a.z) / length;
        // The last stretch carries on in a straight line past its end.
        if (left <= length || i === line.length - 1) return { x: a.x + tx * left, z: a.z + tz * left, tx, tz };
        left -= length;
      }
      return { x: line[0]!.x, z: line[0]!.z, tx: 1, tz: 0 };
    },
  };
}

/**
 * Where the mail plane rides: on the river's centre line a little below Tower Bridge, nose down-river toward the sea.
 * `yaw` is a flight heading (0 north, a quarter turn east: forward is (sin yaw, −cos yaw)).
 */
export function riverMooring(plan: LondonPlan): RiverPoint & { yaw: number } {
  const point = riverBelowTowerBridge(plan).at(MOORING_PAST_BRIDGE);
  return { ...point, yaw: Math.atan2(point.tx, -point.tz) };
}

// --- reading the town ----------------------------------------------------------------------------------------------

/** Where a resident is found: where a standing one stands, or the middle of a walker's beat, and the beat itself. */
function residentPlace(agent: ResidentAgent): Point & { beat: readonly Point[]; half: number } {
  const { route } = agent;
  if (route.kind === "arc") {
    const at = (bearing: number): Point => ({ x: Math.sin(bearing) * route.radius, z: -Math.cos(bearing) * route.radius });
    const swing = route.radius > 0 ? route.halfArc / route.radius : 0;
    const beat = route.halfArc > 0 ? [at(route.bearing - swing), at(route.bearing), at(route.bearing + swing)] : [at(route.bearing)];
    return { ...at(route.bearing), beat, half: route.halfArc };
  }
  const points = route.points;
  let length = 0;
  for (let i = 1; i < points.length; i += 1) length += Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.z - points[i - 1]!.z);
  let left = length / 2;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!, b = points[i]!;
    const span = Math.hypot(b.x - a.x, b.z - a.z);
    if (left <= span && span > 0) return { x: a.x + (b.x - a.x) * left / span, z: a.z + (b.z - a.z) * left / span, beat: points, half: length / 2 };
    left -= span;
  }
  return { x: points[0]!.x, z: points[0]!.z, beat: points, half: 0 };
}

/** A figure's heading (0 faces −Z, positive turns toward +X) as a unit step on the ground. */
const ahead = (heading: number): Point => ({ x: Math.sin(heading), z: -Math.cos(heading) });

const landmarkOf = (layout: CityLayout, kind: DistrictKind): Landmark | undefined =>
  layout.landmarks.find((landmark) => DISTRICTS[landmark.district]?.kind === kind);

/** A spot in a plan rectangle's own frame (kit `at`: local +X along its width, +Z along its depth). */
const inFrame = (frame: { x: number; z: number; rotation: number }, lx: number, lz: number): Point =>
  landmarkPoint({ x: frame.x, z: frame.z, bearing: 0, rotation: frame.rotation }, lx, lz);

// --- the anchors ---------------------------------------------------------------------------------------------------

export function createAnchors(sources: AnchorSources): ErrandAnchors {
  const { layout, walkWorld: world, residents, animals } = sources;
  const plan = layout.plan;
  if (!plan) throw new Error("createAnchors: the errands are set on the London plan; this layout has none");

  const people = residents.map((agent) => residentPlace(agent));
  const nearBeat = (x: number, z: number, beat: readonly Point[]) =>
    (beat.length === 1 ? Math.hypot(x - beat[0]!.x, z - beat[0]!.z) : nearestOnPolyline({ x, z }, beat).distance) < KEEP_CLEAR.person;
  /** Room for her whole body on walkable ground, with nobody standing or walking there. */
  const free = (x: number, z: number) => standable(world, x, z)
    && !people.some((person) => nearBeat(x, z, person.beat))
    && !animals.some((animal) => Math.hypot(x - animal.position.x, z - animal.position.z) < KEEP_CLEAR.pet);
  /**
   * A spot she can stand on and be walked to. The click-a-spot route search ends on its grid (whole units), so the
   * grid point nearest the spot must be open too, or a route to it would stop short.
   */
  const goodStand = (x: number, z: number) => free(x, z) && standable(world, Math.round(x), Math.round(z));

  /**
   * The spot nearest `guess`, inside the anchor's circle, that she can stand on: the guess itself when it will do,
   * else the nearest whole-unit spot, searching outward.
   */
  function findStand(place: Point, radius: number, guess: Point): Point | null {
    const reach = radius - STAND_INSET;
    const inside = (x: number, z: number) => Math.hypot(x - place.x, z - place.z) <= reach;
    if (inside(guess.x, guess.z) && goodStand(guess.x, guess.z)) return { x: guess.x, z: guess.z };
    let best: Point | null = null, bestDistance = Infinity;
    for (let x = Math.ceil(place.x - reach); x <= place.x + reach; x += 1) {
      for (let z = Math.ceil(place.z - reach); z <= place.z + reach; z += 1) {
        const distance = Math.hypot(x - guess.x, z - guess.z);
        if (distance >= bestDistance || !inside(x, z) || !goodStand(x, z)) continue;
        best = { x, z };
        bestDistance = distance;
      }
    }
    return best;
  }

  const anchors = new Map<AnchorId, ErrandAnchor>();
  /** What a click is judged against for each anchor: its spot on the ground, unless something stands there (PICK). */
  const lines = new Map<AnchorId, PickLine>();
  function add(id: AnchorId, place: Point, radius: number, guess: Point = place): ErrandAnchor {
    const stand = findStand(place, radius, guess);
    if (!stand) throw new Error(`createAnchors: nowhere to stand within ${radius} of "${id}" at (${place.x.toFixed(1)}, ${place.z.toFixed(1)})`);
    const ground = world.surfaceAt(place.x, place.z);
    const anchor: ErrandAnchor = { id, x: place.x, y: ground.walkable ? ground.height : world.surfaceAt(stand.x, stand.z).height, z: place.z, radius, stand };
    anchors.set(id, anchor);
    lines.set(id, [anchor.x, anchor.y, anchor.z, anchor.x, anchor.y, anchor.z]);
    return anchor;
  }
  /** Something this tall stands at the anchor: a click anywhere up it counts. */
  function upright(anchor: ErrandAnchor, height: number): ErrandAnchor {
    lines.set(anchor.id, [anchor.x, anchor.y, anchor.z, anchor.x, anchor.y + height, anchor.z]);
    return anchor;
  }

  // The islanders. A standing one is met face to face; a walker beside the middle of the beat, on whichever side has
  // room, so the walk goes on past her until she speaks.
  function addPerson(id: AnchorId, name: CastName): ErrandAnchor {
    const index = residents.findIndex((agent) => agent.id === CAST[name]);
    const agent = residents[index], place = people[index];
    if (!agent || !place) throw new Error(`createAnchors: ${name} (${CAST[name]}) is not among the town's residents`);
    if (agent.stationary || place.half === 0) {
      const facing = ahead(agent.facing);
      return upright(add(id, place, ANCHOR_RADIUS.person, { x: place.x + facing.x * TALKING_DISTANCE.person, z: place.z + facing.z * TALKING_DISTANCE.person }), PICK.person);
    }
    const first = place.beat[0]!, last = place.beat[place.beat.length - 1]!;
    const length = Math.hypot(last.x - first.x, last.z - first.z) || 1;
    // Beside the beat, on the side the walker's landmark lies (where `facing` looks), then the other.
    const side = { x: -(last.z - first.z) / length, z: (last.x - first.x) / length };
    const toward = ahead(agent.facing);
    const sign = side.x * toward.x + side.z * toward.z >= 0 ? 1 : -1;
    const radius = place.half + ANCHOR_RADIUS.beat;
    const beside = (way: number): Point => ({ x: place.x + side.x * way * TALKING_DISTANCE.beat, z: place.z + side.z * way * TALKING_DISTANCE.beat });
    const near = beside(sign);
    const anchor = add(id, place, radius, goodStand(near.x, near.z) ? near : goodStand(beside(-sign).x, beside(-sign).z) ? beside(-sign) : near);
    // She may be anywhere on her beat when she is clicked: the whole of it answers, at chest height.
    lines.set(id, [first.x, anchor.y + PICK.chest, first.z, last.x, anchor.y + PICK.chest, last.z]);
    return anchor;
  }

  function addPet(id: AnchorId, name: string): ErrandAnchor {
    const pet = animals.find((animal) => animal.name === name);
    if (!pet) throw new Error(`createAnchors: ${name} is not among the town's pets`);
    const facing = ahead(pet.heading);
    return upright(add(id, pet.position, ANCHOR_RADIUS.pet, { x: pet.position.x + facing.x * TALKING_DISTANCE.pet, z: pet.position.z + facing.z * TALKING_DISTANCE.pet }), PICK.pet);
  }

  // Errand 1: the pillar box nearest where she starts the day, met from the side she comes from; and Mr Fenn.
  const spawn = chooseIslandSpawn(layout, world);
  const boxes = createStreetFurniture(layout).filter((item) => item.kind === "postbox");
  const box = boxes.reduce<typeof boxes[number] | null>((best, item) =>
    !best || Math.hypot(item.x - spawn.x, item.z - spawn.z) < Math.hypot(best.x - spawn.x, best.z - spawn.z) ? item : best, null);
  if (!box) throw new Error("createAnchors: the town has no pillar box");
  {
    const away = Math.hypot(spawn.x - box.x, spawn.z - box.z) || 1;
    upright(add("pillar-box", box, ANCHOR_RADIUS.thing, { x: box.x + (spawn.x - box.x) / away * TALKING_DISTANCE.thing, z: box.z + (spawn.z - box.z) / away * TALKING_DISTANCE.thing }), FURNITURE_SIZE.postbox.height);
  }
  addPerson("palm-house", "Mr Fenn");

  // Errand 2: the market cat and the stallholder.
  addPet("marmalade", "Marmalade");
  addPerson("fish-stall", "Mr Quince");

  // Errand 3: the bandmaster; four pages blown out onto the lawn's diagonals, just clear of the bandstand; and the
  // fifth under the corgi, where she can only come as near as a pet allows.
  addPerson("bandstand", "Mr Linnet");
  {
    const park = landmarkOf(layout, "windpumps");
    if (!park) throw new Error("createAnchors: the town has no park for the waltz to blow across");
    let stage = 0;
    for (const solid of getLandmarkSolids("windpumps", park)) {
      if ("col" in solid && solid.col[3] === 0 && Math.hypot(solid.col[0], solid.col[1]) < 1e-6) stage = Math.max(stage, solid.col[2]);
    }
    const diagonals = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
    diagonals.forEach(([sx, sz], index) => {
      const id = `page-${index + 1}` as AnchorId;
      // A page lies where she can walk over it: out along the diagonal until the lawn is clear.
      for (let out = stage + WALK.radius + 1.3; out <= stage + 12; out += 0.5) {
        const spot = landmarkPoint(park, sx * out * Math.SQRT1_2, sz * out * Math.SQRT1_2);
        if (!goodStand(spot.x, spot.z)) continue;
        add(id, spot, ANCHOR_RADIUS.page);
        return;
      }
      throw new Error(`createAnchors: no clear lawn for "${id}"`);
    });
  }
  addPet("page-5", "Pippin");

  // Errand 4: Nan Pearl on her beat; the book under Socks; Alfie on the wharf (the quay itself comes below).
  addPerson("lending-shelf", "Nan Pearl");
  addPet("socks", "Socks");
  const alfie = addPerson("wharf", "Alfie");

  // Errand 5: Kit, and the far end of the Embankment (below, with the river).
  addPerson("kit", "Kit");

  // Errand 6: eight chalk squares in a row across Little London Square, with the chalked note at the row's start.
  {
    const square = plan.squares.find((candidate) => candidate.id === "clock-square") ?? plan.squares[0];
    if (!square) throw new Error("createAnchors: the plan has no square to chalk on");
    const count = 8;
    const clearance = CHALK_SQUARE * Math.SQRT1_2 + 0.5;
    const start = -(count - 1) / 2 * CHALK_SQUARE;
    const noteAt = start - CHALK_SQUARE / 2 - 1.6;
    // North of the square's middle first, then the middle, then south: the first row that lies wholly on open paving.
    const row = [-4, 0, 4, -6, 6].find((lz) => {
      if (Math.abs(lz) + CHALK_SQUARE / 2 > square.depth / 2 - 4 || -noteAt + 1 > square.width / 2) return false;
      const spots = [noteAt, ...Array.from({ length: count }, (_, i) => start + i * CHALK_SQUARE)].map((lx) => inFrame(square, lx, lz));
      return spots.every((spot) => goodStand(spot.x, spot.z) && !world.blocked(spot.x, spot.z, clearance));
    });
    if (row === undefined) throw new Error("createAnchors: no clear row for the hopscotch squares");
    add("chalk", inFrame(square, noteAt, row), ANCHOR_RADIUS.thing);
    for (let i = 0; i < count; i += 1) add(`square-${i + 1}` as AnchorId, inFrame(square, start + i * CHALK_SQUARE, row), ANCHOR_RADIUS.square);
  }

  // Errand 7: Gaffer Reed, and the big door in the middle of the power station's front (its south face).
  addPerson("yard", "Gaffer Reed");
  {
    const works = landmarkOf(layout, "workshops");
    if (!works) throw new Error("createAnchors: the town has no power station");
    let front = 0;
    for (const solid of getLandmarkSolids("workshops", works)) {
      if ("box" in solid && solid.box[4] === 0 && Math.abs(solid.box[0]) < 1e-6) front = Math.max(front, solid.box[1] + solid.box[3]);
    }
    upright(add("big-door", landmarkPoint(works, 0, front), ANCHOR_RADIUS.thing, landmarkPoint(works, 0, front + WALK.radius + 1)), PICK.door);
  }

  // Errand 8: the keeper of the bells.
  addPerson("bell-keeper", "Mr Tolliver");

  // Errand 9: the three mid-spans, where a paper boat can be let go over the middle of the stream.
  const bridgeOf = (id: string): PlanBridge => {
    const bridge = plan.bridges.find((candidate) => candidate.id === id);
    if (!bridge) throw new Error(`createAnchors: the plan has no ${id}`);
    return bridge;
  };
  add("bridge-battersea", bridgeOf("battersea-bridge"), ANCHOR_RADIUS.bridge);
  add("bridge-westminster", bridgeOf("westminster-bridge"), ANCHOR_RADIUS.bridge);
  add("bridge-tower", bridgeOf("tower-bridge"), ANCHOR_RADIUS.bridge);

  // The evening's scene cut stands her on Battersea Bridge's south foot, two units in from its end.
  {
    const bridge = bridgeOf("battersea-bridge");
    const foot = (sign: number): Point => inFrame(bridge, sign * (bridge.length / 2 - 2), 0);
    add("evening-start", foot(1).z >= foot(-1).z ? foot(1) : foot(-1), ANCHOR_RADIUS.visit);
  }

  // The river below Tower Bridge. The quay is the bank Alfie works on; the plane rides in mid-stream beside it.
  const river = riverBelowTowerBridge(plan);
  const mooring = riverMooring(plan);
  const bank = { x: -mooring.tz, z: mooring.tx };
  const quaySide = (alfie.x - mooring.x) * bank.x + (alfie.z - mooring.z) * bank.z >= 0 ? 1 : -1;
  const ashore = (from: RiverPoint, side: number, beyondEdge: number): Point => ({
    x: from.x - from.tz * side * (plan.river.halfWidth + beyondEdge), z: from.z + from.tx * side * (plan.river.halfWidth + beyondEdge),
  });
  {
    // The quay's edge nearest the plane (a step in from the water, so the place itself is quay), and the nearest
    // spot to it with room for her: where she looks at the plane (errand 4) and where she boards (errand 10).
    const edge = ashore(mooring, quaySide, 0.6);
    const standing = ashore(mooring, quaySide, WALK.radius + 0.4);
    add("quay-view", edge, ANCHOR_RADIUS.visit, standing);
    add("mooring", edge, ANCHOR_RADIUS.thing, standing);
  }
  // Old Wren, on her beat along the quay.
  addPerson("wren", "Old Wren");
  {
    // The mail sack waits on open quay beside Alfie, on the side the plane is.
    const down = Math.hypot(mooring.x - alfie.x, mooring.z - alfie.z) || 1;
    const along = { x: (mooring.x - alfie.x) / down, z: (mooring.z - alfie.z) / down };
    const tangent = along.x * mooring.tx + along.z * mooring.tz >= 0 ? 1 : -1;
    let sack: Point | null = null;
    for (const step of [2.6, 3.2, 3.8, 2, 4.4, -2.6, -3.2]) {
      for (const inland of [0, 0.8, -0.8, 1.6]) {
        const spot = { x: alfie.x + mooring.tx * tangent * step + bank.x * quaySide * inland, z: alfie.z + mooring.tz * tangent * step + bank.z * quaySide * inland };
        if (sack || !world.surfaceAt(spot.x, spot.z).walkable || world.blocked(spot.x, spot.z, 0.9)) continue;
        if (people.some((person) => nearBeat(spot.x, spot.z, person.beat))) continue;
        sack = spot;
      }
    }
    if (!sack) throw new Error("createAnchors: no room on the quay for the mail sack");
    upright(add("mail-sack", sack, ANCHOR_RADIUS.thing, { x: sack.x + bank.x * quaySide * TALKING_DISTANCE.thing, z: sack.z + bank.z * quaySide * TALKING_DISTANCE.thing }), PICK.sack);
  }
  {
    // The Embankment's end: the Victoria Embankment's own bank, followed down its riverside promenade to the last
    // paving before the island's rim, where there is only the sea ahead.
    const embankment = plan.streets.find((street) => street.id === "north-embankment");
    const tip = embankment?.points[embankment.points.length - 1];
    const side = tip ? ((tip.x - mooring.x) * bank.x + (tip.z - mooring.z) * bank.z >= 0 ? 1 : -1) : -quaySide;
    const promenade = (s: number): Point => ashore(river.at(s), side, 3);
    let last = -1;
    for (let s = MOORING_PAST_BRIDGE; s <= river.mouth + 40; s += 0.5) {
      const spot = promenade(s);
      if (goodStand(spot.x, spot.z)) last = s;
    }
    if (last < 0) throw new Error("createAnchors: the Embankment has no end she can stand on");
    add("embankment-end", promenade(last - 3), ANCHOR_RADIUS.visit, promenade(last - 1));
  }

  const ordered = ANCHOR_IDS.map((id) => {
    const anchor = anchors.get(id);
    if (!anchor) throw new Error(`createAnchors: "${id}" was never placed`);
    return anchor;
  });

  return {
    get(id) {
      const anchor = anchors.get(id);
      if (!anchor) throw new RangeError(`No errand anchor is called "${String(id)}"`);
      return anchor;
    },
    all: () => ordered,
    pick(from, direction, among) {
      const length = Math.hypot(direction.x, direction.y, direction.z);
      if (!Number.isFinite(length) || length < 1e-9 || ![from.x, from.y, from.z].every(Number.isFinite)) return null;
      const ux = direction.x / length, uy = direction.y / length, uz = direction.z / length;
      // Every place the ray passes within reach of, and how far along the ray it comes within that reach.
      const hits: { anchor: ErrandAnchor; miss: number; enter: number }[] = [];
      for (const anchor of ordered) {
        if (among && !among.includes(anchor.id)) continue;
        const reach = Math.min(anchor.radius, PICK.reach);
        const { miss, along } = approach(from, ux, uy, uz, lines.get(anchor.id)!);
        if (miss > reach) continue;
        hits.push({ anchor, miss, enter: Math.max(0, along - Math.sqrt(reach * reach - miss * miss)) });
      }
      let first = Infinity;
      for (const hit of hits) first = Math.min(first, hit.enter);
      let best: typeof hits[number] | null = null;
      for (const hit of hits) {
        // Behind the nearest clump: hidden.
        if (hit.enter > first + PICK.clump) continue;
        // The one the click was nearest the middle of; a dead heat goes to the later in the story.
        if (!best || hit.miss <= best.miss + 1e-9) best = hit;
      }
      return best ? best.anchor : null;
    },
  };
}
