import * as THREE from "three";
import { at, disposeMesh, merge, seededSequence, type MaterialSource } from "../city/kit";
import { nearestOnPolyline } from "../city/londonPlan";
import { facetedGeometry } from "../courier/mooredPlane";
import type { CourierTakeoff } from "../courier/story";
import type { AnchorId, AnchorLookup } from "./types";

/**
 * The few things the ten errands add to the world, inside a strict drawing budget:
 * - a brass marker over the place she is wanted;
 * - the five lost pages of the waltz, a chalked hopscotch, three paper boats;
 * - at the mooring, a pontoon with a mast and a line of pennants, one for each errand done;
 * - three wind rings over the sea, the road she flies out by.
 *
 * Seven meshes, each one draw call, none casting a shadow. Nothing here makes a shader or a material:
 * - every mesh wears a material the town's palette has already made for the town (brass, face, paint, copper, leather),
 *   untouched: never cloned, its side, defines and blending as they were;
 * - the town draws those very shader settings on plain meshes (the square pennants, city/ambient.ts) and on instanced
 *   ones (the grass tufts there; her dust and click marks, courier/CourierController.ts), and three keeps one program
 *   for each such combination whichever material asks for it. So the plain meshes here share the pennants' program and
 *   the instanced ones the grass's;
 * - no instance colours (they would make a program of their own), and every geometry carries a normal, as the town's
 *   do (three compiles a different program for geometry without one);
 * - nothing joins the depth prepass.
 *
 * Paper is seen from both sides, and the town's materials are one-sided: each sheet is two faces back to back.
 * Visibility is the only switch: everything but the pontoon is hidden until a view asks for it.
 */

export type PropView = {
  /** Where the brass marker hovers; null hides it. */
  marker: { x: number; y: number; z: number } | null;
  /** The five waltz pages (page-1 to page-5): true while a page still lies there; null hides them all. */
  pages: readonly boolean[] | null;
  /** null hides the hopscotch; otherwise which of the eight squares (square-1 to square-8) are ticked. */
  chalk: readonly boolean[] | null;
  /**
   * The three paper boats, by bridge from west to east (Battersea, Westminster, Tower): the time (seconds, on
   * `update`'s clock) each was set afloat, or null while it has not been.
   */
  boats: readonly (number | null)[];
  /** How many pennants hang on the mooring's line: 0 to 9. */
  pennants: number;
  /** The three wind rings of the sky road. */
  rings: boolean;
};

export type ErrandProps = {
  /** Named "Errands". The scene adds it to the world while the island is walked. */
  readonly group: THREE.Group;
  /** Every mesh, hidden ones included, so their shaders can be made ready before any is first shown. */
  objects(): THREE.Object3D[];
  /** Show what the view asks for. Costs a few comparisons when nothing has changed. */
  sync(view: PropView): void;
  /** Once a frame, `time` in seconds: the marker bobs, the pages flutter, the boats drift. */
  update(time: number, reducedMotion: boolean): void;
  /** Where the three wind rings hang, nearest the island first. */
  readonly rings: readonly { x: number; y: number; z: number; radius: number }[];
  /** The draw calls this view adds when all of it is in sight: `painted` in the picture, `shadow` in the sun's shadow pass. */
  cost(view: PropView): { painted: number; shadow: number };
  /** Frees the geometries. The materials are the palette's and are left alone. */
  dispose(): void;
};

export type ErrandPropsOptions = {
  /** The town's own palette. Every key used here must already have been made by the town (see KEYS). */
  palette: MaterialSource;
  /**
   * page-1 to page-5, square-1 to square-8, the three bridges and "mooring" are asked for, once, at creation. The
   * "mooring" anchor is the quay where she boards: the pontoon is built on that side of the plane, its ladder below
   * the spot she stands on, and the paper boats pass on the other side.
   */
  anchors: AnchorLookup;
  /**
   * The moored plane's own origin and heading; yaw 0 is north (-Z), a quarter turn east. `y` is only used for the
   * rings' heights (a take-off's rise is measured from it): the pontoon stands on `river.water`, not on `y`.
   */
  mooring: { x: number; y: number; z: number; yaw: number };
  /**
   * The river's centre line from west to east, the height of its water, and half its width (7.2, the plan's, when left
   * out). The boats drift along the line in the order given.
   */
  river: { line: readonly { x: number; z: number }[]; water: number; halfWidth?: number };
  /** The flight's own take-off, when it is known: the first ring then hangs where the take-off hands over, or beyond. */
  takeoff?: Pick<CourierTakeoff, "run" | "rise">;
};

/** The palette keys worn here. The London town makes all five itself (walls, windows, road paint, awnings, doors). */
const KEYS = { marker: "brass", paper: "face", chalk: "paint", pennants: "copper", timber: "leather", rings: "brass" } as const;

const PAGE_IDS = ["page-1", "page-2", "page-3", "page-4", "page-5"] as const satisfies readonly AnchorId[];
const SQUARE_IDS = ["square-1", "square-2", "square-3", "square-4", "square-5", "square-6", "square-7", "square-8"] as const satisfies readonly AnchorId[];
const BRIDGE_IDS = ["bridge-battersea", "bridge-westminster", "bridge-tower"] as const satisfies readonly AnchorId[];
const MAX_PENNANTS = 9;

/**
 * The marker: a level ring with a small diamond over its middle, as the old task beacon was (courier/models.ts
 * createBeacon: a ring of 6.7), at about a third of the size. It hovers a head's height over a person, where the old
 * one would have swallowed the street.
 */
const MARKER = { radius: 2.2, tube: 0.11, diamond: 0.36, diamondLift: 0.75, bob: 0.13, bobRate: 1.6, turnRate: 0.6 } as const;
/**
 * A sheet of the waltz: larger than life (she is 3.8 tall), so it reads from the path. `curl` lifts its far edge;
 * `rest`, `flutter` and `shiver` are how far (radians) the breeze lifts it about its near edge.
 */
const PAGE = { width: 1, depth: 1.4, curl: 0.1, lift: 0.05, rest: 0.06, flutter: 0.05, shiver: 0.03 } as const;
/** Chalk: its height over the paving, a square's side when the anchors do not say, and half the width of each stroke. */
const CHALK = { lift: 0.05, side: 2.2, inset: 0.07, wobble: 0.045, line: 0.055, numeral: 0.05, tick: 0.06 } as const;
/**
 * A paper boat and its voyage.
 * - `clear`: how far down-river of its bridge's middle line it is set down, at the least. The bridges are solid stone
 *   8 wide and almost touch the water (city/londonTerrain.ts), so a boat right under mid-span would be shut inside one.
 * - `lanes`: how far to one side of the centre line each boat keeps (the side away from the quay). Two narrowboats lie
 *   on the centre line, and so does the plane.
 * - `berth`: the boats swing out to within `berth.wall` of the bank from `berth.flat` either side of the moored plane,
 *   easing back by `berth.end`: clear of her wing tip (5 from her middle) and of the tarpaulin's skirt.
 * - `speed`, `easeIn`, `stop`: units a second once under way, the seconds it takes to gather way, and the distance over
 *   which it loses it at the end.
 * - `turn`: the seconds its one turn takes after it is set down. `hold`: with reduced motion nothing glides, so it lies
 *   where it was set down this long and is then at its rest.
 * - `arrive`: the last stretch, over which it leaves its lane for its resting place. `chord`: its bow points along
 *   this much of its own course either side of it, so it steers round the plane rather than sliding sideways.
 */
const BOAT = {
  length: 1.5, beam: 0.72, side: 0.3, peak: 0.68, float: 0.02,
  clear: 5.2, lanes: [2.7, 3.2, 3.7], berth: { wall: 1.1, flat: 4, end: 14 },
  speed: 3, easeIn: 1.5, stop: 10, turn: 2.6, hold: 4, bob: 0.035, arrive: 9, chord: 0.6,
} as const;
/** Where each boat ends up: this far short of the river's end, this far to the side, turned this much off the stream. */
const BOAT_REST = [{ back: 12.4, side: 0.9, turn: 0.5 }, { back: 11.3, side: 2.9, turn: -0.8 }, { back: 13.6, side: 2.2, turn: 2.4 }] as const;
/**
 * The wind rings: 14 across, as wide as the old beacon's ring, turned to face along the take-off. The first hangs
 * `pastMouth` beyond the river's end along that line (or where the take-off hands over, if that is farther), each next
 * one `gap` farther out and `climb` higher. `rise` is the first ring's height over the moored plane when no take-off
 * is given, and no ring hangs nearer than `clear` above the water.
 */
const RING = { count: 3, radius: 7, tube: 0.32, pastMouth: 34, gap: 64, climb: 12, rise: 24, clear: 4 } as const;
/**
 * The mooring, in the plane's own frame (nose -Z, heights above the water; distances across are from her middle
 * toward the quay): a pontoon against the quay wall, a mast at its forward end and a short post aft, with the
 * pennants' line between their tops, and a ladder up the wall.
 * - The pontoon is an L: a narrow walk outside her wing tip (her wings reach 5 from her middle, the tarpaulin's skirt
 *   5.55) and a wide stage behind the wing beside her tail, so no part of it lies under her whatever height she rides at.
 * - `mastTop` and `postTop` are world heights (the quay is the ground, at 0): the mast stands 5 above the quay.
 */
const MOORING = {
  deckTop: 0.45, deckThick: 0.5, wallGap: 0.35, wingClear: 5.6, tailClear: 2.6,
  bow: -4.2, step: 2.4, stern: 7.4, mastZ: -3.4, postZ: 6.8, inset: 0.85, mastTop: 5, postTop: 1.2, quay: 0, ladder: 0.6,
} as const;
/** A pennant: its width along the line, its length, how far from the mast the first hangs, their spacing, and its sway. */
const PENNANT = { width: 0.66, drop: 1, first: 0.75, gap: 1.1, sway: 0.3 } as const;

type Corner = readonly [number, number, number];
type Spot = { x: number; y: number; z: number };

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
/** 0 at or before `from`, 1 at or after `to`, easing in and out between. */
function ramp(from: number, to: number, value: number): number {
  if (to <= from) return value >= to ? 1 : 0;
  const t = clamp01((value - from) / (to - from));
  return t * t * (3 - 2 * t);
}

/** Bit i set where `flags[i]` is true, for the first `count`. */
function maskOf(flags: readonly boolean[], count: number): number {
  let mask = 0;
  for (let i = 0; i < count; i += 1) if (flags[i]) mask |= 1 << i;
  return mask;
}

const pennantsShown = (asked: number) => (Number.isFinite(asked) ? Math.min(MAX_PENNANTS, Math.max(0, Math.floor(asked))) : 0);
/** When a boat was set afloat, or null for one that has not been: a time that is not a number is no boat. */
const afloatSince = (asked: number | null | undefined) => (typeof asked === "number" && !Number.isNaN(asked) ? asked : null);

// --- shapes ---------------------------------------------------------------------------------------------------------

function markerGeometry(): THREE.BufferGeometry {
  const ring = new THREE.TorusGeometry(MARKER.radius, MARKER.tube, 6, 40).rotateX(Math.PI / 2);
  const diamond = new THREE.OctahedronGeometry(MARKER.diamond, 0);
  const position = diamond.getAttribute("position");
  // The lower point is drawn out, so the diamond aims down at the place.
  for (let i = 0; i < position.count; i += 1) if (position.getY(i) < 0) position.setY(i, position.getY(i) * 1.8);
  diamond.computeVertexNormals();
  diamond.scale(0.8, 1, 0.8).translate(0, MARKER.diamondLift, 0);
  return merge([ring, diamond]);
}

/** One sheet lying in XZ, its far (+Z) edge curled up a little: an upper face and, back to back with it, an under face. */
function pageGeometry(): THREE.BufferGeometry {
  const corners: number[] = [];
  const half = PAGE.width / 2;
  const rows: readonly (readonly [z: number, y: number])[] = [[-PAGE.depth / 2, 0], [0, PAGE.curl * 0.15], [PAGE.depth / 2, PAGE.curl]];
  for (let row = 0; row + 1 < rows.length; row += 1) {
    const [z0, y0] = rows[row]!, [z1, y1] = rows[row + 1]!;
    const a: Corner = [-half, y0, z0], b: Corner = [-half, y1, z1], c: Corner = [half, y1, z1], d: Corner = [half, y0, z0];
    corners.push(...a, ...b, ...c, ...a, ...c, ...d);
    corners.push(...a, ...c, ...b, ...a, ...d, ...c);
  }
  return facetedGeometry(corners);
}

/** Adds triangle a-b-c, wound so that it is seen from the side away from `inside`. */
function facingOut(corners: number[], a: Corner, b: Corner, c: Corner, inside: Corner): void {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const away = nx * ((a[0] + b[0] + c[0]) / 3 - inside[0]) + ny * ((a[1] + b[1] + c[1]) / 3 - inside[1]) + nz * ((a[2] + b[2] + c[2]) / 3 - inside[2]);
  if (away >= 0) corners.push(...a, ...b, ...c);
  else corners.push(...a, ...c, ...b);
}

/**
 * A folded paper boat, bow toward -Z: a hull pointed at both ends, open on top (so each side is two faces, the outside
 * and the inside of the paper), and the little peak that stands in the middle of every paper boat.
 */
function boatGeometry(): THREE.BufferGeometry {
  const { length, beam, side, peak } = BOAT;
  const corners: number[] = [];
  const bow: Corner = [0, side * 1.25, -length / 2], stern: Corner = [0, side * 1.25, length / 2];
  const keelFore: Corner = [0, 0, -length * 0.27], keelAft: Corner = [0, 0, length * 0.27];
  const hold: Corner = [0, side * 0.7, 0];
  for (const hand of [-1, 1]) {
    const rail: Corner = [hand * beam / 2, side, 0];
    for (const [a, b, c] of [[bow, keelFore, rail], [keelFore, keelAft, rail], [keelAft, stern, rail]] as const) {
      const from = corners.length;
      facingOut(corners, a, b, c, hold);
      const outside = corners.slice(from, from + 9);
      corners.push(...outside.slice(0, 3), ...outside.slice(6, 9), ...outside.slice(3, 6));
    }
  }
  const foot = side * 0.35;
  const apex: Corner = [0, peak, 0], core: Corner = [0, (foot + peak) / 2, 0];
  const base: readonly Corner[] = [[0, foot, -length * 0.2], [beam * 0.24, foot, 0], [0, foot, length * 0.2], [-beam * 0.24, foot, 0]];
  for (let i = 0; i < base.length; i += 1) facingOut(corners, base[i]!, base[(i + 1) % base.length]!, apex, core);
  return facetedGeometry(corners);
}

/** A flat stroke of chalk from (x0, z0) to (x1, z1), `half` to either side and past each end, facing up. */
function stroke(corners: number[], x0: number, z0: number, x1: number, z1: number, y: number, half: number): void {
  const length = Math.hypot(x1 - x0, z1 - z0);
  if (length < 1e-6) return;
  const tx = (x1 - x0) / length, tz = (z1 - z0) / length;
  const nx = -tz * half, nz = tx * half;
  const ax = x0 - tx * half, az = z0 - tz * half, bx = x1 + tx * half, bz = z1 + tz * half;
  corners.push(ax + nx, y, az + nz, bx + nx, y, bz + nz, bx - nx, y, bz - nz);
  corners.push(ax + nx, y, az + nz, bx - nx, y, bz - nz, ax - nx, y, az - nz);
}

type Stroke = readonly (readonly [number, number])[];
/** The numerals 1 to 8 as a child chalks them: strokes in a box 1 wide and 1 tall, from its bottom-left corner. */
const NUMERALS: readonly (readonly Stroke[])[] = [
  [[[0.3, 0.72], [0.52, 1], [0.52, 0]]],
  [[[0.14, 0.78], [0.3, 0.97], [0.62, 1], [0.84, 0.84], [0.82, 0.6], [0.14, 0], [0.88, 0]]],
  [[[0.14, 0.9], [0.45, 1], [0.8, 0.86], [0.78, 0.62], [0.45, 0.52], [0.82, 0.4], [0.84, 0.14], [0.5, 0], [0.14, 0.1]]],
  [[[0.68, 0], [0.68, 1], [0.1, 0.33], [0.92, 0.33]]],
  [[[0.84, 1], [0.22, 1], [0.16, 0.56], [0.5, 0.62], [0.82, 0.48], [0.86, 0.2], [0.6, 0], [0.16, 0.08]]],
  [[[0.78, 0.96], [0.48, 1], [0.2, 0.74], [0.14, 0.3], [0.3, 0.04], [0.6, 0], [0.84, 0.18], [0.82, 0.44], [0.56, 0.58], [0.18, 0.42]]],
  [[[0.12, 1], [0.88, 1], [0.4, 0]]],
  [[[0.5, 0.53], [0.22, 0.68], [0.24, 0.9], [0.5, 1], [0.76, 0.9], [0.78, 0.68], [0.5, 0.53], [0.16, 0.32], [0.2, 0.08], [0.5, 0], [0.8, 0.08], [0.84, 0.32], [0.5, 0.53]]],
];
const TICK: Stroke = [[0, 0.42], [0.32, 0], [1, 0.95]];
/** Where a numeral and a tick sit in a square (its middle is the origin; x along the row, y up the page) and their sizes. */
const NUMERAL_BOX = { x: -0.46, y: -0.53, width: 0.62, height: 0.95 } as const;
const TICK_BOX = { x: 0.28, y: 0.25, width: 0.6, height: 0.6 } as const;

/**
 * The hopscotch: a boxed square round each spot, its numeral, and a tick on each square in `ticked`. The numerals
 * read from left to right along the row, their tops to the left of the way the row runs (north, for a row chalked
 * from west to east).
 */
function chalkGeometry(squares: readonly Spot[], ticked: number): THREE.BufferGeometry {
  const corners: number[] = [];
  const first = squares[0]!, last = squares[squares.length - 1]!;
  const run = Math.hypot(last.x - first.x, last.z - first.z);
  const ux = run > 1e-6 ? (last.x - first.x) / run : 1, uz = run > 1e-6 ? (last.z - first.z) / run : 0;
  const vx = uz, vz = -ux;
  const side = squares.length > 1 && run > 1e-6 ? run / (squares.length - 1) : CHALK.side;
  const half = side / 2 - CHALK.inset;
  const random = seededSequence(0xc4a1c);
  squares.forEach((square, index) => {
    const y = square.y + CHALK.lift;
    const place = (a: number, b: number): [number, number] => [square.x + ux * a + vx * b, square.z + uz * a + vz * b];
    const lines = (strokes: readonly Stroke[], box: { x: number; y: number; width: number; height: number }, width: number) => {
      for (const points of strokes) {
        for (let i = 1; i < points.length; i += 1) {
          const [x0, z0] = place(box.x + points[i - 1]![0] * box.width, box.y + points[i - 1]![1] * box.height);
          const [x1, z1] = place(box.x + points[i]![0] * box.width, box.y + points[i]![1] * box.height);
          stroke(corners, x0, z0, x1, z1, y, width);
        }
      }
    };
    // No child draws a true square: each corner wanders a little, the same way on every rebuild.
    const wobble = () => (random() - 0.5) * 2 * CHALK.wobble;
    const outline: Stroke = [[-half + wobble(), -half + wobble()], [half + wobble(), -half + wobble()], [half + wobble(), half + wobble()], [-half + wobble(), half + wobble()]];
    lines([[...outline, outline[0]!]], { x: 0, y: 0, width: 1, height: 1 }, CHALK.line);
    const numeral = NUMERALS[index % NUMERALS.length]!;
    lines(numeral, NUMERAL_BOX, CHALK.numeral);
    if (ticked >> index & 1) lines([TICK], TICK_BOX, CHALK.tick);
  });
  return facetedGeometry(corners);
}

/**
 * What stands at the mooring besides the plane, in her own frame with heights above the water (see MOORING).
 * - `hand`: which side of her the quay is: 1 starboard (+X), -1 port.
 * - `boarding`: how far aft of her middle (+Z) the spot on the quay where she boards is: the ladder comes up there.
 */
function mooringParts(water: number, halfWidth: number, hand: number, boarding: number): { parts: THREE.BufferGeometry[]; lineFrom: THREE.Vector3; lineTo: THREE.Vector3 } {
  const M = MOORING;
  /** A distance from her middle toward the quay, as an x in her frame. */
  const out = (distance: number) => hand * distance;
  const wall = halfWidth - M.wallGap;
  const deck = M.deckTop - M.deckThick / 2;
  const box = (x0: number, x1: number, z0: number, z1: number, y: number, thick: number) =>
    new THREE.BoxGeometry(Math.abs(x1 - x0), thick, Math.abs(z1 - z0)).translate((x0 + x1) / 2, y, (z0 + z1) / 2);
  const post = (x: number, z: number, from: number, to: number, foot: number, head = foot) =>
    new THREE.CylinderGeometry(head, foot, to - from, 7).translate(x, (from + to) / 2, z);
  const parts: THREE.BufferGeometry[] = [
    // The walk along the quay, outside her wing tip, and the stage behind her wing.
    box(out(wall), out(M.wingClear), M.bow, M.step, deck, M.deckThick),
    box(out(wall), out(M.tailClear), M.step, M.stern, deck, M.deckThick),
  ];
  // Piles at the corners, standing a little proud of the deck.
  for (const [distance, z] of [[wall - 0.15, M.bow + 0.15], [M.wingClear + 0.15, M.bow + 0.15], [M.tailClear + 0.15, M.step + 0.15], [M.tailClear + 0.15, M.stern - 0.15], [wall - 0.15, M.stern - 0.15]] as const) {
    parts.push(post(out(distance), z, -0.4, M.deckTop + 0.55, 0.16));
  }
  const mastX = out(wall - M.inset);
  const mastTop = M.mastTop - water, postTop = M.postTop - water;
  parts.push(post(mastX, M.mastZ, M.deckTop, mastTop, 0.14, 0.09), new THREE.SphereGeometry(0.17, 8, 6).translate(mastX, mastTop + 0.1, M.mastZ));
  parts.push(post(mastX, M.postZ, M.deckTop, postTop, 0.1));
  // The pennants' line, from just under the mast's cap down to the post's head.
  const lineFrom = new THREE.Vector3(mastX, mastTop - 0.15, M.mastZ), lineTo = new THREE.Vector3(mastX, postTop - 0.1, M.postZ);
  const span = lineFrom.distanceTo(lineTo);
  parts.push(new THREE.BoxGeometry(0.05, 0.05, span)
    .rotateX(Math.atan2(lineFrom.y - lineTo.y, lineTo.z - lineFrom.z))
    .translate(mastX, (lineFrom.y + lineTo.y) / 2, (lineFrom.z + lineTo.z) / 2));
  // A ladder up the quay wall, below where she stands to board (kept on the pontoon if that is off its end).
  const quay = M.quay - water + 0.25;
  const ladderZ = Math.min(M.stern - M.ladder - 0.4, Math.max(M.bow + 0.4, boarding - M.ladder / 2));
  for (const z of [ladderZ, ladderZ + M.ladder]) parts.push(box(out(wall) - 0.04, out(wall) + 0.04, z - 0.04, z + 0.04, (M.deckTop + quay) / 2, quay - M.deckTop));
  for (let y = M.deckTop + 0.4; y < quay - 0.1; y += 0.42) parts.push(box(out(wall) - 0.03, out(wall) + 0.03, ladderZ, ladderZ + M.ladder, y, 0.06));
  return { parts, lineFrom, lineTo };
}

/**
 * `count` pennants hung from the line, the first nearest the mast: each a triangle with its base on the line and its
 * point hanging down, two faces back to back. The point carries the wind's sway and the base none, as the pennants in
 * the squares do (city/ambient.ts).
 */
function pennantGeometry(count: number, lineFrom: THREE.Vector3, lineTo: THREE.Vector3, frame: THREE.Matrix4): THREE.BufferGeometry {
  const span = lineFrom.distanceTo(lineTo);
  const along = lineTo.clone().sub(lineFrom).divideScalar(span || 1);
  const gap = Math.min(PENNANT.gap, (span - PENNANT.first - PENNANT.width) / (MAX_PENNANTS - 1));
  const corners: number[] = [];
  const sway: number[] = [];
  const point = new THREE.Vector3();
  const on = (s: number): Corner => { point.copy(lineFrom).addScaledVector(along, s); return [point.x, point.y, point.z]; };
  for (let i = 0; i < count; i += 1) {
    const s = PENNANT.first + i * gap;
    const a = on(s - PENNANT.width / 2), b = on(s + PENNANT.width / 2), middle = on(s);
    const tip: Corner = [middle[0], middle[1] - PENNANT.drop, middle[2]];
    corners.push(...a, ...b, ...tip, ...a, ...tip, ...b);
    sway.push(0, 0, PENNANT.sway, 0, PENNANT.sway, 0);
  }
  const geometry = facetedGeometry(corners, sway).applyMatrix4(frame);
  // The wind moves the points after the bounds are taken: leave room for it, so a swaying pennant is never culled.
  geometry.computeBoundingSphere();
  geometry.boundingSphere!.radius += PENNANT.sway * 1.5;
  return geometry;
}

// --- the river ------------------------------------------------------------------------------------------------------

type RiverPlace = { x: number; z: number; tx: number; tz: number };

/**
 * The river as a path measured from its western end: where the point `s` along it lies, `lateral` to the right of the
 * stream, and which way the stream runs there. The direction is taken across a short chord, so a boat turns through a
 * bend of the centre line rather than snapping round it.
 */
function riverPath(line: readonly { x: number; z: number }[]) {
  if (line.length < 2) throw new RangeError("createErrandProps: the river's centre line needs two points at least");
  const starts = [0];
  for (let i = 1; i < line.length; i += 1) starts.push(starts[i - 1]! + Math.hypot(line[i]!.x - line[i - 1]!.x, line[i]!.z - line[i - 1]!.z));
  const length = starts[starts.length - 1]!;
  const centre = (s: number, out: { x: number; z: number }) => {
    const along = Math.min(length, Math.max(0, s));
    let i = 1;
    while (i < line.length - 1 && starts[i]! < along) i += 1;
    const a = line[i - 1]!, b = line[i]!;
    const t = (along - starts[i - 1]!) / (starts[i]! - starts[i - 1]! || 1);
    out.x = a.x + (b.x - a.x) * t;
    out.z = a.z + (b.z - a.z) * t;
    return out;
  };
  const behind = { x: 0, z: 0 }, ahead = { x: 0, z: 0 }, here = { x: 0, z: 0 };
  const CHORD = 2.5;
  return {
    length,
    /** How far along the river the point of the centre line nearest (x, z) lies. */
    arc(x: number, z: number): number {
      const foot = nearestOnPolyline({ x, z }, line);
      return starts[foot.segment]! + foot.t * (starts[foot.segment + 1]! - starts[foot.segment]!);
    },
    /** How far (x, z) lies from the centre line. */
    distance(x: number, z: number): number {
      return nearestOnPolyline({ x, z }, line).distance;
    },
    place(s: number, lateral: number, out: RiverPlace): RiverPlace {
      centre(s - CHORD, behind);
      centre(s + CHORD, ahead);
      centre(s, here);
      const chord = Math.hypot(ahead.x - behind.x, ahead.z - behind.z);
      out.tx = chord > 1e-6 ? (ahead.x - behind.x) / chord : 1;
      out.tz = chord > 1e-6 ? (ahead.z - behind.z) / chord : 0;
      // To the right of the stream: south, where it runs east.
      out.x = here.x - out.tz * lateral;
      out.z = here.z + out.tx * lateral;
      return out;
    },
  };
}

/** Where the wind rings hang (see RING). */
function ringSpots(options: ErrandPropsOptions): { x: number; y: number; z: number; radius: number }[] {
  const { mooring, river, takeoff } = options;
  const fx = Math.sin(mooring.yaw), fz = -Math.cos(mooring.yaw);
  // The river's mouth is whichever end of its line lies ahead of her nose.
  const ahead = (point: { x: number; z: number }) => (point.x - mooring.x) * fx + (point.z - mooring.z) * fz;
  const mouth = Math.max(0, ahead(river.line[0]!), ahead(river.line[river.line.length - 1]!));
  const run = takeoff && Number.isFinite(takeoff.run) ? takeoff.run : 0;
  const rise = takeoff && Number.isFinite(takeoff.rise) ? takeoff.rise : RING.rise;
  const first = Math.max(mouth + RING.pastMouth, run);
  const base = Math.max(river.water + RING.radius + RING.clear, mooring.y + rise);
  return Array.from({ length: RING.count }, (_, i) => ({
    x: mooring.x + fx * (first + i * RING.gap), y: base + i * RING.climb, z: mooring.z + fz * (first + i * RING.gap), radius: RING.radius,
  }));
}

// --- the props ------------------------------------------------------------------------------------------------------

export function createErrandProps(options: ErrandPropsOptions): ErrandProps {
  const { palette, anchors, mooring, river } = options;
  const halfWidth = river.halfWidth ?? 7.2;
  const group = new THREE.Group();
  group.name = "Errands";

  /** A mesh that never moves is given its (identity) matrix once. Its shadow flags are set by hand, never by enableShadows. */
  const settle = <T extends THREE.Mesh>(mesh: T, name: string, receive: boolean, still = true): T => {
    mesh.name = name;
    mesh.castShadow = false;
    mesh.receiveShadow = receive;
    mesh.visible = false;
    if (still) {
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
    }
    group.add(mesh);
    return mesh;
  };

  // The marker: a guide, not a thing in the street, so it takes no shadow and keeps its brass in any alley.
  const marker = settle(new THREE.Mesh(markerGeometry(), palette.get(KEYS.marker)), "Errand marker", false, false);
  const markerAt = { x: 0, y: 0, z: 0 };

  // The pages.
  const pageSpots: Spot[] = PAGE_IDS.map((id) => { const { x, y, z } = anchors(id); return { x, y, z }; });
  const pages = settle(new THREE.InstancedMesh(pageGeometry(), palette.get(KEYS.paper), PAGE_IDS.length), "Waltz pages", true);
  pages.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  pages.boundingSphere = new THREE.Sphere().setFromPoints(pageSpots.map((spot) => new THREE.Vector3(spot.x, spot.y, spot.z)));
  pages.boundingSphere.radius += PAGE.depth;

  // The hopscotch.
  const squares: Spot[] = SQUARE_IDS.map((id) => { const { x, y, z } = anchors(id); return { x, y, z }; });
  const chalk = settle(new THREE.Mesh(chalkGeometry(squares, 0), palette.get(KEYS.chalk)), "Hopscotch", true);

  // The paper boats.
  const path = riverPath(river.line);
  const boats = settle(new THREE.InstancedMesh(boatGeometry(), palette.get(KEYS.paper), BRIDGE_IDS.length), "Paper boats", true);
  boats.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  boats.boundingSphere = new THREE.Sphere(new THREE.Vector3(mooring.x, river.water, mooring.z), 1);
  // The quay where she boards, and which side of the stream it is on (1 to the right, looking down-river). The boats
  // keep to the other side all the way, so they pass the plane on the side away from the pontoon.
  const quay = anchors("mooring");
  const abeam = path.place(path.arc(quay.x, quay.z), 0, { x: 0, z: 0, tx: 1, tz: 0 });
  const offside = (quay.x - abeam.x) * -abeam.tz + (quay.z - abeam.z) * abeam.tx >= 0 ? -1 : 1;
  const berth = path.distance(mooring.x, mooring.z) < halfWidth ? path.arc(mooring.x, mooring.z) : null;
  const voyages = BRIDGE_IDS.map((id, i) => {
    const bridge = anchors(id);
    // A bridge lies square across the stream as the plan found it there (city/londonPlan.ts bridgeAt).
    const across = nearestOnPolyline(bridge, river.line);
    const from = Math.min(path.length, path.arc(bridge.x, bridge.z) + BOAT.clear);
    return {
      bridge: { x: bridge.x, z: bridge.z, tx: across.tangentX, tz: across.tangentZ },
      from, journey: Math.max(0, path.length - BOAT_REST[i]!.back - from), lane: BOAT.lanes[i]!, rest: BOAT_REST[i]!,
    };
  });
  // Where the river bends just below a bridge (it does at Westminster), the boat that keeps to the inside of the bend
  // would be set down nearer the bridge than `clear`, inside its stone. Each is moved on down the stream until it is
  // `clear` from the bridge's own middle line, measured square to the bridge.
  voyages.forEach((voyage, i) => {
    const down: RiverPlace = { x: 0, z: 0, tx: 1, tz: 0 };
    for (let tries = 0; tries < 8 && voyage.from < path.length; tries += 1) {
      course(i, 0, down);
      const beyond = (down.x - voyage.bridge.x) * voyage.bridge.tx + (down.z - voyage.bridge.z) * voyage.bridge.tz;
      if (beyond >= BOAT.clear - 1e-3) break;
      voyage.from = Math.min(path.length, voyage.from + (BOAT.clear - beyond) + 0.02);
      voyage.journey = Math.max(0, path.length - voyage.rest.back - voyage.from);
    }
  });

  // The pontoon, mast and line (always there while she walks), and the pennants on the line. The pontoon is on the
  // quay's side of her (her starboard is (cos yaw, sin yaw) on the plan), its ladder below where she stands to board.
  const frame = at(mooring.x, river.water, mooring.z, -mooring.yaw);
  const hand = (quay.x - mooring.x) * Math.cos(mooring.yaw) + (quay.z - mooring.z) * Math.sin(mooring.yaw) >= 0 ? 1 : -1;
  const boarding = -((quay.stand.x - mooring.x) * Math.sin(mooring.yaw) - (quay.stand.z - mooring.z) * Math.cos(mooring.yaw));
  const furniture = mooringParts(river.water, halfWidth, hand, boarding);
  const pontoon = settle(new THREE.Mesh(merge(furniture.parts).applyMatrix4(frame), palette.get(KEYS.timber)), "Mooring pontoon", true);
  pontoon.visible = true;
  const pennants = settle(new THREE.Mesh(pennantGeometry(MAX_PENNANTS, furniture.lineFrom, furniture.lineTo, frame), palette.get(KEYS.pennants)), "Mooring pennants", true);

  // The wind rings: like the marker, a guide that takes no shadow.
  const ringSpotsList = ringSpots(options);
  const rings = settle(new THREE.InstancedMesh(new THREE.TorusGeometry(RING.radius, RING.tube, 8, 44), palette.get(KEYS.rings), RING.count), "Wind rings", false);
  {
    const facing = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI - mooring.yaw);
    const one = new THREE.Vector3(1, 1, 1);
    const centres = ringSpotsList.map((ring) => new THREE.Vector3(ring.x, ring.y, ring.z));
    centres.forEach((centre, i) => rings.setMatrixAt(i, new THREE.Matrix4().compose(centre, facing, one)));
    rings.boundingSphere = new THREE.Sphere().setFromPoints(centres);
    rings.boundingSphere.radius += RING.radius + RING.tube;
  }

  const meshes: THREE.Mesh[] = [marker, pages, chalk, boats, pontoon, pennants, rings];

  // What is showing now, and what the two rebuilt geometries were last built for.
  let lying = 0;
  let pagesStill = false;
  let chalkBuilt = 0;
  let pennantsBuilt = MAX_PENNANTS;
  const afloat: (number | null)[] = BRIDGE_IDS.map(() => null);
  let clock = 0;
  let reduced = false;
  let disposed = false;

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const ONE = new THREE.Vector3(1, 1, 1);
  const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
  const place: RiverPlace = { x: 0, z: 0, tx: 1, tz: 0 };
  const astern: RiverPlace = { x: 0, z: 0, tx: 1, tz: 0 };
  const ahead: RiverPlace = { x: 0, z: 0, tx: 1, tz: 0 };

  /** Where boat `i` is when it has gone `gone` of its journey, and how much (0 to 1) it has settled into its rest. */
  function course(i: number, gone: number, out: RiverPlace): number {
    const { from, journey, lane, rest } = voyages[i]!;
    const s = from + Math.min(journey, Math.max(0, gone));
    const arriving = journey > 0 ? ramp(journey - BOAT.arrive, journey - 0.5, gone) : 1;
    let lateral: number = lane;
    if (berth !== null) lateral += (halfWidth - BOAT.berth.wall - lateral) * (1 - ramp(BOAT.berth.flat, BOAT.berth.end, Math.abs(s - berth)));
    lateral += (rest.side - lateral) * arriving;
    path.place(s, lateral * offside, out);
    return arriving;
  }

  /** Each page lies at its own angle, and lifts about its near edge as the breeze takes it. */
  function posePages(): void {
    for (let i = 0; i < PAGE_IDS.length; i += 1) {
      if ((lying >> i & 1) === 0) { pages.setMatrixAt(i, HIDDEN); continue; }
      const spot = pageSpots[i]!;
      const lift = reduced ? PAGE.rest
        : PAGE.rest + PAGE.flutter * (0.5 + 0.5 * Math.sin(clock * 2.1 + i * 1.7)) + PAGE.shiver * (0.5 + 0.5 * Math.sin(clock * 5.3 + i * 2.9));
      // Raised by what its near edge would otherwise sink, so that edge stays on the grass.
      position.set(spot.x, spot.y + PAGE.lift + Math.sin(lift) * PAGE.depth / 2, spot.z);
      rotation.setFromEuler(euler.set(-lift, 0.4 + i * 1.9 + (reduced ? 0 : 0.04 * Math.sin(clock * 0.9 + i)), 0, "YXZ"));
      pages.setMatrixAt(i, matrix.compose(position, rotation, ONE));
    }
    pages.instanceMatrix.needsUpdate = true;
    pagesStill = reduced;
  }

  /** Each boat afloat: set down below its bridge, one turn, then down the stream to its rest by the river's mouth. */
  function poseBoats(): void {
    const sphere = boats.boundingSphere!;
    let count = 0, cx = 0, cz = 0;
    for (let i = 0; i < voyages.length; i += 1) {
      const since = afloat[i];
      if (since === null || since === undefined) { boats.setMatrixAt(i, HIDDEN); continue; }
      const { journey, rest } = voyages[i]!;
      const age = Math.max(0, clock - since);
      let gone: number;
      if (reduced) gone = age < BOAT.hold ? 0 : journey;
      else {
        // Gathering way over the first moments, then steady, then losing way over the last stretch (never quite all of it).
        const steady = BOAT.speed * (age - BOAT.easeIn * (1 - Math.exp(-age / BOAT.easeIn)));
        const stop = Math.min(BOAT.stop, journey);
        gone = steady <= journey - stop || stop <= 0 ? Math.min(steady, journey) : journey - stop + stop * (1 - Math.exp(-(steady - (journey - stop)) / stop));
      }
      const arriving = course(i, gone, place);
      // Its bow follows its own course (the stream, where the course has no length to speak of).
      course(i, gone - BOAT.chord, astern);
      course(i, gone + BOAT.chord, ahead);
      const steered = Math.hypot(ahead.x - astern.x, ahead.z - astern.z) > 1e-3;
      const heading = steered ? Math.atan2(astern.x - ahead.x, astern.z - ahead.z) : Math.atan2(-place.tx, -place.tz);
      const turn = reduced ? 0 : Math.PI * 2 * (1 - ramp(0, BOAT.turn, age));
      const rock = reduced ? 0 : 1;
      position.set(place.x, river.water + BOAT.float + rock * BOAT.bob * Math.sin(clock * 1.7 + i * 2.1), place.z);
      rotation.setFromEuler(euler.set(
        rock * 0.04 * Math.sin(clock * 1.1 + i * 2),
        heading + turn + rest.turn * arriving + rock * 0.05 * Math.sin(clock * 0.6 + i * 1.3),
        rock * 0.06 * Math.sin(clock * 1.3 + i),
        "YXZ",
      ));
      boats.setMatrixAt(i, matrix.compose(position, rotation, ONE));
      count += 1;
      cx += place.x;
      cz += place.z;
    }
    boats.instanceMatrix.needsUpdate = true;
    if (count === 0) return;
    // The bounds follow the boats, so the three are culled like anything else once she has walked away from them.
    sphere.center.set(cx / count, river.water, cz / count);
    let reach = 0;
    for (let i = 0; i < voyages.length; i += 1) {
      if (afloat[i] === null) continue;
      boats.getMatrixAt(i, matrix);
      reach = Math.max(reach, Math.hypot(matrix.elements[12]! - sphere.center.x, matrix.elements[14]! - sphere.center.z));
    }
    sphere.radius = reach + BOAT.length;
  }

  function poseMarker(): void {
    marker.position.set(markerAt.x, markerAt.y + (reduced ? 0 : Math.sin(clock * MARKER.bobRate) * MARKER.bob), markerAt.z);
    marker.rotation.y = reduced ? 0 : clock * MARKER.turnRate;
  }

  /** Swap a mesh's geometry for a newly built one, and free the old. */
  function rebuild(mesh: THREE.Mesh, geometry: THREE.BufferGeometry): void {
    const old = mesh.geometry;
    mesh.geometry = geometry;
    old.dispose();
  }

  function sync(view: PropView): void {
    if (disposed) return;
    const target = view.marker;
    if (!target) marker.visible = false;
    else if (!marker.visible || target.x !== markerAt.x || target.y !== markerAt.y || target.z !== markerAt.z) {
      markerAt.x = target.x;
      markerAt.y = target.y;
      markerAt.z = target.z;
      marker.visible = true;
      poseMarker();
    }

    const pagesAsked = view.pages ? maskOf(view.pages, PAGE_IDS.length) : 0;
    if (pagesAsked !== lying) {
      lying = pagesAsked;
      pages.visible = lying !== 0;
      posePages();
    }

    if (!view.chalk) chalk.visible = false;
    else {
      const ticked = maskOf(view.chalk, SQUARE_IDS.length);
      if (ticked !== chalkBuilt) {
        rebuild(chalk, chalkGeometry(squares, ticked));
        chalkBuilt = ticked;
      }
      chalk.visible = true;
    }

    let changed = false;
    for (let i = 0; i < afloat.length; i += 1) {
      const since = afloatSince(view.boats[i]);
      if (since === afloat[i]) continue;
      afloat[i] = since;
      changed = true;
    }
    if (changed) {
      boats.visible = afloat.some((since) => since !== null);
      poseBoats();
    }

    const hung = pennantsShown(view.pennants);
    if (hung > 0 && hung !== pennantsBuilt) {
      rebuild(pennants, pennantGeometry(hung, furniture.lineFrom, furniture.lineTo, frame));
      pennantsBuilt = hung;
    }
    pennants.visible = hung > 0;

    rings.visible = view.rings;
  }

  function update(time: number, reducedMotion: boolean): void {
    if (disposed) return;
    clock = time;
    reduced = reducedMotion;
    if (marker.visible) poseMarker();
    // With reduced motion the pages lie still: they are written once, not every frame.
    if (pages.visible && !(reduced && pagesStill)) posePages();
    if (boats.visible) poseBoats();
  }

  function cost(view: PropView): { painted: number; shadow: number } {
    // The pontoon is always there. Nothing here casts, so none of it is drawn again in the shadow pass.
    let painted = 1;
    if (view.marker) painted += 1;
    if (view.pages && maskOf(view.pages, PAGE_IDS.length) !== 0) painted += 1;
    if (view.chalk) painted += 1;
    if (view.boats.slice(0, BRIDGE_IDS.length).some((since) => afloatSince(since) !== null)) painted += 1;
    if (pennantsShown(view.pennants) > 0) painted += 1;
    if (view.rings) painted += 1;
    return { painted, shadow: 0 };
  }

  return {
    group,
    objects: () => [...meshes],
    sync,
    update,
    rings: ringSpotsList,
    cost,
    dispose() {
      if (disposed) return;
      disposed = true;
      group.clear();
      // Geometry only (and an instanced mesh's own buffers): every material here is the town's.
      for (const mesh of meshes) disposeMesh(mesh);
    },
  };
}
