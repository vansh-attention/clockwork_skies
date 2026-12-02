import type { WalkWorld } from "./walkWorld";
import { WALK } from "./walker";

/**
 * Click a spot and she walks there (the approved plan's Stage 3): finding a way round houses, and following it.
 * Pure functions over the walk world, so the routes are the walker's own: a cell is open where her whole body fits on
 * walkable ground, and two cells join where the ground between them changes by no more than a step.
 *
 * - findRoute: weighted A* over a grid of ROUTE.cell units, eight ways with no corner cutting, the cells judged only
 *   as the search reaches them (no grid to build up front). It is capped; when the target cannot be reached, the
 *   route ends at the open cell nearest to it. The route is then straightened by line of sight.
 * - RouteFollower: which way she should head each step, aiming a little ahead along the route, and when to let go so
 *   the walker's own approved stop brings her to rest on the spot.
 */

export type Point = { x: number; z: number };

export const ROUTE = {
  /** Grid spacing (units). */
  cell: 1,
  /** The search grid reaches at most this many cells either side of the midpoint of start and target. */
  reach: 320,
  /** Cells the search may open before it settles for the nearest it found. */
  maxExpanded: 80_000,
  /** Line-of-sight checks sample the ground this often (units). */
  sample: 0.5,
  /** She aims at the route point this far ahead of her (units). */
  lookAhead: 2,
  /** A click this close to her does nothing (units). */
  minDistance: 1,
  /** How far a clicked spot may be moved to find ground she can stand on (units). */
  settle: 12,
} as const;

/**
 * Distance she carries on after the keys are let go at `speed`: the walker eases her intent, then her speed, to a stop,
 * each at the brake rate, so she covers speed × 2 / brake. Letting go this far out leaves her standing on the spot.
 */
export function stoppingDistance(speed: number): number {
  return (speed * 2) / WALK.brake;
}

/** Where she can stand at (x, z): walkable ground with room for her body. */
export function standable(world: WalkWorld, x: number, z: number): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
  return world.surfaceAt(x, z).walkable && !world.blocked(x, z, WALK.radius);
}

/** The nearest point to (x, z), within ROUTE.settle, where she can stand; null when there is none. */
export function nearestStandable(world: WalkWorld, x: number, z: number): Point | null {
  if (standable(world, x, z)) return { x, z };
  for (let r = 0.5; r <= ROUTE.settle + 1e-9; r += 0.5) {
    const count = Math.max(8, Math.ceil((Math.PI * 2 * r) / 0.75));
    for (let i = 0; i < count; i += 1) {
      const a = (i / count) * Math.PI * 2;
      const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      if (standable(world, px, pz)) return { x: px, z: pz };
    }
  }
  return null;
}

/**
 * The walk world does not change, so what each grid point holds is worked out once and kept: whether she can stand
 * there, and the ground height. Two grids per world: ROUTE.cell for the search, ROUTE.sample for lines of sight.
 */
type PointGrid = { step: number; half: number; size: number; state: Uint8Array; height: Float32Array };
const grids = new WeakMap<WalkWorld, { cells: PointGrid; samples: PointGrid }>();

function gridsOf(world: WalkWorld): { cells: PointGrid; samples: PointGrid } {
  let found = grids.get(world);
  if (!found) {
    const make = (step: number): PointGrid => {
      const half = Math.ceil(ROUTE.reach / step);
      const size = half * 2 + 1;
      return { step, half, size, state: new Uint8Array(size * size), height: new Float32Array(size * size) };
    };
    found = { cells: make(ROUTE.cell), samples: make(ROUTE.sample) };
    grids.set(world, found);
  }
  return found;
}

const warmCursors = new WeakMap<WalkWorld, number>();

/**
 * Judge the search grid's cells ahead of the first click, a slice at a time: at most `budgetMs` of work per call.
 * True once every cell is judged, so the first route costs no more than later ones.
 */
export function warmRouteGrid(world: WalkWorld, budgetMs: number, now: () => number = () => performance.now()): boolean {
  const grid = gridsOf(world).cells;
  const total = grid.size * grid.size;
  let cursor = warmCursors.get(world) ?? 0;
  const until = now() + budgetMs;
  while (cursor < total) {
    for (let k = 0; k < 256 && cursor < total; k += 1, cursor += 1) openAt(grid, world, cursor);
    if (now() >= until) break;
  }
  warmCursors.set(world, cursor);
  return cursor >= total;
}

/** The grid index nearest (x, z), or −1 off the grid. */
function indexOf(grid: PointGrid, x: number, z: number): number {
  const i = Math.round(x / grid.step) + grid.half, j = Math.round(z / grid.step) + grid.half;
  return i < 0 || j < 0 || i >= grid.size || j >= grid.size ? -1 : j * grid.size + i;
}

/** Whether she can stand at grid point `index` (judged once, then kept). */
function openAt(grid: PointGrid, world: WalkWorld, index: number): boolean {
  if (grid.state[index] === 0) {
    const x = ((index % grid.size) - grid.half) * grid.step, z = (Math.floor(index / grid.size) - grid.half) * grid.step;
    const ok = standable(world, x, z);
    grid.state[index] = ok ? 1 : 2;
    if (ok) grid.height[index] = world.surfaceAt(x, z).height;
  }
  return grid.state[index] === 1;
}

/**
 * True when she could walk straight from a to b: every sample along the way (taken at the nearest point of a fine
 * grid, at most a third of a unit off the line) is ground she can stand on, and no rise or drop between samples
 * exceeds a step.
 */
export function lineOfSight(world: WalkWorld, a: Point, b: Point): boolean {
  const grid = gridsOf(world).samples;
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  const steps = Math.max(1, Math.ceil(length / ROUTE.sample));
  let height = world.surfaceAt(a.x, a.z).height;
  let previous = -1;
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const index = indexOf(grid, a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t);
    if (index < 0) return false;
    if (index === previous) continue;
    previous = index;
    if (!openAt(grid, world, index)) return false;
    const next = grid.height[index]!;
    if (Math.abs(next - height) > WALK.maxStep) return false;
    height = next;
  }
  return true;
}

/** A min-heap of cell indices keyed by a score array. */
class Heap {
  private readonly items: number[] = [];
  constructor(private readonly score: Float32Array) {}
  get size(): number { return this.items.length; }
  push(index: number): void {
    const items = this.items;
    items.push(index);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.score[items[parent]!]! <= this.score[index]!) break;
      items[i] = items[parent]!;
      i = parent;
    }
    items[i] = index;
  }
  pop(): number {
    const items = this.items;
    const top = items[0]!;
    const last = items.pop()!;
    if (items.length > 0) {
      let i = 0;
      const n = items.length;
      for (;;) {
        const left = i * 2 + 1, right = left + 1;
        let smallest = i;
        let value = this.score[last]!;
        if (left < n && this.score[items[left]!]! < value) { smallest = left; value = this.score[items[left]!]!; }
        if (right < n && this.score[items[right]!]! < value) smallest = right;
        if (smallest === i) break;
        items[i] = items[smallest]!;
        i = smallest;
      }
      items[i] = last;
    }
    return top;
  }
}

const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

export type Route = {
  /** From her position to the end, straightened: corners only. */
  points: Point[];
  /** False when the target could not be reached and the route ends at the nearest open spot instead. */
  reached: boolean;
};

/**
 * A way from `from` to `to` round whatever stands between, or null when she has nowhere to go (boxed in, or the
 * nearest she can get is where she already stands).
 */
/** The search's working arrays, kept per world and reused: a search stamps what it touches rather than clearing. */
type SearchArrays = { g: Float32Array; f: Float32Array; came: Int32Array; seen: Uint32Array; closed: Uint32Array; generation: number };
const searches = new WeakMap<WalkWorld, SearchArrays>();

/**
 * `busy`: things that move (people, pets), judged afresh rather than kept with the walk world; a cell where `busy` is
 * true is shut for this search only. Re-planning round someone in the way passes it; a first plan does not.
 */
export function findRoute(world: WalkWorld, from: Point, to: Point, busy?: (x: number, z: number) => boolean): Route | null {
  if (!busy && lineOfSight(world, from, to)) return { points: [{ ...from }, { ...to }], reached: true };
  const grid = gridsOf(world).cells;
  const { size, step: cell } = grid;
  const cellX = (index: number) => ((index % size) - grid.half) * cell;
  const cellZ = (index: number) => (Math.floor(index / size) - grid.half) * cell;
  const start = indexOf(grid, from.x, from.z);
  const goal = indexOf(grid, to.x, to.z);
  if (start < 0 || goal < 0) return null;
  let arrays = searches.get(world);
  if (!arrays) {
    const n = size * size;
    arrays = { g: new Float32Array(n), f: new Float32Array(n), came: new Int32Array(n), seen: new Uint32Array(n), closed: new Uint32Array(n), generation: 0 };
    searches.set(world, arrays);
  }
  const { g, f, came, seen, closed } = arrays;
  const stamp = (arrays.generation += 1);
  // Her own cell counts as open: she stands there, even when its centre is a little too close to something.
  const startHeight = world.surfaceAt(from.x, from.z).height;
  const open = (index: number) => index === start
    || (openAt(grid, world, index) && !(busy && index !== goal && busy(cellX(index), cellZ(index))));
  const heightOf = (index: number) => (index === start ? startHeight : grid.height[index]!);
  const gx = goal % size, gz = Math.floor(goal / size);
  const estimate = (index: number) => {
    const dx = Math.abs((index % size) - gx), dz = Math.abs(Math.floor(index / size) - gz);
    return (Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz)) * cell;
  };
  const heap = new Heap(f);
  seen[start] = stamp;
  g[start] = 0;
  came[start] = -1;
  f[start] = estimate(start);
  heap.push(start);
  let best = start, bestEstimate = estimate(start), expanded = 0, found = false;
  while (heap.size > 0 && expanded < ROUTE.maxExpanded) {
    const current = heap.pop();
    if (closed[current] === stamp) continue;
    closed[current] = stamp;
    expanded += 1;
    if (current === goal) { found = true; best = goal; break; }
    const left = estimate(current);
    if (left < bestEstimate) { bestEstimate = left; best = current; }
    const i = current % size, j = Math.floor(current / size);
    for (const [di, dj] of NEIGHBOURS) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= size || nj >= size) continue;
      const next = nj * size + ni;
      if (closed[next] === stamp || !open(next)) continue;
      if (Math.abs(heightOf(next) - heightOf(current)) > WALK.maxStep) continue;
      // No cutting a corner: both cells beside a diagonal step must be open too.
      if (di !== 0 && dj !== 0 && (!open(j * size + ni) || !open(nj * size + i))) continue;
      const cost = g[current]! + (di !== 0 && dj !== 0 ? Math.SQRT2 : 1) * cell;
      if (seen[next] === stamp && cost >= g[next]!) continue;
      seen[next] = stamp;
      g[next] = cost;
      came[next] = current;
      f[next] = cost + estimate(next) * 1.2;
      heap.push(next);
    }
  }
  if (!found && best === start) return null;
  const cells: Point[] = [];
  for (let at = best; at !== -1 && at !== start; at = came[at]!) cells.push({ x: cellX(at), z: cellZ(at) });
  cells.reverse();
  const raw: Point[] = [{ ...from }, ...cells];
  if (found && standable(world, to.x, to.z)) raw[raw.length - 1] = { ...to };
  return { points: straighten(world, raw, busy), reached: found };
}

/** Keep only the corners: from each kept point, the furthest later point in a straight line of sight. */
export function straighten(world: WalkWorld, raw: readonly Point[], busy?: (x: number, z: number) => boolean): Point[] {
  if (raw.length <= 2) return raw.map((p) => ({ ...p }));
  const clear = (a: Point, b: Point) => {
    if (!lineOfSight(world, a, b)) return false;
    if (!busy) return true;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / ROUTE.sample));
    for (let i = 1; i < steps; i += 1) if (busy(a.x + (b.x - a.x) * (i / steps), a.z + (b.z - a.z) * (i / steps))) return false;
    return true;
  };
  const kept: Point[] = [{ ...raw[0]! }];
  let anchor = 0;
  while (anchor < raw.length - 1) {
    let next = anchor + 1;
    while (next + 1 < raw.length && clear(raw[anchor]!, raw[next + 1]!)) next += 1;
    kept.push({ ...raw[next]! });
    anchor = next;
  }
  return kept;
}

/**
 * Follows a route one fixed step at a time. `steer` gives the world direction (unit) she should head, or null once
 * she is close enough to let go and glide onto the spot with the walker's approved stop.
 */
export class RouteFollower {
  private index = 1;
  constructor(readonly points: readonly Point[]) {}

  get end(): Point { return this.points[this.points.length - 1]!; }

  /** What is left of the way from (x, z): to the point she is heading for, then along the rest. */
  remaining(x: number, z: number): number {
    let total = Math.hypot(this.points[this.index]!.x - x, this.points[this.index]!.z - z);
    for (let i = this.index; i + 1 < this.points.length; i += 1) {
      total += Math.hypot(this.points[i + 1]!.x - this.points[i]!.x, this.points[i + 1]!.z - this.points[i]!.z);
    }
    return total;
  }

  steer(x: number, z: number, speed: number): { dx: number; dz: number } | null {
    const last = this.points.length - 1;
    // Past a corner once it is within reach, so she rounds it rather than touching it.
    while (this.index < last && Math.hypot(this.points[this.index]!.x - x, this.points[this.index]!.z - z) < ROUTE.lookAhead) this.index += 1;
    if (this.remaining(x, z) <= Math.max(0.05, stoppingDistance(speed))) return null;
    const aim = this.points[this.index]!;
    const dx = aim.x - x, dz = aim.z - z;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) return null;
    return { dx: dx / length, dz: dz / length };
  }
}
