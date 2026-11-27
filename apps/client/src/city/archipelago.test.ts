import { describe, expect, it } from "vitest";
import * as THREE from "three";
import {
  ARCHIPELAGO, Archipelago, DEFAULT_ISLANDS, archipelagoPlacements, archipelagoReach, islandAt, islandMatrix, islandsAskedFor,
} from "./archipelago";
import { buildAmbient } from "./ambient";
import { buildAnimals } from "./animals";
import { buildCity } from "./buildCity";
import { ATMOSPHERE, fogOutDistance } from "./atmosphere";
import { batchPlacements, setDetailReach } from "./kit";
import { createCityLayout } from "./layout";
import { buildResidents, RESIDENT_VIEW_DISTANCE } from "./residents";
import { createHillTownWalkWorld } from "../courier/walkWorld";

describe("where the islands go", () => {
  it("puts the home island at the origin and the copies round a ring, apart from each other and from every preset camera", () => {
    for (let count = 1; count <= ARCHIPELAGO.max; count += 1) {
      const placements = archipelagoPlacements(count);
      expect(placements).toHaveLength(count);
      expect(placements[0]).toEqual({ id: "home", x: 0, z: 0, rotation: 0 });
      for (const copy of placements.slice(1)) expect(Math.hypot(copy.x, copy.z)).toBeCloseTo(ARCHIPELAGO.ring, 6);
      for (let i = 0; i < count; i += 1) for (let j = i + 1; j < count; j += 1) {
        const a = placements[i]!, b = placements[j]!;
        // Open water between every two islands.
        expect(Math.hypot(a.x - b.x, a.z - b.z), `${a.id} and ${b.id}`).toBeGreaterThan(2 * ARCHIPELAGO.reach + 200);
      }
      // The title and overview cameras circle up to 820 units out (portrait screens included): a copy never comes
      // within 100 units of that circle, so none can pass in front of the lens.
      for (const copy of placements.slice(1)) expect(Math.hypot(copy.x, copy.z) - ARCHIPELAGO.reach).toBeGreaterThan(820 + 100);
      // No two copies turned alike.
      expect(new Set(placements.slice(1).map((p) => p.rotation.toFixed(3))).size).toBe(count - 1);
    }
    expect(archipelagoPlacements(5)).toEqual(archipelagoPlacements(5));
    expect(archipelagoPlacements(0)).toHaveLength(1);
    expect(archipelagoPlacements(99)).toHaveLength(ARCHIPELAGO.max);
    expect(archipelagoPlacements(Number.NaN)).toHaveLength(1);
  });

  it("reads the islands asked for from the page's query, within limits", () => {
    expect(islandsAskedFor("")).toBe(DEFAULT_ISLANDS);
    expect(islandsAskedFor("?islands=5")).toBe(5);
    expect(islandsAskedFor("?debug=1&islands=3")).toBe(3);
    expect(islandsAskedFor("?islands=0")).toBe(1);
    expect(islandsAskedFor("?islands=40")).toBe(ARCHIPELAGO.max);
    expect(islandsAskedFor("?islands=many")).toBe(DEFAULT_ISLANDS);
  });

  it("knows which island is under a point, and how far the archipelago reaches", () => {
    const placements = archipelagoPlacements(5);
    expect(islandAt(placements, 0, 0)).toBe(0);
    expect(islandAt(placements, 150, -60)).toBe(0);
    expect(islandAt(placements, placements[3]!.x + 100, placements[3]!.z)).toBe(3);
    expect(islandAt(placements, 600, 0)).toBe(-1);
    expect(archipelagoReach(placements.slice(0, 1))).toBe(ARCHIPELAGO.reach);
    expect(archipelagoReach(placements)).toBeCloseTo(ARCHIPELAGO.ring + ARCHIPELAGO.reach, 6);
    // A point in a copy's own frame lands where the copy's matrix says.
    const corner = new THREE.Vector3(100, 0, 0).applyMatrix4(islandMatrix(placements[2]!));
    expect(islandAt(placements, corner.x, corner.z)).toBe(2);
  });
});

describe("an archipelago of five islands", () => {
  const layout = createCityLayout();
  const city = buildCity(layout);
  const world = new THREE.Scene();
  world.add(city.group);
  const ambient = buildAmbient(city.palette, createHillTownWalkWorld(layout), layout);
  world.add(ambient.group);
  const residents = buildResidents(city.palette, layout);
  world.add(residents.group);
  const animals = buildAnimals(city.palette, layout);
  world.add(animals.group);
  const placements = archipelagoPlacements(5);

  /** What the scene holds: every geometry and material, and how many things draw. */
  const inventory = () => {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    let draws = 0;
    world.traverse((object) => {
      if (!(object instanceof THREE.Mesh || object instanceof THREE.Points)) return;
      geometries.add(object.geometry);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
      draws += 1;
    });
    return { geometries, materials, draws };
  };
  const before = inventory();
  const vertices = city.islandBatches.map((batch) => batch.geometry.getAttribute("position").count);

  /** Triangles the island batches would draw for `camera` (the painted pass), in all and from each placement. */
  const drawnBy = (camera: THREE.Camera) => {
    camera.updateMatrixWorld(true);
    let triangles = 0;
    const placementsDrawn = new Set<number>();
    const byPlacement = new Map<number, number>();
    for (const batch of city.islandBatches) {
      batch.onBeforeRender(null as never, world, camera, batch.geometry, batch.material as THREE.Material, null as never);
      const lists = batch as unknown as { _multiDrawCount: number; _multiDrawCounts: Int32Array; _indirectTexture: THREE.DataTexture };
      const chunks = batchPlacements(batch).chunks;
      const ids = lists._indirectTexture.image.data as unknown as Uint32Array;
      for (let i = 0; i < lists._multiDrawCount; i += 1) {
        const placement = Math.floor(ids[i]! / chunks);
        triangles += lists._multiDrawCounts[i]! / 3;
        placementsDrawn.add(placement);
        byPlacement.set(placement, (byPlacement.get(placement) ?? 0) + lists._multiDrawCounts[i]! / 3);
      }
    }
    return { triangles, placements: placementsDrawn, byPlacement };
  };
  /** The title view's camera (CityScene: 600 out, 1.14 down from straight above), turned to `azimuth`. */
  const titleCamera = (azimuth: number) => {
    const camera = new THREE.PerspectiveCamera(34, 16 / 9, 2, 7000);
    camera.position.setFromSphericalCoords(600, 1.14, azimuth);
    camera.lookAt(0, 0, 0);
    return camera;
  };
  /** A walker's camera at the spawn street, looking north up it. */
  const streetCamera = () => {
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.6, 7000);
    camera.position.set(-150, 6, -6);
    camera.lookAt(-150, 4, -80);
    return camera;
  };
  /** An overview camera flown to island `index`. */
  const overviewOf = (index: number) => {
    const p = placements[index]!;
    const camera = new THREE.PerspectiveCamera(34, 16 / 9, 2, 7000);
    camera.position.set(p.x, 0, p.z).add(new THREE.Vector3().setFromSphericalCoords(520, 1.08, 0.7));
    camera.lookAt(p.x, 20, p.z);
    return camera;
  };
  const homeOnly = { title: [0, 1.5, 3, 4.5].map((a) => drawnBy(titleCamera(a)).triangles), street: drawnBy(streetCamera()).triangles };

  /** All of one island in view: the home island's whole static scenery, from the title camera. */
  const wholeIsland = homeOnly.title[0]!;
  const islandDraws = before.draws;

  let clock = 0;
  // Every reading of the loader's clock takes half a millisecond: three readings to a slice, so about two slices fit
  // in each frame's 3 ms budget.
  const archipelago = new Archipelago({ world, city, ambient, residents, animals, placements, now: () => (clock += 0.5) });
  const title = titleCamera(0);

  it("waits out the first frames, then makes the copies a few slices a frame, showing each only once whole", () => {
    expect(archipelago.stats).toMatchObject({ loaded: 1, planned: 5, peopled: 0 });
    const queued = archipelago.stats.pending;
    expect(queued).toBe(4 * (city.islandBatches.length + 1));
    for (let frame = 0; frame < ARCHIPELAGO.startAfterFrames; frame += 1) archipelago.update(frame / 60, false, title, null);
    expect(archipelago.stats.pending).toBe(queued);
    let frames = 0;
    while (!archipelago.complete && frames < 400) {
      const pending = archipelago.stats.pending;
      archipelago.update(frames / 60, false, title, null);
      frames += 1;
      // A few slices a frame, never the whole queue at once.
      expect(pending - archipelago.stats.pending).toBeGreaterThanOrEqual(1);
      expect(pending - archipelago.stats.pending).toBeLessThanOrEqual(3);
      // Nothing of a copy is drawn until all of it is there.
      const loaded = archipelago.stats.loaded;
      for (let index = loaded; index < placements.length; index += 1) expect(drawnBy(overviewOf(index)).placements.has(index)).toBe(false);
    }
    expect(archipelago.stats).toMatchObject({ loaded: 5, pending: 0 });
    expect(frames).toBeGreaterThan(20);
  });

  it("adds no geometry, material or vertex: the copies are the home island's own scenery placed again", () => {
    const after = inventory();
    for (const geometry of after.geometries) expect(before.geometries.has(geometry)).toBe(true);
    expect(after.materials).toEqual(before.materials);
    city.islandBatches.forEach((batch, index) => {
      expect(batch.geometry.getAttribute("position").count).toBe(vertices[index]);
      expect(batchPlacements(batch).placements).toBe(5);
    });
    // Streets and houses draw in the same calls as before; each copy adds only its grass, pennants and smoke.
    expect(after.draws - islandDraws).toBe(4 * 3);
    expect(city.sea!.scale.x).toBeGreaterThan((ARCHIPELAGO.ring + ARCHIPELAGO.reach) / 1600);
  });

  it("draws each copy where it stands, turned its own way", () => {
    for (let index = 1; index < placements.length; index += 1) {
      // The overview of a copy shows all of it (other islands may show far behind it).
      const drawn = drawnBy(overviewOf(index));
      expect(drawn.byPlacement.get(index)).toBe(wholeIsland);
      const expected = islandMatrix(placements[index]!).elements;
      const batch = city.islandBatches[0]!;
      const chunks = batchPlacements(batch).chunks;
      const lists = batch as unknown as { _multiDrawCount: number; _indirectTexture: THREE.DataTexture };
      batch.onBeforeRender(null as never, world, overviewOf(index), batch.geometry, batch.material as THREE.Material, null as never);
      const ids = Array.from((lists._indirectTexture.image.data as unknown as Uint32Array).slice(0, lists._multiDrawCount));
      const id = ids.find((each) => Math.floor(each / chunks) === index)!;
      const placed = batch.getMatrixAt(id, new THREE.Matrix4()).elements;
      expected.forEach((value, i) => expect(placed[i]).toBeCloseTo(value, 4));
    }
  });

  it("keeps what each view draws within budget: at most one copy whole in the title view, fogged copies bare", () => {
    for (const azimuth of [0, 1.5, 3, 4.5]) {
      const drawn = drawnBy(titleCamera(azimuth));
      expect(drawn.placements.has(0)).toBe(true);
      expect(drawn.triangles).toBeLessThanOrEqual(homeOnly.title[0]! + wholeIsland * 1.02);
    }
    setDetailReach(fogOutDistance(ATMOSPHERE.street.fogDensity));
    try {
      // Walking, a copy far out in the haze keeps its silhouette (a quarter of its triangles or less), not its detail.
      expect(drawnBy(streetCamera()).triangles).toBeLessThanOrEqual(homeOnly.street + wholeIsland * 0.25);
    } finally {
      setDetailReach(Infinity);
    }
  });

  it("makes a copy's people only once the camera comes near, a few at a time, from the home island's own figures", () => {
    // From the title view nobody on a copy is near enough to be seen: none are made.
    for (let frame = 0; frame < 30; frame += 1) archipelago.update(frame / 60, false, title, null);
    expect(archipelago.stats.peopled).toBe(0);
    const visit = overviewOf(1);
    expect(visit.position.distanceTo(new THREE.Vector3(placements[1]!.x, 0, placements[1]!.z)) - ARCHIPELAGO.reach).toBeLessThan(RESIDENT_VIEW_DISTANCE);
    archipelago.update(1, false, visit, null);
    const queued = archipelago.stats.pending;
    expect(queued).toBe(Math.ceil(residents.agents.length / ARCHIPELAGO.peoplePerSlice) + 1);
    let frames = 0;
    while (archipelago.stats.pending > 0 && frames < 50) { archipelago.update(1 + frames / 60, false, visit, null); frames += 1; }
    expect(archipelago.stats.peopled).toBe(1);
    expect(frames).toBeGreaterThanOrEqual(Math.ceil(queued / 3));
    // Every person and pet on the copy is drawn from a home figure's geometry: nothing was built again.
    const homeGeometries = new Set<THREE.BufferGeometry>();
    for (const root of [residents.group, animals.group]) root.traverse((object) => { if (object instanceof THREE.SkinnedMesh) homeGeometries.add(object.geometry); });
    const copied: THREE.SkinnedMesh[] = [];
    world.getObjectByName("island-1 life")!.traverse((object) => { if (object instanceof THREE.SkinnedMesh) copied.push(object); });
    expect(copied).toHaveLength(residents.agents.length + animals.agents.length);
    for (const mesh of copied) expect(homeGeometries.has(mesh.geometry)).toBe(true);
    // ...each with a skeleton of its own, so they move on their own.
    expect(new Set(copied.map((mesh) => mesh.skeleton)).size).toBe(copied.length);
  });

  it("stops a walker on a copy at a person standing there, as at home", () => {
    const browser = residents.agents.find((agent) => agent.stationary && agent.route.kind === "path")!;
    const spot = browser.route.kind === "path" ? browser.route.points[0]! : { x: 0, z: 0 };
    const there = new THREE.Vector3(spot.x, 0, spot.z).applyMatrix4(islandMatrix(placements[1]!));
    // A walker's camera just by them (people are solid only where they are drawn, as on the home island).
    const nearby = new THREE.PerspectiveCamera(50, 16 / 9, 0.6, 7000);
    nearby.position.set(there.x + 8, 6, there.z + 8);
    nearby.lookAt(there.x, 2, there.z);
    archipelago.update(2, false, nearby, null);
    expect(archipelago.blocks(there.x, there.z, 0.4)).toBe(true);
    expect(archipelago.blocks(there.x + 6, there.z + 6, 0.4)).toBe(archipelago.blocks(there.x + 6, there.z + 6, 0.4));
    // The same spot on another copy, whose people were never made, is clear.
    const elsewhere = new THREE.Vector3(spot.x, 0, spot.z).applyMatrix4(islandMatrix(placements[2]!));
    expect(archipelago.blocks(elsewhere.x, elsewhere.z, 0.4)).toBe(false);
  });

  it("takes the copies' life out of the scene when it goes", () => {
    archipelago.dispose();
    for (const placement of placements.slice(1)) expect(world.getObjectByName(`${placement.id} life`)).toBeUndefined();
  });
});
