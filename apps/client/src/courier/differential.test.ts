import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as THREE from "three";
import { afterAll, describe, expect, it } from "vitest";
import { Palette } from "../city/kit";
import { createCityLayout } from "../city/layout";
import { buildResidents, createResidentAgents, easedProgress } from "../city/residents";
import { createHomeCameraWorld } from "./cameraWorld";
import { BASE_LEG, createFigurePose, type LegDimensions } from "./figure";
import { createHumanGait, humanPose, relaxPose, resetHumanGait, updateHumanGait } from "./humanGait";
import { WALK, createWalker, stepWalker } from "./walker";
import { createHillTownWalkWorld } from "./walkWorld";

/**
 * Differential fixtures: what the walk world, the camera world, the walker, the human gait and the residents' plans and
 * walk give today, so that a rewrite of any of them (an allocation fix, one walk world shared by everyone) can be shown to
 * change nothing. First recorded from checkpoint 857d310.
 *
 * Each section digests every value it produced (SHA-256 over 64-bit floats, booleans as 0 and 1, in a fixed order). It
 * also keeps its first rows verbatim and a short digest of every block of rows, so a mismatch names the section and the
 * first row, or the first block of rows, that changed. Record again only when a change is meant to alter these results:
 * cd apps/client && UPDATE_DIFFERENTIAL=1 npx vitest run src/courier/differential.test.ts
 *
 * The residents are recorded three ways: their plans (createResidentAgents), the easing they walk with (easedProgress),
 * and their walk over time through their own update(), which is how residents.ts reaches its private poseAt. That last
 * section was recorded after the others, from a tree in which residents.ts and everything it imports were still as at
 * 857d310.
 *
 * The courier's own leg is built in authoredFigure.ts from the imported rig, which this test leaves alone. The gait is
 * recorded on the base leg and on an invented leg that sets every optional field the courier's leg sets.
 */

const UPDATE = process.env.UPDATE_DIFFERENTIAL === "1";
const FIXTURE = new URL("./__fixtures__/differential.json", import.meta.url);
/** How many rows each section keeps verbatim, to show the first differing row and its columns. */
const HEAD_ROWS = 40;
const TAU = Math.PI * 2;

/** mulberry32. Kept here rather than borrowed from @clockwork/shared, so the inputs never move with the code under test. */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

type Value = number | boolean;
/** One section's rows, flattened in order. */
class Rows {
  readonly values: number[] = [];
  count = 0;
  constructor(readonly columns: readonly string[], readonly blockRows: number) {}
  add(row: readonly Value[]): void {
    if (row.length !== this.columns.length) throw new RangeError(`A row has ${row.length} values for ${this.columns.length} columns`);
    for (const value of row) this.values.push(typeof value === "boolean" ? Number(value) : value);
    this.count += 1;
  }
  row(index: number): number[] {
    return this.values.slice(index * this.columns.length, (index + 1) * this.columns.length);
  }
}

type Shown = number | string;
type Recorded = { covers: string; columns: string[]; count: number; sha256: string; blockRows: number; blocks: string[]; head: Shown[][] };
type Fixture = { node: string; note: string; sections: Record<string, Recorded> };

/**
 * The values as 64-bit floats. Zero's sign is dropped, as JSON cannot show it either, and every NaN is written with one
 * bit pattern, because processors differ in the NaN they produce.
 */
function canonicalBytes(values: readonly number[]): Uint8Array {
  const floats = new Float64Array(values.length);
  const words = new Uint32Array(floats.buffer);
  values.forEach((value, index) => {
    if (Number.isNaN(value)) {
      words[index * 2] = 0;
      words[index * 2 + 1] = 0x7ff80000;
    } else floats[index] = value === 0 ? 0 : value;
  });
  return new Uint8Array(floats.buffer);
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
/** A value as JSON can hold it exactly: finite numbers as themselves, the rest by name. */
const shown = (value: number): Shown => (Number.isFinite(value) ? (value === 0 ? 0 : value) : String(value));

function record(covers: string, rows: Rows): Recorded {
  const bytes = canonicalBytes(rows.values);
  const rowBytes = rows.columns.length * 8;
  const blocks: string[] = [];
  for (let start = 0; start < rows.count; start += rows.blockRows) {
    blocks.push(sha256(bytes.subarray(start * rowBytes, Math.min(rows.count, start + rows.blockRows) * rowBytes)).slice(0, 16));
  }
  const head = Array.from({ length: Math.min(HEAD_ROWS, rows.count) }, (_, index) => rows.row(index).map(shown));
  return { covers, columns: [...rows.columns], count: rows.count, sha256: sha256(bytes), blockRows: rows.blockRows, blocks, head };
}

/** Where `now` first departs from `recorded`, in words, or null when they agree. */
function firstDifference(name: string, recorded: Recorded | undefined, now: Recorded, rows: Rows): string | null {
  if (!recorded) return `${name}: not recorded in __fixtures__/differential.json; record it with UPDATE_DIFFERENTIAL=1`;
  if (recorded.sha256 === now.sha256 && recorded.count === now.count) return null;
  if (recorded.columns.join() !== now.columns.join() || recorded.blockRows !== now.blockRows) {
    return `${name}: the test's columns or blocks changed since recording; record again if that was meant`;
  }
  for (let index = 0; index < Math.min(recorded.head.length, now.head.length); index += 1) {
    const before = recorded.head[index]!;
    const after = now.head[index]!;
    const changed = now.columns.filter((_, column) => !Object.is(before[column], after[column]));
    if (changed.length > 0) {
      return `${name}: row ${index} is the first to differ, in ${changed.join(", ")}\n  columns  ${now.columns.join(", ")}\n`
        + `  recorded ${JSON.stringify(before)}\n  now      ${JSON.stringify(after)}`;
    }
  }
  if (recorded.count !== now.count) return `${name}: ${now.count} rows now against ${recorded.count} recorded; the first ${HEAD_ROWS} agree`;
  const block = now.blocks.findIndex((digest, index) => digest !== recorded.blocks[index]);
  if (block < 0) return `${name}: the digest differs although every block agrees`;
  const first = block * now.blockRows;
  const last = Math.min(now.count, first + now.blockRows) - 1;
  return `${name}: the first ${HEAD_ROWS} rows agree; the first difference lies in rows ${first} to ${last}\n`
    + `  columns  ${now.columns.join(", ")}\n  row ${first} now ${JSON.stringify(rows.row(first).map(shown))}`;
}

/** One row of JSON per line, so the fixture stays readable and its diffs stay small. */
function serialise(fixture: Fixture): string {
  const json = (value: unknown) => JSON.stringify(value);
  const names = Object.keys(fixture.sections);
  const lines = ["{", `  "node": ${json(fixture.node)},`, `  "note": ${json(fixture.note)},`, `  "sections": {`];
  names.forEach((name, index) => {
    const section = fixture.sections[name]!;
    lines.push(`    ${json(name)}: {`, `      "covers": ${json(section.covers)},`, `      "columns": ${json(section.columns)},`,
      `      "count": ${section.count},`, `      "sha256": ${json(section.sha256)},`, `      "blockRows": ${section.blockRows},`, `      "blocks": [`);
    for (let start = 0; start < section.blocks.length; start += 6) {
      lines.push(`        ${section.blocks.slice(start, start + 6).map(json).join(", ")}${start + 6 < section.blocks.length ? "," : ""}`);
    }
    lines.push("      ],", `      "head": [`);
    section.head.forEach((row, rowIndex) => lines.push(`        ${json(row)}${rowIndex < section.head.length - 1 ? "," : ""}`));
    lines.push("      ]", `    }${index < names.length - 1 ? "," : ""}`);
  });
  lines.push("  }", "}", "");
  return lines.join("\n");
}

function readFixture(): Fixture | null {
  try {
    return JSON.parse(readFileSync(FIXTURE, "utf8")) as Fixture;
  } catch {
    return null;
  }
}

// --- the island ----------------------------------------------------------------------------------------------------

const layout = createCityLayout();
const plan = layout.plan!;
const world = createHillTownWalkWorld(layout);
// The game also passes the home launcher's box, which stands 444 from the centre, far off this island of radius 190.
const camera = createHomeCameraWorld(world, layout);

/** The island's square every 1.7 units, offset so that no point lies on an axis or exactly on a lookup cell's edge. */
const grid: (readonly [number, number])[] = [];
for (let row = 0; -plan.radius + 0.31 + 1.7 * row <= plan.radius; row += 1) {
  for (let column = 0; -plan.radius + 0.31 + 1.7 * column <= plan.radius; column += 1) {
    grid.push([-plan.radius + 0.31 + 1.7 * column, -plan.radius + 0.31 + 1.7 * row]);
  }
}

function walkWorldRows(): Rows {
  const rows = new Rows(["x", "z", "height", "walkable", "blockedAt0", "blockedAt0.45", "blockedAt1.5"], 64);
  const sample = (x: number, z: number) => {
    const surface = world.surfaceAt(x, z);
    rows.add([x, z, surface.height, surface.walkable, world.blocked(x, z, 0), world.blocked(x, z, 0.45), world.blocked(x, z, 1.5)]);
  };
  for (const [x, z] of grid) sample(x, z);
  // Scattered points, out past the rim, catch what a regular grid lines up to miss.
  const random = mulberry32(0x5eed0001);
  for (let i = 0; i < 4000; i += 1) {
    const r = (plan.radius + 10) * Math.sqrt(random());
    const angle = TAU * random();
    sample(Math.sin(angle) * r, Math.cos(angle) * r);
  }
  // Bad input must keep failing closed: nowhere to stand, and blocked.
  for (const [x, z] of [[NaN, 0], [0, NaN], [Infinity, 20], [-20, -Infinity]] as const) sample(x, z);
  return rows;
}

type Point3 = { x: number; y: number; z: number };
function cameraRayRows(): Rows {
  const rows = new Rows(["fromX", "fromY", "fromZ", "toX", "toY", "toZ", "ignoreNear", "clearFraction"], 64);
  const ray = (from: Point3, to: Point3, ignoreNear: number) =>
    rows.add([from.x, from.y, from.z, to.x, to.y, to.z, ignoreNear, camera.clearFraction(from, to, ignoreNear)]);
  const random = mulberry32(0x5eed0002);
  /** A seeded walkable point on the island, at the ground's height there. */
  const standing = () => {
    for (;;) {
      const r = plan.radius * Math.sqrt(random());
      const angle = TAU * random();
      const x = Math.sin(angle) * r;
      const z = Math.cos(angle) * r;
      const surface = world.surfaceAt(x, z);
      if (surface.walkable) return { x, y: surface.height, z };
    }
  };
  const cast = (aboveLow: number, aboveHigh: number, riseLow: number, riseHigh: number) => {
    const ground = standing();
    const from = { x: ground.x, y: ground.y + aboveLow + (aboveHigh - aboveLow) * random(), z: ground.z };
    const bearing = TAU * random();
    const reach = 5 + 20 * random();
    ray(from, { x: from.x + Math.sin(bearing) * reach, y: from.y + riseLow + (riseHigh - riseLow) * random(), z: from.z - Math.cos(bearing) * reach }, 0.6);
  };
  // Sight lines like the follow camera's: from 2 to 4 above where someone stands, out 5 to 25 and up 0 to 12.
  for (let i = 0; i < 1500; i += 1) cast(2, 4, 0, 12);
  // Low lines that graze or meet the ground, so a shortcut in the ground test is checked too.
  for (let i = 0; i < 500; i += 1) cast(0.5, 2, -2, 1);
  // A segment of no length, one with no end, and one wholly inside its ignored stretch all count as clear.
  ray({ x: 10, y: 3, z: 10 }, { x: 10, y: 3, z: 10 }, 0.6);
  ray({ x: 10, y: 3, z: 10 }, { x: NaN, y: 3, z: 0 }, 0.6);
  ray({ x: -40, y: 1, z: 12 }, { x: -44, y: 0, z: 15 }, 50);
  return rows;
}

function cameraFloorRows(): Rows {
  const rows = new Rows(["x", "z", "floor"], 64);
  for (const [x, z] of grid) rows.add([x, z, camera.floorAt(x, z)]);
  for (const [x, z] of [[NaN, 0], [0, Infinity]] as const) rows.add([x, z, camera.floorAt(x, z)]);
  return rows;
}

// --- the walker ----------------------------------------------------------------------------------------------------

/** Where the free-roam walk starts at 857d310 (chooseIslandSpawn): mid-block on Kew Road's left-hand pavement, facing down it. */
const START = { x: -150.175, z: -14.5, heading: 0 } as const;
/**
 * Twenty seconds of input, each entry held from its time (seconds) until the next: forward, strafe and run. With the view
 * turning slowly all the while, today it takes her off down the pavement, onto Kew Road and back over its kerb, across
 * to the far pavement, then at a run into the house fronts there, where she is held for over a second; then she stops,
 * backs away, runs diagonally, walks at half stick and stops. So it covers kerbs, contact with walls, and every pace.
 */
const WALK_PROGRAM: readonly (readonly [number, number, number, boolean])[] = [
  [0, 0, 0, false], [0.5, 1, 0, false], [3, 1, -1, false], [5, 0, -1, false], [6, 1, 0.6, false], [8, 1, 0, true],
  [11, 0, 0, false], [12, -1, 0.3, false], [14, 1, 1, true], [16, 0.5, 0, false], [18, 0, 0, false],
];
/** Jumps while walking, running and standing, and one held for ten steps from mid-air, which takes only once she lands. */
const JUMP_STEPS = new Set([420, 570, 900, 930, 931, 932, 933, 934, 935, 936, 937, 938, 939, 1140]);
const CAMERA_TURN_RATE = 0.18;

/** `slip` off is the walker as first recorded (and what `?slip=0` plays); on, she also steps round small things. */
function walkerRows(slip = false): Rows {
  const rows = new Rows([
    "step", "forward", "strafe", "run", "jump", "cameraYaw", "x", "y", "z", "heading", "vx", "vz", "driveX", "driveZ", "vy",
    "speed", "moving", "grounded", "baseY", "stride", "blocked", "jumped", "landed",
  ], 8);
  const walker = createWalker(START.x, START.z, world, START.heading);
  let entry = 0;
  for (let step = 0; step < 20 * 60; step += 1) {
    const time = step / 60;
    while (entry + 1 < WALK_PROGRAM.length && WALK_PROGRAM[entry + 1]![0] <= time) entry += 1;
    const [, forward, strafe, run] = WALK_PROGRAM[entry]!;
    const input = { forward, strafe, run, jump: JUMP_STEPS.has(step), cameraYaw: START.heading + CAMERA_TURN_RATE * time, slip };
    const result = stepWalker(walker, input, 1 / 60, world);
    rows.add([
      step, forward, strafe, run, input.jump, input.cameraYaw, walker.x, walker.y, walker.z, walker.heading, walker.vx, walker.vz,
      walker.driveX, walker.driveZ, walker.vy, walker.speed, walker.moving, walker.grounded, walker.baseY, walker.stride,
      result.blocked, result.jumped, result.landed,
    ]);
  }
  return rows;
}

// --- the gait ------------------------------------------------------------------------------------------------------

/**
 * An invented short leg, from no measured figure, that sets every optional field the courier's own leg sets: fitted
 * strides, a translation scale and a walking knee lift. Its stride targets lie inside the joint arcs fitStride accepts.
 */
const INVENTED_LEG: LegDimensions = {
  hip: 1.5, thigh: 0.75, shin: 0.6, ankle: 0.15,
  sole: [[-0.12, -0.15], [0.27, -0.15], [0.45, -0.12]],
  strideTargets: { jog: 6, run: 8.5 }, translationScale: 0.8, walkKneeLift: 0.2,
};
/** Frame times from a mix of displays and a dropped frame or two, so every frame-rate independent ease is exercised. */
const FRAME_TIMES = [1 / 60, 1 / 144, 1 / 120, 1 / 90, 2 / 144, 1 / 165, 1 / 60, 3 / 144];
const GAIT_SECONDS = 18.5;
/** When a teleport lands the person on a deck, turned about: resetHumanGait is called on that frame. */
const TELEPORT = 16.5;
const GAIT_FIELDS = [
  "phase", "move", "walk", "jog", "run", "lean", "roll", "turn", "look", "idleTime", "time", "lastSpeed", "peak", "lastHeading",
  "lastY", "lastVy", "air", "airVy", "lead", "give.value", "give.velocity", "bag.value", "bag.velocity", "initialized", "reduced",
];
const POSE_FIELDS = [
  ...["phase", "move", "walk", "jog", "run", "air"].map((key) => `motion.${key}`),
  ...["x", "y", "z", "pitch", "yaw", "roll"].map((key) => `hips.${key}`),
  ...["pitch", "yaw", "roll"].map((key) => `spine.${key}`),
  ...["pitch", "yaw", "roll"].map((key) => `chest.${key}`),
  ...["pitch", "yaw"].map((key) => `neck.${key}`),
  ...["pitch", "yaw", "roll"].map((key) => `head.${key}`),
  "eyes", "bag.pitch", "bag.roll",
  ...[0, 1].flatMap((side) => ["hip", "hipOut", "hipTwist", "knee", "ankle"].map((key) => `legs.${side}.${key}`)),
  ...[0, 1].flatMap((side) => ["swing", "out", "elbow", "wrist"].map((key) => `arms.${side}.${key}`)),
];

/** A field by its dotted path; fields are named one by one so that new fields added later do not disturb the record. */
function field(source: object, path: string): Value {
  let value: unknown = source;
  for (const key of path.split(".")) value = (value as Record<string, unknown>)[key];
  if (typeof value !== "number" && typeof value !== "boolean") throw new TypeError(`${path} is not a number`);
  return value;
}

const smoothstep = (t: number) => {
  const c = Math.min(1, Math.max(0, t));
  return c * c * (3 - 2 * c);
};
/**
 * The scripted person at `t` seconds, at speeds for a figure of pace 1: standing long enough to look about, a walk, a
 * jog, a run with a turn, a jog with a jump and its landing, a kerb's drop, slowing to a stop, turning on the spot, a
 * teleport, a walk under reduced motion, and standing again.
 */
function gaitScript(t: number): { speed: number; heading: number; y: number; airborne: boolean; reduced: boolean } {
  const heading = 0.4 + 1.3 * smoothstep(t - 9.5) + 1.5 * smoothstep(t - 15.5) + (t >= TELEPORT ? Math.PI : 0);
  let speed = 0;
  if (t >= 3.5 && t < 6) speed = 2.6 * smoothstep((t - 3.5) / 0.5);
  else if (t >= 6 && t < 8.5) speed = 7;
  else if (t >= 8.5 && t < 11.5) speed = 11;
  else if (t >= 11.5 && t < 14) speed = 7;
  else if (t >= 14 && t < 15.5) speed = (7 * (15.5 - t)) / 1.5;
  else if (t >= TELEPORT && t < 17.5) speed = 2.6;
  // The jump follows the walker's own take-off speed and gravity, landing 0.6 s later.
  const flight = t - 12.5;
  const airborne = flight >= 0 && flight < 0.6;
  let y = airborne ? Math.max(0, 7.8 * flight - 13 * flight * flight) : 0;
  if (t >= 13.6) y -= 0.28;
  if (t >= TELEPORT) y += 1.2;
  return { speed, heading, y, airborne, reduced: t >= TELEPORT && t < 17.5 };
}

function gaitRows(options: { leg?: LegDimensions; scale?: number; pace?: number }): Rows {
  const rows = new Rows([
    "frame", "time", "dt", "distance", "speed", "heading", "y", "airborne", "reduced", "reset",
    ...GAIT_FIELDS.map((name) => `gait.${name}`), ...POSE_FIELDS.map((name) => `pose.${name}`),
  ], 8);
  const gait = createHumanGait();
  // One pose reused every frame, as the controller does, so whatever humanPose leaves unwritten carries over here too.
  const pose = createFigurePose();
  const pace = options.pace ?? options.scale ?? 1;
  let time = 0;
  let teleported = false;
  for (let frame = 0; time < GAIT_SECONDS; frame += 1) {
    const dt = FRAME_TIMES[frame % FRAME_TIMES.length]!;
    time += dt;
    const at = gaitScript(time);
    const speed = at.speed * pace;
    const reset = !teleported && time >= TELEPORT;
    if (reset) {
      resetHumanGait(gait, at.heading, at.y);
      teleported = true;
    }
    updateHumanGait(gait, {
      dt, distance: speed * dt, speed, heading: at.heading, y: at.y, reduced: at.reduced, airborne: at.airborne,
      scale: options.scale, pace: options.pace, leg: options.leg,
    });
    relaxPose(gait, humanPose(gait, pose, options.leg));
    rows.add([
      frame, time, dt, speed * dt, speed, at.heading, at.y, at.airborne, at.reduced, reset,
      ...GAIT_FIELDS.map((name) => field(gait, name)), ...POSE_FIELDS.map((name) => field(pose, name)),
    ]);
  }
  return rows;
}

// --- the residents -------------------------------------------------------------------------------------------------

function residentAgentRows(): Rows {
  const rows = new Rows([
    "index", "district", "slot", "stationary", "facing", "coat", "scale", "cap", "speed", "phase", "height", "street", "points",
    "x0", "z0", "x1", "z1",
  ], 8);
  createResidentAgents(layout).forEach((agent, index) => {
    const { route } = agent;
    if (route.kind !== "path" || route.points.length > 2) throw new TypeError(`${agent.id}: London routes have one or two points; widen these rows for others`);
    const first = route.points[0]!;
    const last = route.points[route.points.length - 1]!;
    rows.add([
      index, agent.district, Number(agent.id.slice(agent.id.lastIndexOf("-") + 1)), agent.stationary, agent.facing, agent.coat,
      agent.scale, agent.cap, agent.speed, agent.phase, route.height, plan.streets.findIndex((street) => street.id === route.streetId),
      route.points.length, first.x, first.z, last.x, last.z,
    ]);
  });
  return rows;
}

function residentEasingRows(): Rows {
  const rows = new Rows(["duration", "t", "progress"], 8);
  for (const duration of [0.3, 1, 2.4, 3.6, 7.2, 12.5]) {
    for (let i = 0; i <= 63; i += 1) {
      const t = -0.25 + ((duration + 0.5) * i) / 63;
      rows.add([duration, t, easedProgress(t, duration)]);
    }
  }
  return rows;
}

/**
 * The residents' walk over time on the scene clock (seconds): a jump in time (a tab left hidden), a stretch under
 * reduced motion, the courier standing in a walker's path and then gone, and a viewpoint out past the island's edge
 * that rests and hides the people on its far side. Plain walking between them.
 */
const RESIDENT_SCRIPT = { jumpAt: 14, jumpTo: 20.5, reduced: [22, 24.5], courier: [25, 28.5], viewpoint: [31, 34], end: 36 } as const;
const within = (time: number, [from, to]: readonly [number, number]) => time >= from && time < to;

/**
 * Every resident as their own update() places them, frame by frame at mixed frame times: the root's position (where
 * poseAt puts them, on the ground drawn there), its turn (minus their heading) and whether they are shown. The courier
 * is stood a step and a half ahead of a walker caught mid-stride, so that walker stops to make way.
 */
function residentPoseRows(): Rows {
  const rows = new Rows(["frame", "time", "reduced", "courier", "viewpoint", "index", "x", "y", "z", "rotationY", "visible"], 256);
  const residents = buildResidents(new Palette(), layout);
  // The group holds only the people, in the agents' order.
  const people = residents.group.children;
  /** Where each person was drawn last frame, and how far they had moved since the frame before. */
  const lastX = new Float64Array(people.length), lastZ = new Float64Array(people.length), step = new Float64Array(people.length);
  const edge = new THREE.Vector3(0, 0, plan.radius + 60);
  const random = mulberry32(0x5eed0003);
  let courier: { x: number; z: number } | null = null;
  let walker = -1;
  /** The walker's position at the start and at the end of the courier stretch's last second. */
  let standFrom: THREE.Vector3 | null = null, standTo: THREE.Vector3 | null = null;
  let hidden = 0, shown = 0;
  const add = (frame: number, time: number, reduced: boolean, viewpoint: boolean) => people.forEach((person, index) => {
    rows.add([frame, time, reduced, courier !== null, viewpoint, index, person.position.x, person.position.y, person.position.z, person.rotation.y, person.visible]);
    step[index] = Math.hypot(person.position.x - lastX[index]!, person.position.z - lastZ[index]!);
    lastX[index] = person.position.x;
    lastZ[index] = person.position.z;
  });
  // As built: everyone posed at time 0.
  add(0, 0, false, false);
  let time = 0;
  for (let frame = 1; time < RESIDENT_SCRIPT.end; frame += 1) {
    const next = time + FRAME_TIMES[Math.floor(random() * FRAME_TIMES.length)]!;
    time = time < RESIDENT_SCRIPT.jumpAt && next >= RESIDENT_SCRIPT.jumpAt ? RESIDENT_SCRIPT.jumpTo : next;
    const reduced = within(time, RESIDENT_SCRIPT.reduced);
    const viewpoint = within(time, RESIDENT_SCRIPT.viewpoint);
    if (!within(time, RESIDENT_SCRIPT.courier)) courier = null;
    else if (!courier) {
      walker = residents.agents.findIndex((agent, index) => !agent.stationary && step[index]! > 0.01);
      if (walker < 0) throw new Error("No resident was walking when the courier stepped in");
      const person = people[walker]!;
      const heading = -person.rotation.y;
      courier = { x: person.position.x + Math.sin(heading) * 1.5, z: person.position.z - Math.cos(heading) * 1.5 };
    }
    residents.update(time, reduced, viewpoint ? edge : undefined, courier);
    if (courier && time >= RESIDENT_SCRIPT.courier[1] - 1) {
      standTo = people[walker]!.position.clone();
      standFrom ??= standTo;
    }
    if (viewpoint) for (const person of people) if (person.visible) shown += 1; else hidden += 1;
    add(frame, time, reduced, viewpoint);
  }
  // The premises: the walker in the courier's way stood still through the stretch's last second, and the viewpoint
  // hid some people and not others.
  expect(standFrom!.distanceTo(standTo!)).toBeLessThan(0.05);
  expect(hidden).toBeGreaterThan(0);
  expect(shown).toBeGreaterThan(0);
  residents.dispose();
  return rows;
}

// --- the record ----------------------------------------------------------------------------------------------------

const recorded: Record<string, Recorded> = {};
const fixture = UPDATE ? null : readFixture();

function check(name: string, covers: string, rows: Rows): void {
  const now = record(covers, rows);
  recorded[name] = now;
  if (UPDATE) return;
  const problem = firstDifference(name, fixture?.sections[name], now, rows);
  if (problem) throw new Error(problem);
}

describe("differential fixtures", () => {
  it("walkWorld: heights, walkability and blocking over the London island", () => {
    check("walkWorld", "London walk world (createHillTownWalkWorld): surfaceAt, and blocked at radius 0, 0.45 and 1.5, over the "
      + "island's square every 1.7 units, at 4,000 seeded points within its radius + 10, and at four non-finite points", walkWorldRows());
  });

  it("cameraRays: how far sight lines run before something opaque", () => {
    check("cameraRays", "London camera world (createHomeCameraWorld): clearFraction for 1,500 follow-camera sight lines, 500 low "
      + "ones that graze or meet the ground, and three degenerate ones", cameraRayRows());
  });

  it("cameraFloor: the lowest the camera may sit", () => {
    check("cameraFloor", "The same camera world's floorAt over the walk world's grid and at two non-finite points", cameraFloorRows());
  });

  it("walker: twenty seconds of scripted input", () => {
    // The start must still be open pavement, or the walk below records a courier wedged in a wall.
    expect(world.surfaceAt(START.x, START.z).walkable && !world.blocked(START.x, START.z, WALK.radius)).toBe(true);
    check("walker", "stepWalker at 1/60 s for 20 s of scripted input from the free-roam spawn, on the walk world without people",
      walkerRows());
  });

  it("walkerSlip: the same walk, stepping round small things", () => {
    check("walkerSlip", "The same scripted walk with slip on (walker.ts SLIP): she bends her path round small things in her way",
      walkerRows(true));
  });

  it("gaitBaseLeg: the human gait on the base leg", () => {
    check("gaitBaseLeg", "updateHumanGait, humanPose and relaxPose on BASE_LEG at scale 1 for 18.5 s of scripted motion at mixed "
      + "frame times", gaitRows({ leg: BASE_LEG }));
  });

  it("gaitInventedLeg: the human gait on a leg with every optional field", () => {
    check("gaitInventedLeg", "The same on an invented leg with fitted strides, a translation scale and a walking knee lift, at "
      + "scale 0.85 and pace 0.8", gaitRows({ leg: INVENTED_LEG, scale: 0.85, pace: 0.8 }));
  });

  it("residentAgents: every resident's plan", () => {
    check("residentAgents", "createResidentAgents on London: every agent's route, size, pace and phase", residentAgentRows());
  });

  it("residentEasing: how residents ease along a stretch", () => {
    check("residentEasing", "easedProgress over six stretch lengths, from before each starts to after it ends", residentEasingRows());
  });

  it("residentPoses: where residents stand and face as they walk", () => {
    check("residentPoses", "buildResidents on London, update() every frame for 36 s of scene time at mixed frame times: each person's "
      + "position, turn and visibility, through a jump in time, reduced motion, the courier in a walker's path and a viewpoint "
      + "past the island's edge", residentPoseRows());
  });

  afterAll(() => {
    if (!UPDATE) return;
    // Sections recorded now replace their old entries; any not run this time (a filtered run) keep theirs.
    const sections = { ...readFixture()?.sections, ...recorded };
    const next: Fixture = {
      node: process.version,
      note: "Written by differential.test.ts with UPDATE_DIFFERENTIAL=1. Each section's sha256 covers every value; blocks are "
        + "the first 16 hex digits of the digest of each blockRows rows; head is the first rows verbatim.",
      sections,
    };
    const text = serialise(next);
    expect(JSON.parse(text)).toEqual(next);
    mkdirSync(new URL("./__fixtures__/", import.meta.url), { recursive: true });
    writeFileSync(FIXTURE, text);
  });
});
