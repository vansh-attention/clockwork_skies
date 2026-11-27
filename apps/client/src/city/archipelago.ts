import * as THREE from "three";
import { placeBatch, setPlacementVisible } from "./kit";
import type { BuiltAmbient } from "./ambient";
import type { BuiltAnimals } from "./animals";
import { ANIMAL_VIEW_DISTANCE } from "./animals";
import type { BuiltCity } from "./buildCity";
import type { BuiltResidents } from "./residents";
import { RESIDENT_VIEW_DISTANCE } from "./residents";

/**
 * More islands: copies of the home island set round it on the sea.
 *
 * A copy is cheap by construction. Its streets and houses are the home island's own batched geometry placed once
 * more (kit placeBatch): no new geometry, no new draw call, no new shader. Its grass, pennants and smoke are the same
 * meshes again, and its people and pets are the same figures with skeletons of their own, made only once the camera
 * comes near enough to see them. Copies are made a slice at a time, within a few milliseconds of script a frame, and
 * shown only once a copy is whole, so loading them never stalls the picture.
 */

/** Where an island sits on the sea: its centre, and how far it is turned about the vertical (radians). */
export type IslandPlacement = Readonly<{ id: string; x: number; z: number; rotation: number }>;

export const ARCHIPELAGO = {
  /**
   * Copies sit on a ring this far from the home island's centre: beyond every preset camera's orbit (the title and
   * overview cameras circle 460 to 820 units out), so no copy ever passes in front of the lens, with open water
   * between neighbours.
   */
  ring: 1150,
  /** Most islands, the home island included, that one scene holds. */
  max: 9,
  /** How far an island's land and buildings reach from its centre (the plan's radius and a margin). */
  reach: 205,
  /** Script time a frame the loader may spend making copies, in milliseconds. At least one slice runs each frame. */
  budgetMs: 3,
  /**
   * People copied in one loading slice (each is a skeleton of a couple of dozen bones and a skinned mesh, most of a
   * millisecond on a laptop). Small slices pack into the frame's budget; a large one would overrun it on its own.
   */
  peoplePerSlice: 2,
  /**
   * Frames drawn before the copies start (or this long in milliseconds, whichever comes first, for a renderer that
   * draws a frame a second): the first frames compile shaders and upload the home island, and loading copies
   * alongside would only hide whatever they cost.
   */
  startAfterFrames: 30,
  startAfterMs: 1000,
  /** The sea stretches this far beyond the outermost island. */
  seaMargin: 900,
} as const;

const TAU = Math.PI * 2;

/** Islands in a scene unless the page asks for more (`?islands=5`). */
export const DEFAULT_ISLANDS = 1;

/** How many islands a page asks for in its query (`islands=N`), or DEFAULT_ISLANDS; always 1 to ARCHIPELAGO.max. */
export function islandsAskedFor(search: string): number {
  const asked = Number(new URLSearchParams(search).get("islands") ?? DEFAULT_ISLANDS);
  return Math.min(ARCHIPELAGO.max, Math.max(1, Math.round(Number.isFinite(asked) ? asked : DEFAULT_ISLANDS)));
}

/** `count` islands (1 to ARCHIPELAGO.max): the home island at the origin, the rest round a ring, each turned its own way. */
export function archipelagoPlacements(count: number): IslandPlacement[] {
  const total = Math.min(ARCHIPELAGO.max, Math.max(1, Math.round(Number.isFinite(count) ? count : 1)));
  const placements: IslandPlacement[] = [{ id: "home", x: 0, z: 0, rotation: 0 }];
  const copies = total - 1;
  for (let i = 0; i < copies; i += 1) {
    // Evenly round the ring, starting a little off north so none sits square behind the title view's first frame.
    const bearing = 0.45 + (i / copies) * TAU;
    placements.push({
      id: `island-${i + 1}`,
      x: Math.sin(bearing) * ARCHIPELAGO.ring,
      z: -Math.cos(bearing) * ARCHIPELAGO.ring,
      // Golden-angle turns: no two copies face the same way, so the sea never shows the same street twice.
      rotation: THREE.MathUtils.euclideanModulo((i + 1) * 2.39996, TAU),
    });
  }
  return placements;
}

/** From the island's own frame to the sea's. */
export function islandMatrix(placement: IslandPlacement): THREE.Matrix4 {
  return new THREE.Matrix4().makeRotationY(placement.rotation).setPosition(placement.x, 0, placement.z);
}

/** The island (index into `placements`) whose land is under (x, z), or -1 over open sea. */
export function islandAt(placements: readonly IslandPlacement[], x: number, z: number): number {
  for (let i = 0; i < placements.length; i += 1) {
    const p = placements[i]!;
    if (Math.hypot(x - p.x, z - p.z) <= ARCHIPELAGO.reach) return i;
  }
  return -1;
}

/** How far out from the home island's centre the archipelago reaches. */
export function archipelagoReach(placements: readonly IslandPlacement[]): number {
  return placements.reduce<number>((reach, p) => Math.max(reach, Math.hypot(p.x, p.z) + ARCHIPELAGO.reach), ARCHIPELAGO.reach);
}

export type ArchipelagoOptions = {
  /** Where copies' life (grass, smoke, people) is added. */
  world: THREE.Object3D;
  city: BuiltCity;
  ambient: BuiltAmbient;
  residents: BuiltResidents;
  animals: BuiltAnimals;
  placements: readonly IslandPlacement[];
  budgetMs?: number;
  startAfterFrames?: number;
  /** Milliseconds, for the loader's budget (tests can pass their own clock). */
  now?: () => number;
};

type Copy = {
  placement: IslandPlacement;
  matrix: THREE.Matrix4;
  inverse: THREE.Matrix4;
  /** The copy's land in the sea's frame, for culling its life as a whole. */
  sphere: THREE.Sphere;
  /** Its grass, pennants, smoke, people and pets, placed with the island. */
  group: THREE.Group;
  /** Each island batch's placement number for this copy (filled in as the batches are placed). */
  placements: number[];
  shown: boolean;
  residents: BuiltResidents | null;
  animals: BuiltAnimals | null;
  peopleQueued: boolean;
};

type Slice = { label: string; run: () => void };

export type ArchipelagoStats = {
  /** Islands placed and shown, the home island included. */
  loaded: number;
  /** Islands asked for, the home island included. */
  planned: number;
  /** Copies whose people and pets have been made. */
  peopled: number;
  /** Slices waiting. */
  pending: number;
  /** The longest single loading slice so far, and the most loading script time spent in one frame (ms). */
  longestSliceMs: number;
  longestFrameMs: number;
  /** What that longest slice was making. */
  slowestSlice: string;
  /**
   * Nine slices in ten took no longer than this (ms). Steadier than the longest when the machine is busy elsewhere (a
   * software renderer competing for the processor can pause any slice).
   */
  sliceP90Ms: number;
};

export class Archipelago {
  readonly placements: readonly IslandPlacement[];
  private readonly copies: Copy[] = [];
  private readonly queue: Slice[] = [];
  private readonly now: () => number;
  private readonly budgetMs: number;
  private readonly frustum = new THREE.Frustum();
  private readonly projection = new THREE.Matrix4();
  private readonly eye = new THREE.Vector3();
  private readonly viewpoint = new THREE.Vector3();
  private readonly localPoint = { x: 0, z: 0 };
  private longestSliceMs = 0;
  private longestFrameMs = 0;
  private slowestSlice = "";
  private readonly sliceTimes: number[] = [];
  /** The 90th-percentile slice time, worked out again only when more slices have run (a probe may read stats every frame). */
  private p90 = { count: 0, ms: 0 };
  /** Frames still to draw before loading starts, and when the waiting began. */
  private wait: number;
  private waitStart: number | null = null;

  constructor(private readonly options: ArchipelagoOptions) {
    this.placements = options.placements.length > 0 ? options.placements : archipelagoPlacements(1);
    this.now = options.now ?? (() => performance.now());
    this.budgetMs = options.budgetMs ?? ARCHIPELAGO.budgetMs;
    this.wait = options.startAfterFrames ?? ARCHIPELAGO.startAfterFrames;
    const batches = options.city.islandBatches;
    // Room for every copy in each batch up front: one reallocation now rather than one per copy while loading.
    const islands = this.placements.length;
    for (const batch of batches) {
      const needed = batch.instanceCount * islands;
      if (batch.maxInstanceCount < needed) batch.setInstanceCount(needed);
    }
    // One sea for all, wide enough to surround the outermost island with open water.
    const sea = options.city.sea;
    if (sea) sea.scale.setScalar(Math.max(1, (archipelagoReach(this.placements) + ARCHIPELAGO.seaMargin) / 1600));
    for (const placement of this.placements.slice(1)) this.plan(placement);
  }

  get stats(): ArchipelagoStats {
    return {
      loaded: 1 + this.copies.filter((copy) => copy.shown).length,
      planned: this.placements.length,
      peopled: this.copies.filter((copy) => copy.residents !== null).length,
      pending: this.queue.length,
      longestSliceMs: this.longestSliceMs,
      longestFrameMs: this.longestFrameMs,
      slowestSlice: this.slowestSlice,
      sliceP90Ms: this.sliceP90(),
    };
  }

  private sliceP90(): number {
    if (this.p90.count !== this.sliceTimes.length) {
      const sorted = [...this.sliceTimes].sort((a, b) => a - b);
      this.p90 = { count: sorted.length, ms: sorted.length ? sorted[Math.floor(sorted.length * 0.9)]! : 0 };
    }
    return this.p90.ms;
  }

  /** Whether every island asked for is placed and shown. */
  get complete(): boolean { return this.copies.every((copy) => copy.shown); }

  /** The island under (x, z), or -1 over open sea. */
  islandAt(x: number, z: number): number { return islandAt(this.placements, x, z); }

  /** The island whose centre is nearest (x, z): the one an overview camera looking there is showing. */
  nearestIsland(x: number, z: number): IslandPlacement {
    let best = this.placements[0]!;
    for (const placement of this.placements) {
      if (Math.hypot(x - placement.x, z - placement.z) < Math.hypot(x - best.x, z - best.z)) best = placement;
    }
    return best;
  }

  /**
   * Once a frame: load a little more (within the budget), show each copy's life only while its island is in view, and
   * make a copy's people once the camera comes near enough to see them. `courier` is where the walker is (sea frame).
   */
  update(time: number, reduced: boolean, camera: THREE.Camera, courier: Readonly<{ x: number; z: number }> | null): void {
    this.load();
    if (this.copies.length === 0) return;
    camera.updateMatrixWorld();
    this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projection, camera.coordinateSystem);
    const eye = camera.getWorldPosition(this.eye);
    for (const copy of this.copies) {
      if (!copy.shown) continue;
      copy.group.visible = this.frustum.intersectsSphere(copy.sphere);
      const distance = Math.hypot(eye.x - copy.placement.x, eye.z - copy.placement.z) - ARCHIPELAGO.reach;
      // People are drawn out to RESIDENT_VIEW_DISTANCE: make a copy's townsfolk a little before anyone could be seen.
      if (!copy.peopleQueued && distance < RESIDENT_VIEW_DISTANCE + 60) this.queuePeople(copy);
      const near = distance <= Math.max(RESIDENT_VIEW_DISTANCE, ANIMAL_VIEW_DISTANCE);
      if (copy.residents) copy.residents.group.visible = near;
      if (copy.animals) copy.animals.group.visible = near;
      // Too far to see anyone: routes run on the scene clock, so nothing is lost by not moving them now.
      if (!near || !copy.group.visible) continue;
      const viewpoint = this.viewpoint.copy(eye).applyMatrix4(copy.inverse);
      const walker = courier ? { ...this.toLocal(copy, courier) } : null;
      copy.residents?.update(time, reduced, viewpoint, walker);
      copy.animals?.update(time, reduced, viewpoint);
    }
  }

  /** Whether a body of `radius` at (x, z) (sea frame) would touch a person or pet on a copy. */
  blocks(x: number, z: number, radius: number): boolean {
    for (const copy of this.copies) {
      if (!copy.residents || Math.hypot(x - copy.placement.x, z - copy.placement.z) > ARCHIPELAGO.reach + radius) continue;
      const at = this.toLocal(copy, { x, z });
      if (copy.residents.blocks(at.x, at.z, radius) || (copy.animals?.blocks(at.x, at.z, radius) ?? false)) return true;
    }
    return false;
  }

  dispose(): void {
    this.queue.length = 0;
    for (const copy of this.copies) {
      copy.residents?.dispose();
      copy.animals?.dispose();
      copy.group.removeFromParent();
    }
  }

  /** Queue the slices that make one copy: its batches one by one (hidden), then its life, then show it whole. */
  private plan(placement: IslandPlacement): void {
    const { options } = this;
    const batches = options.city.islandBatches;
    const matrix = islandMatrix(placement);
    const group = new THREE.Group();
    group.name = `${placement.id} life`;
    group.matrixAutoUpdate = false;
    group.matrix.copy(matrix);
    group.visible = false;
    const copy: Copy = {
      placement, matrix, inverse: matrix.clone().invert(), group, placements: [], shown: false,
      sphere: new THREE.Sphere(new THREE.Vector3(placement.x, 20, placement.z), ARCHIPELAGO.reach + 40),
      residents: null, animals: null, peopleQueued: false,
    };
    this.copies.push(copy);
    for (const batch of batches) {
      this.queue.push({ label: `${placement.id} ${batch.name}`, run: () => {
        const number = placeBatch(batch, matrix);
        setPlacementVisible(batch, number, false);
        copy.placements.push(number);
      } });
    }
    this.queue.push({ label: `${placement.id} shown`, run: () => {
      group.add(options.ambient.replicate());
      batches.forEach((batch, index) => setPlacementVisible(batch, copy.placements[index]!, true));
      group.updateMatrixWorld(true);
      options.world.add(group);
      copy.shown = true;
    } });
  }

  private toLocal(copy: Copy, point: Readonly<{ x: number; z: number }>): { x: number; z: number } {
    const e = copy.inverse.elements;
    // A turn about the vertical and a move: x' = m00 x + m02 z + m03, z' = m20 x + m22 z + m23 (column-major).
    this.localPoint.x = e[0]! * point.x + e[8]! * point.z + e[12]!;
    this.localPoint.z = e[2]! * point.x + e[10]! * point.z + e[14]!;
    return this.localPoint;
  }

  private queuePeople(copy: Copy): void {
    copy.peopleQueued = true;
    const step = this.options.residents.replicateGradually(ARCHIPELAGO.peoplePerSlice);
    const slices = Math.max(1, Math.ceil(this.options.residents.agents.length / ARCHIPELAGO.peoplePerSlice));
    for (let slice = 1; slice <= slices; slice += 1) {
      this.queue.push({ label: `${copy.placement.id} residents ${slice}/${slices}`, run: () => {
        const residents = step();
        if (!residents) return;
        residents.group.visible = false;
        copy.group.add(residents.group);
        copy.residents = residents;
      } });
    }
    this.queue.push({ label: `${copy.placement.id} animals`, run: () => {
      const animals = this.options.animals.replicate();
      animals.group.visible = false;
      copy.group.add(animals.group);
      copy.animals = animals;
    } });
  }

  private load(): void {
    if (this.queue.length === 0) return;
    if (this.wait > 0) {
      const now = this.now();
      this.waitStart ??= now;
      if (now - this.waitStart < ARCHIPELAGO.startAfterMs) { this.wait -= 1; return; }
      this.wait = 0;
    }
    const start = this.now();
    let ran = 0;
    while (this.queue.length > 0 && (ran === 0 || this.now() - start < this.budgetMs)) {
      const slice = this.queue.shift()!;
      const began = this.now();
      slice.run();
      const took = this.now() - began;
      if (took > this.longestSliceMs) { this.longestSliceMs = took; this.slowestSlice = slice.label; }
      this.sliceTimes.push(took);
      ran += 1;
    }
    this.longestFrameMs = Math.max(this.longestFrameMs, this.now() - start);
  }
}
