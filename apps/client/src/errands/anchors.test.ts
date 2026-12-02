import { describe, expect, it } from "vitest";
import { createAnimalAgents } from "../city/animals";
import { DISTRICTS } from "../city/districts";
import { FURNITURE_SIZE, createCityLayout, createHillTownLayout, createStreetFurniture } from "../city/layout";
import { nearestOnPolyline, riverAt } from "../city/londonPlan";
import { getLandmarkSolids } from "../city/londonSolids";
import { createResidentAgents, residentIdentity } from "../city/residents";
import { chooseIslandSpawn } from "../courier/CourierController";
import { findRoute, standable } from "../courier/walkTo";
import { WALK } from "../courier/walker";
import { createHillTownWalkWorld } from "../courier/walkWorld";
import { ANCHOR_RADIUS, CAST, CHALK_SQUARE, MOORING_PAST_BRIDGE, createAnchors, riverBelowTowerBridge, riverMooring } from "./anchors";
import { ANCHOR_IDS, type AnchorId, type ErrandAnchor } from "./types";

const layout = createCityLayout();
const plan = layout.plan!;
const world = createHillTownWalkWorld(layout);
const residents = createResidentAgents(layout);
const animals = createAnimalAgents(layout);
const anchors = createAnchors({ layout, walkWorld: world, residents, animals });
const spawn = chooseIslandSpawn(layout, world);
const furniture = createStreetFurniture(layout);

const between = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
const resident = (id: string) => residents.find((agent) => agent.id === id)!;
/** A resident's beat: one point for someone standing, the walked line for a walker. */
const beatOf = (id: string) => {
  const route = resident(id).route;
  if (route.kind !== "path") throw new Error("London residents walk paths");
  return route.points;
};
const offBeat = (point: { x: number; z: number }, beat: readonly { x: number; z: number }[]) =>
  beat.length === 1 ? between(point, beat[0]!) : nearestOnPolyline(point, beat).distance;
const pet = (name: string) => animals.find((animal) => animal.name === name)!;
const squares = () => Array.from({ length: 8 }, (_, i) => anchors.get(`square-${i + 1}` as AnchorId));

describe("the errands' places", () => {
  it("has one anchor for every id, in the contract's order", () => {
    expect(anchors.all().map((anchor) => anchor.id)).toEqual([...ANCHOR_IDS]);
    for (const id of ANCHOR_IDS) expect(anchors.get(id).id).toBe(id);
    expect(anchors.all()).toBe(anchors.all());
    expect(() => anchors.get("the-moon" as AnchorId)).toThrow(/the-moon/);
  });

  it("is the same every time it is built", () => {
    expect(createAnchors({ layout, walkWorld: world, residents, animals }).all()).toEqual(anchors.all());
  });

  it("gives every anchor a spot she can really stand on, inside its radius", () => {
    for (const anchor of anchors.all()) {
      const { stand } = anchor;
      expect(world.surfaceAt(stand.x, stand.z).walkable, anchor.id).toBe(true);
      expect(world.blocked(stand.x, stand.z, WALK.radius), anchor.id).toBe(false);
      expect(between(anchor, stand), anchor.id).toBeLessThan(anchor.radius);
      // Her feet are on the ground the anchor says it is at, give or take a kerb.
      expect(Math.abs(world.surfaceAt(stand.x, stand.z).height - anchor.y), anchor.id).toBeLessThan(0.4);
    }
  });

  it("stands her clear of everyone: outside each resident's body and beat, and outside each pet", () => {
    for (const anchor of anchors.all()) {
      for (const agent of residents) {
        const beat = beatOf(agent.id);
        // Their body (residents.ts RESIDENT_BODY 0.5 × scale) and hers against people (0.45), and a walker's way.
        expect(offBeat(anchor.stand, beat), `${anchor.id} and ${agent.id}`).toBeGreaterThan(0.5 * agent.scale + 0.45 + 0.5);
        if (!agent.stationary) expect(offBeat(anchor.stand, beat), `${anchor.id} in ${agent.id}'s way`).toBeGreaterThan(1.1 + 0.45);
      }
      for (const animal of animals) expect(between(anchor.stand, animal.position), `${anchor.id} and ${animal.name}`).toBeGreaterThan(0.72 * animal.scale + 0.45 + 0.3);
    }
  });

  it("can be walked to from where the day starts: a route reaches every stand exactly", () => {
    for (const anchor of anchors.all()) {
      const route = findRoute(world, spawn, anchor.stand);
      expect(route?.reached, anchor.id).toBe(true);
      const end = route!.points[route!.points.length - 1]!;
      expect(between(end, anchor.stand), anchor.id).toBeLessThan(1e-9);
    }
  });

  it("uses the radii the errands were written for", () => {
    const radius = (id: AnchorId) => anchors.get(id).radius;
    for (const id of ["palm-house", "fish-stall", "bandstand", "wharf", "kit", "yard", "bell-keeper"] as const) expect(radius(id), id).toBe(4);
    for (const id of ["pillar-box", "chalk", "big-door", "mail-sack", "mooring"] as const) expect(radius(id), id).toBe(4);
    for (const id of ["marmalade", "socks"] as const) expect(radius(id), id).toBe(3.5);
    for (const id of ["page-1", "page-2", "page-3", "page-4"] as const) expect(radius(id), id).toBe(1.6);
    for (const square of squares()) expect(square.radius, square.id).toBe(1.3);
    for (const id of ["bridge-battersea", "bridge-westminster", "bridge-tower"] as const) expect(radius(id), id).toBe(4);
    for (const id of ["quay-view", "embankment-end", "evening-start"] as const) expect(radius(id), id).toBe(6);
    expect(ANCHOR_RADIUS).toMatchObject({ person: 4, thing: 4, pet: 3.5, page: 1.6, square: 1.3, bridge: 4, visit: 6 });
  });
});

describe("the cast", () => {
  it("is the nine residents the story names", () => {
    expect(CAST).toEqual({
      "Old Wren": "resident-2-0", "Alfie": "resident-2-2", "Mr Fenn": "resident-5-2", "Mr Quince": "resident-6-2",
      "Mr Linnet": "resident-0-2", "Nan Pearl": "resident-7-1", "Kit": "resident-1-2", "Gaffer Reed": "resident-3-2",
      "Mr Tolliver": "resident-4-3",
    });
    expect(new Set(Object.values(CAST)).size).toBe(9);
    for (const [name, id] of Object.entries(CAST)) expect(resident(id), name).toBeDefined();
  });

  it("has two walkers, Old Wren and Nan Pearl, and seven who stand where they are", () => {
    for (const [name, id] of Object.entries(CAST)) {
      const walker = name === "Old Wren" || name === "Nan Pearl";
      expect(resident(id).stationary, name).toBe(!walker);
      expect(beatOf(id).length, name).toBe(walker ? 2 : 1);
    }
  });

  it("fits the seeded looks: the two elders are walking women, the standing seven are men, and Kit is young", () => {
    const identity = (id: string) => residentIdentity(resident(id), residents.indexOf(resident(id)));
    expect(identity(CAST["Old Wren"])).toMatchObject({ gender: "woman", age: "older" });
    expect(identity(CAST["Nan Pearl"])).toMatchObject({ gender: "woman", age: "older" });
    for (const name of ["Alfie", "Mr Fenn", "Mr Quince", "Mr Linnet", "Kit", "Gaffer Reed", "Mr Tolliver"] as const) {
      expect(identity(CAST[name]).gender, name).toBe("man");
    }
    expect(identity(CAST.Kit).age).toBe("young");
  });

  it("puts each standing islander's anchor on them, with her stood in front of them rather than inside", () => {
    const standing: [AnchorId, keyof typeof CAST][] = [
      ["wharf", "Alfie"], ["palm-house", "Mr Fenn"], ["fish-stall", "Mr Quince"], ["bandstand", "Mr Linnet"],
      ["kit", "Kit"], ["yard", "Gaffer Reed"], ["bell-keeper", "Mr Tolliver"],
    ];
    for (const [id, name] of standing) {
      const anchor = anchors.get(id), place = beatOf(CAST[name])[0]!;
      expect(between(anchor, place), name).toBeLessThan(1e-9);
      expect(between(anchor.stand, place), name).toBeGreaterThan(1.6);
      expect(between(anchor.stand, place), name).toBeLessThan(anchor.radius);
    }
  });

  it("puts a walker's anchor at the middle of her beat, wide enough to take it all in, with her stood beside it", () => {
    const walkers: [AnchorId, keyof typeof CAST][] = [["wren", "Old Wren"], ["lending-shelf", "Nan Pearl"]];
    for (const [id, name] of walkers) {
      const anchor = anchors.get(id), [a, b] = beatOf(CAST[name]) as [{ x: number; z: number }, { x: number; z: number }];
      expect(anchor.x, name).toBeCloseTo((a.x + b.x) / 2, 9);
      expect(anchor.z, name).toBeCloseTo((a.z + b.z) / 2, 9);
      expect(anchor.radius, name).toBeCloseTo(between(a, b) / 2 + 3, 9);
      // Wherever she is on her beat, she is inside the circle.
      expect(between(anchor, a), name).toBeLessThan(anchor.radius);
      expect(between(anchor, b), name).toBeLessThan(anchor.radius);
      expect(offBeat(anchor.stand, [a, b]), name).toBeGreaterThan(1.6);
    }
  });
});

describe("the things and the pets", () => {
  it("binds the pillar box to the real postbox nearest the spawn", () => {
    const boxes = furniture.filter((item) => item.kind === "postbox");
    const nearest = boxes.reduce((best, item) => (between(item, spawn) < between(best, spawn) ? item : best));
    const anchor = anchors.get("pillar-box");
    expect(between(anchor, nearest)).toBeLessThan(1e-9);
    // Close enough to be the first thing she does, and met from the side she walks up on.
    expect(between(anchor, spawn)).toBeLessThan(30);
    expect(between(anchor.stand, spawn)).toBeLessThan(between(anchor, spawn));
  });

  it("puts the cats' anchors on the cats and the fifth page under the corgi", () => {
    for (const [id, name] of [["marmalade", "Marmalade"], ["socks", "Socks"], ["page-5", "Pippin"]] as const) {
      const anchor = anchors.get(id), animal = pet(name);
      expect(between(anchor, animal.position), name).toBeLessThan(1e-9);
      expect(anchor.radius, name).toBe(3.5);
      expect(between(anchor.stand, animal.position), name).toBeGreaterThan(1.4);
    }
    expect(pet("Marmalade").species).toBe("cat");
    expect(pet("Socks").species).toBe("cat");
    expect(pet("Pippin").breed).toBe("corgi");
  });

  it("lays four pages on the park's lawn diagonals, each where she can walk over it, clear of the bandstand", () => {
    const park = layout.landmarks.find((landmark) => DISTRICTS[landmark.district]!.kind === "windpumps")!;
    const stage = Math.max(...getLandmarkSolids("windpumps", park).map((solid) => ("col" in solid && solid.col[3] === 0 ? solid.col[2] : 0)));
    const corners = new Set<string>();
    for (const id of ["page-1", "page-2", "page-3", "page-4"] as const) {
      const page = anchors.get(id);
      const dx = page.x - park.x, dz = page.z - park.z;
      expect(Math.abs(Math.abs(dx) - Math.abs(dz)), id).toBeLessThan(1e-9);
      expect(Math.hypot(dx, dz), id).toBeGreaterThan(stage + WALK.radius);
      expect(Math.hypot(dx, dz), id).toBeLessThan(stage + 6);
      expect(page.stand, id).toEqual({ x: page.x, z: page.z });
      corners.add(`${Math.sign(dx)},${Math.sign(dz)}`);
    }
    expect(corners.size).toBe(4);
    // No two lawn pages can be gathered from one spot, and standing on one does not also lift the corgi's.
    const lawn = (["page-1", "page-2", "page-3", "page-4"] as const).map((id) => anchors.get(id));
    for (const a of lawn) for (const b of lawn) if (a !== b) expect(between(a, b), `${a.id} and ${b.id}`).toBeGreaterThan(a.radius + b.radius);
    const fifth = anchors.get("page-5");
    for (const page of lawn) expect(between(page.stand, fifth), page.id).toBeGreaterThan(fifth.radius);
  });

  it("puts the big door in the middle of the power station's south face, with her stood outside it", () => {
    const works = layout.landmarks.find((landmark) => DISTRICTS[landmark.district]!.kind === "workshops")!;
    const door = anchors.get("big-door");
    expect(door.x).toBeCloseTo(works.x, 9);
    expect(door.z).toBeGreaterThan(works.z);
    // On the wall: a body's width south of it is open ground, a body's width north of it is inside the hall.
    expect(world.blocked(door.x, door.z - 1, 0.5)).toBe(true);
    expect(door.stand.z).toBeGreaterThan(door.z + WALK.radius);
    expect(Math.abs(door.stand.x - door.x)).toBeLessThan(1);
  });
});

describe("the hopscotch squares", () => {
  const row = squares();
  const square = plan.squares.find((candidate) => candidate.id === "clock-square")!;

  it("are a straight row of eight 2.2-unit squares in Little London Square, in order along it", () => {
    expect(square.name).toBe("Little London Square");
    for (let i = 1; i < row.length; i += 1) {
      expect(row[i]!.x - row[i - 1]!.x, row[i]!.id).toBeCloseTo(CHALK_SQUARE, 9);
      expect(row[i]!.z, row[i]!.id).toBeCloseTo(row[0]!.z, 9);
    }
    expect(CHALK_SQUARE).toBe(2.2);
    for (const anchor of row) {
      expect(Math.abs(anchor.x - square.x) + CHALK_SQUARE / 2, anchor.id).toBeLessThan(square.width / 2);
      expect(Math.abs(anchor.z - square.z) + CHALK_SQUARE / 2, anchor.id).toBeLessThan(square.depth / 2);
      expect(anchor.stand, anchor.id).toEqual({ x: anchor.x, z: anchor.z });
    }
    // The row is centred across the square.
    expect((row[0]!.x + row[7]!.x) / 2).toBeCloseTo(square.x, 9);
  });

  it("do not overlap any furniture, tree or wall", () => {
    const corner = CHALK_SQUARE * Math.SQRT1_2;
    for (const anchor of row) {
      for (const item of furniture) {
        const size = FURNITURE_SIZE[item.kind];
        expect(between(anchor, item), `${anchor.id} and a ${item.kind}`).toBeGreaterThan(corner + Math.hypot(size.halfX, size.halfZ));
      }
      for (const tree of layout.trees) expect(between(anchor, tree), `${anchor.id} and a tree`).toBeGreaterThan(corner + 1.6);
      // Nothing solid of any kind within the square's own corners.
      expect(world.blocked(anchor.x, anchor.z, corner), anchor.id).toBe(false);
    }
  });

  it("have the chalked note beside the row's first square, not on it", () => {
    const note = anchors.get("chalk");
    expect(note.z).toBeCloseTo(row[0]!.z, 9);
    expect(note.x).toBeLessThan(row[0]!.x - CHALK_SQUARE / 2);
    expect(between(note, row[0]!)).toBeLessThan(note.radius);
    // Reading the note does not put her on a square.
    for (const anchor of row) expect(between(note.stand, anchor), anchor.id).toBeGreaterThan(anchor.radius);
  });
});

describe("the river's places", () => {
  const mooring = riverMooring(plan);
  const tower = plan.bridges.find((bridge) => bridge.id === "tower-bridge")!;

  it("moors the plane on the river's centre line about 18 units east of Tower Bridge, nose toward the sea", () => {
    expect(riverAt(mooring.x, mooring.z, plan).distance).toBeLessThan(1e-9);
    expect(between(mooring, tower)).toBeCloseTo(MOORING_PAST_BRIDGE, 6);
    expect(MOORING_PAST_BRIDGE).toBe(18);
    expect(mooring.x).toBeGreaterThan(tower.x);
    expect(between(mooring, { x: 132, z: 70 })).toBeLessThan(1);
    expect(mooring.yaw * 180 / Math.PI).toBeGreaterThan(95);
    expect(mooring.yaw * 180 / Math.PI).toBeLessThan(99);
    // Forward is (sin yaw, −cos yaw): down-river, away from the island's middle.
    expect(Math.sin(mooring.yaw)).toBeCloseTo(mooring.tx, 9);
    expect(-Math.cos(mooring.yaw)).toBeCloseTo(mooring.tz, 9);
    expect(mooring.x * mooring.tx + mooring.z * mooring.tz).toBeGreaterThan(0);
    expect(world.surfaceAt(mooring.x, mooring.z).walkable).toBe(false);
  });

  it("follows the river from the bridge to its mouth and straight on out to sea", () => {
    const river = riverBelowTowerBridge(plan);
    expect(river.bridge.id).toBe("tower-bridge");
    expect(between(river.at(0), tower)).toBeLessThan(1e-9);
    const last = plan.river.points[plan.river.points.length - 1]!;
    expect(between(river.at(river.mouth), last)).toBeLessThan(1e-6);
    const beyond = river.at(river.mouth + 100);
    expect(between(beyond, last)).toBeCloseTo(100, 6);
    expect(Math.hypot(beyond.x, beyond.z)).toBeGreaterThan(plan.radius);
  });

  it("puts each bridge's anchor on its mid-span, over the middle of the stream", () => {
    for (const [id, bridgeId] of [["bridge-battersea", "battersea-bridge"], ["bridge-westminster", "westminster-bridge"], ["bridge-tower", "tower-bridge"]] as const) {
      const anchor = anchors.get(id), bridge = plan.bridges.find((candidate) => candidate.id === bridgeId)!;
      expect(between(anchor, bridge), id).toBeLessThan(1e-9);
      expect(between(anchor.stand, bridge), id).toBeLessThan(1e-9);
      expect(riverAt(anchor.x, anchor.z, plan).distance, id).toBeLessThan(1);
    }
    // West to east, as the errand lists them.
    expect(anchors.get("bridge-battersea").x).toBeLessThan(anchors.get("bridge-westminster").x);
    expect(anchors.get("bridge-westminster").x).toBeLessThan(anchors.get("bridge-tower").x);
  });

  it("starts the evening on Battersea Bridge's south foot", () => {
    const anchor = anchors.get("evening-start"), bridge = plan.bridges.find((candidate) => candidate.id === "battersea-bridge")!;
    expect(anchor.z).toBeGreaterThan(bridge.z);
    expect(between(anchor, bridge)).toBeCloseTo(bridge.length / 2 - 2, 6);
    expect(between(anchor, { x: -92.5, z: 79 })).toBeLessThan(2);
    // On dry land, south of the water.
    expect(riverAt(anchor.x, anchor.z, plan).distance).toBeGreaterThan(plan.river.halfWidth + WALK.radius);
  });

  it("puts the look at the plane and the boarding spot on the edge of Alfie's quay, nearest the plane", () => {
    const alfie = beatOf(CAST.Alfie)[0]!;
    for (const id of ["quay-view", "mooring"] as const) {
      const anchor = anchors.get(id);
      // On the quay's edge: a step in from the water, straight across from the plane.
      expect(riverAt(anchor.x, anchor.z, plan).distance, id).toBeCloseTo(plan.river.halfWidth + 0.6, 6);
      expect(between(anchor, mooring), id).toBeCloseTo(plan.river.halfWidth + 0.6, 6);
      // The same bank as Alfie (the south one).
      expect(Math.sign(anchor.z - mooring.z), id).toBe(Math.sign(alfie.z - mooring.z));
      expect(between(anchor.stand, mooring), id).toBeLessThan(plan.river.halfWidth + 4);
    }
    expect(anchors.get("mooring").stand).toEqual(anchors.get("quay-view").stand);
    // Handing Alfie the book does not also count as the look: she has to walk on to the edge.
    expect(between(anchors.get("wharf").stand, anchors.get("quay-view"))).toBeGreaterThan(anchors.get("quay-view").radius + 1);
  });

  it("leaves the mail sack on open quay beside Alfie, short of the boarding spot", () => {
    const sack = anchors.get("mail-sack"), alfie = beatOf(CAST.Alfie)[0]!;
    expect(between(sack, alfie)).toBeGreaterThan(1.7);
    expect(between(sack, alfie)).toBeLessThan(5);
    expect(world.surfaceAt(sack.x, sack.z).walkable).toBe(true);
    expect(world.blocked(sack.x, sack.z, 0.9)).toBe(false);
    // On the plane's side of him.
    expect(between(sack, mooring)).toBeLessThan(between(alfie, mooring));
    expect(between(sack.stand, anchors.get("mooring"))).toBeGreaterThan(anchors.get("mooring").radius);
  });

  it("ends the Embankment on the north bank's last paving before the rim, east of Tower Bridge", () => {
    const end = anchors.get("embankment-end");
    expect(end.x).toBeGreaterThan(tower.x + 40);
    expect(end.z).toBeLessThan(riverAt(end.x, end.z, plan).z);
    expect(riverAt(end.x, end.z, plan).distance).toBeCloseTo(plan.river.halfWidth + 3, 6);
    // As far east as she can go: within a few steps of the rim she cannot pass.
    expect(Math.hypot(end.stand.x, end.stand.z)).toBeGreaterThan(plan.radius - 12);
    expect(standable(world, end.stand.x + 4 * mooring.tx, end.stand.z + 4 * mooring.tz)).toBe(false);
    expect(between(end, { x: 170, z: 62 })).toBeLessThan(6);
  });
});

describe("picking an anchor with a click", () => {
  const up = (anchor: ErrandAnchor, height: number) => ({ x: anchor.x, y: anchor.y + height, z: anchor.z });
  const toward = (from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }) => ({ x: to.x - from.x, y: to.y - from.y, z: to.z - from.z });

  it("hits each anchor from straight above it", () => {
    for (const anchor of anchors.all()) {
      expect(anchors.pick(up(anchor, 40), { x: 0, y: -1, z: 0 }, [anchor.id])?.id, anchor.id).toBe(anchor.id);
    }
  });

  it("hits an islander from where the camera sits, a little behind and above her", () => {
    const fenn = anchors.get("palm-house");
    const camera = { x: fenn.x - 14, y: fenn.y + 6, z: fenn.z + 3 };
    expect(anchors.pick(camera, toward(camera, up(fenn, 1.8)))?.id).toBe("palm-house");
    // A click on the paving at a chalk square lands on that square.
    const square = anchors.get("square-5");
    const eye = { x: square.x, y: square.y + 7, z: square.z + 16 };
    expect(anchors.pick(eye, toward(eye, up(square, 0)), ["square-5"])?.id).toBe("square-5");
  });

  it("takes a direction of any length", () => {
    const kit = anchors.get("kit");
    const eye = { x: kit.x + 10, y: kit.y + 5, z: kit.z + 10 };
    const direction = toward(eye, up(kit, 1.5));
    expect(anchors.pick(eye, { x: direction.x * 40, y: direction.y * 40, z: direction.z * 40 })?.id).toBe("kit");
  });

  it("misses the sky, empty ground, and anything behind the click", () => {
    const fenn = anchors.get("palm-house");
    const camera = { x: fenn.x - 14, y: fenn.y + 6, z: fenn.z + 3 };
    expect(anchors.pick(camera, { x: 0, y: 1, z: 0 })).toBeNull();
    const direction = toward(camera, up(fenn, 1.8));
    expect(anchors.pick(camera, { x: -direction.x, y: -direction.y, z: -direction.z })).toBeNull();
    // Open grass far from every place.
    const nowhere = { x: 150, y: 0, z: -120 };
    for (const anchor of anchors.all()) expect(between(anchor, nowhere), anchor.id).toBeGreaterThan(20);
    expect(anchors.pick({ x: nowhere.x, y: 30, z: nowhere.z }, { x: 0, y: -1, z: 0 })).toBeNull();
    // A click on the ground a few steps to one side of someone is an ordinary walk, not them.
    expect(anchors.pick({ x: fenn.x + 3.5, y: 30, z: fenn.z }, { x: 0, y: -1, z: 0 }, ["palm-house"])).toBeNull();
  });

  it("answers null for a ray that is not a ray", () => {
    const origin = up(anchors.get("kit"), 10);
    expect(anchors.pick(origin, { x: 0, y: 0, z: 0 })).toBeNull();
    expect(anchors.pick(origin, { x: Number.NaN, y: -1, z: 0 })).toBeNull();
    expect(anchors.pick({ x: Number.NaN, y: 0, z: 0 }, { x: 0, y: -1, z: 0 })).toBeNull();
  });

  it("picks the nearest along the ray when it passes through two", () => {
    const first = anchors.get("square-1"), last = anchors.get("square-8");
    // Skimming along the row from the west: square 1 is met first; from the east, square 8.
    const west = { x: first.x - 10, y: first.y + 0.6, z: first.z };
    expect(anchors.pick(west, { x: 1, y: 0, z: 0 }, ["square-1", "square-8"])?.id).toBe("square-1");
    const east = { x: last.x + 10, y: last.y + 0.6, z: last.z };
    expect(anchors.pick(east, { x: -1, y: 0, z: 0 }, ["square-1", "square-8"])?.id).toBe("square-8");
  });

  it("finds a walker anywhere on her beat, not only at its middle", () => {
    for (const [id, name] of [["wren", "Old Wren"], ["lending-shelf", "Nan Pearl"]] as const) {
      const anchor = anchors.get(id), beat = beatOf(CAST[name]);
      for (const end of [beat[0]!, beat[beat.length - 1]!]) {
        // A click on her head as she turns at the end of her beat, seen from a little behind and above.
        const head = { x: end.x, y: anchor.y + 3.4, z: end.z };
        const eye = { x: end.x + 4, y: anchor.y + 9, z: end.z + 12 };
        expect(anchors.pick(eye, toward(eye, head))?.id, name).toBe(id);
        expect(between(end, anchor), name).toBeGreaterThan(2.6);
      }
      // A click on the ground well off the line she walks is not her.
      const beside = { x: anchor.x, y: anchor.y + 30, z: anchor.z + 4.5 };
      expect(anchors.pick(beside, { x: 0, y: -1, z: 0 }, [id]), name).toBeNull();
    }
  });

  it("tells overlapping neighbours apart by which the click was nearest the middle of", () => {
    // The chalk squares' circles overlap (2.2 apart, 1.3 each): a slanting click between two goes to the nearer.
    const fifth = anchors.get("square-5"), sixth = anchors.get("square-6");
    const eye = { x: fifth.x - 9, y: fifth.y + 7, z: fifth.z + 12 };
    const on = (x: number) => anchors.pick(eye, toward(eye, { x, y: fifth.y, z: fifth.z }))?.id;
    expect(on(fifth.x)).toBe("square-5");
    expect(on(fifth.x + 0.8)).toBe("square-5");
    expect(on(fifth.x + 1.4)).toBe("square-6");
    expect(on(sixth.x)).toBe("square-6");
  });

  it("hides whatever stands well behind the first thing the click meets", () => {
    // Along the line from the cat to the stallholder, low: from the cat's side it is the cat, from his side it is him.
    const cat = anchors.get("marmalade"), man = anchors.get("fish-stall");
    const apart = between(cat, man);
    expect(apart).toBeGreaterThan(5.2 + 1);
    const step = { x: (man.x - cat.x) / apart, z: (man.z - cat.z) / apart };
    const beforeCat = { x: cat.x - step.x * 12, y: cat.y + 0.5, z: cat.z - step.z * 12 };
    expect(anchors.pick(beforeCat, { x: step.x, y: 0, z: step.z })?.id).toBe("marmalade");
    const beyondMan = { x: man.x + step.x * 12, y: man.y + 0.5, z: man.z + step.z * 12 };
    expect(anchors.pick(beyondMan, { x: -step.x, y: 0, z: -step.z })?.id).toBe("fish-stall");
  });

  it("can be narrowed to the places that matter now", () => {
    // The look at the plane and the boarding spot are one place. Unasked, the later in the story answers; which is
    // meant at any moment is the caller's to say.
    const quay = anchors.get("mooring");
    const above = up(quay, 30), down = { x: 0, y: -1, z: 0 };
    expect(anchors.pick(above, down)?.id).toBe("mooring");
    expect(anchors.pick(above, down, ["mooring"])?.id).toBe("mooring");
    expect(anchors.pick(above, down, ["quay-view"])?.id).toBe("quay-view");
    expect(anchors.pick(above, down, ["kit"])).toBeNull();
    expect(anchors.pick(above, down, [])).toBeNull();
  });
});

describe("createAnchors on the wrong ground", () => {
  it("says so when the layout is not the London plan", () => {
    const hill = createHillTownLayout();
    expect(() => createAnchors({ layout: hill, walkWorld: world, residents, animals })).toThrow(/London plan/);
  });

  it("names whoever is missing from the town", () => {
    const withoutKit = residents.filter((agent) => agent.id !== CAST.Kit);
    expect(() => createAnchors({ layout, walkWorld: world, residents: withoutKit, animals })).toThrow(/Kit \(resident-1-2\)/);
    expect(() => createAnchors({ layout, walkWorld: world, residents, animals: animals.filter((animal) => animal.name !== "Socks") })).toThrow(/Socks/);
  });
});
