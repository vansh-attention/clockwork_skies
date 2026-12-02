import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { MATCH_RULES } from "@clockwork/shared";
import type { Vec3 } from "@clockwork/shared";
import { Palette } from "../city/kit";
import { createCityLayout } from "../city/layout";
import { CourierController, createAnchors, type ControlsLike, type CourierProbe, type WalkKeys } from "./CourierController";
import { FOLLOW } from "./followCamera";
import { HOME_GATE, gateCrossed, launchRelease, type Pad } from "./outpost";
import type { FlightInput, SkyWorld } from "./skyFlight";
import type { CourierFlight, CourierStory, CourierTakeoff, FlyTick, WalkTick } from "./story";
import type { TaskRunner } from "./tasks";
import { WALK } from "./walker";
import type { WalkWorld } from "./walkWorld";

/**
 * The walking controller with a story to tell and a plane to board (story.ts): what it tells the story, what the story
 * can make it do, and the flight out. Everything the controller does without them is pinned by
 * CourierController.test.ts, which this file leaves alone.
 */

class FakeKeys implements WalkKeys {
  forward = 0;
  strafe = 0;
  run = false;
  private interact: number | null = null;
  private jumpQueued = false;
  constructor(private readonly now: () => number) {}
  press(): void { this.interact = this.now(); }
  jump(): void { this.jumpQueued = true; }
  takeInteract(): number | null {
    const value = this.interact;
    this.interact = null;
    return value;
  }
  takeJump(): boolean {
    const value = this.jumpQueued;
    this.jumpQueued = false;
    return value;
  }
}

function fakeControls(): ControlsLike {
  return {
    target: new THREE.Vector3(), enabled: false, enablePan: true, minDistance: 0, maxDistance: 0,
    maxPolarAngle: Math.PI, autoRotate: true, update: () => true,
  };
}

const NEUTRAL: FlightInput = { aimX: 0, aimY: 0, throttle: 0, fineRoll: 0, boost: false };

class FakeLatch {
  enabled = false;
  input: FlightInput = NEUTRAL;
  enable(): void { this.enabled = true; }
  disable(): void { this.enabled = false; }
  latest(): Readonly<FlightInput> { return this.input; }
}

/** A story that only writes down what it is told, and answers E with whatever the test sets. */
class FakeStory implements CourierStory {
  hold = false;
  cameraHold = false;
  answer: "board" | null = null;
  readonly walks: WalkTick[] = [];
  readonly flies: FlyTick[] = [];
  readonly presses: number[] = [];
  steer?: CourierStory["steer"];
  aim?: CourierStory["aim"];
  walk(tick: WalkTick): void { this.walks.push({ ...tick }); }
  interact(atMs: number): "board" | null { this.presses.push(atMs); return this.answer; }
  fly(tick: FlyTick): void { this.flies.push({ ...tick }); }
}

const layout = createCityLayout();
const flat: WalkWorld = { surfaceAt: () => ({ height: 0, walkable: true }), blocked: () => false };
const CRUISE = MATCH_RULES.aircraft.cruiseSpeed;
/** How far above its pad the plane rides when parked, and where a take-off starts. */
const LIFT = 1.2;
/** A mooring out on the water, nose due east (yaw is a heading: 0 north, a quarter turn east). */
const PAD: Pad = { island: "home", position: { x: 200, y: 3, z: 50 }, yaw: Math.PI / 2 };
const SKY: SkyWorld = { islands: [], edgeRadius: 5000, floor: 2, ceiling: 600 };
const ASHORE = { x: 190, z: 38, heading: 1 };
/** Three seconds from rest to cruise speed: the run that ends at exactly that speed is cruise × seconds / 2. */
const TAKEOFF: CourierTakeoff = { seconds: 3, run: (CRUISE * 3) / 2, rise: 24 };
const TAKEOFF_STEPS = 180;
/** The spring launch a flight keeps when it has no take-off of its own: 1.2 s. */
const SPRING_STEPS = 72;

function fakeCanvas(): EventTarget {
  return Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 450 }) });
}

type Options = {
  /** null: no story at all. */
  story?: null;
  /** null: no flight at all; otherwise laid over the plain test flight. */
  flight?: Partial<CourierFlight> | null;
  canvas?: boolean;
  /** The hill town with its beacon and launcher instead of the walking island. */
  hillTown?: boolean;
};

/** The walking island as the game builds it (free roam), on flat ground so that distances are plain to read. */
function setup(options: Options = {}) {
  const world = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 16 / 9, 2, 7000);
  const controls = fakeControls();
  const clock = { t: 5_000_000, reduced: false };
  const keys = new FakeKeys(() => clock.t);
  const latch = new FakeLatch();
  const story = new FakeStory();
  const flight: CourierFlight | null = options.flight === null ? null : { pad: PAD, sky: SKY, ashore: ASHORE, ...options.flight };
  const canvas = fakeCanvas();
  const jumps = { up: 0, down: 0 };
  const controller = new CourierController({
    world, camera, controls, palette: new Palette(), now: () => clock.t, flightInput: latch, reducedMotion: () => clock.reduced, keys,
    onJump: () => { jumps.up += 1; }, onLand: () => { jumps.down += 1; },
    ...(options.hillTown ? {} : { freeRoam: true, layout, walkWorld: flat }),
    ...(options.story === null ? {} : { story }),
    ...(flight ? { flight } : {}),
    ...(options.canvas ? { canvas: canvas as unknown as HTMLCanvasElement } : {}),
  });
  return { world, camera, controls, clock, keys, latch, story, canvas, jumps, controller };
}

type Rig = ReturnType<typeof setup>;

function frames(rig: Rig, count: number): void {
  for (let i = 0; i < count; i += 1) rig.controller.update(1 / 60);
}

/** Start, then have the story answer one E press with "board". The take-off's first step is the next frame's. */
function board(rig: Rig): void {
  rig.controller.start();
  rig.story.answer = "board";
  rig.keys.press();
  rig.controller.update(1 / 60);
  rig.story.answer = null;
}

const last = <T>(list: readonly T[]): T => list[list.length - 1]!;
const flown = (rig: Rig): THREE.Object3D => rig.world.getObjectByName("courierPlane")!;
const yawOf = (plane: THREE.Object3D): number => -plane.rotation.y;
/** A still left (or right) click on the canvas. */
function click(rig: Rig, x: number, y: number, button = 0): void {
  for (const type of ["pointerdown", "pointerup"]) rig.canvas.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y, button, pointerId: 1 }));
}
/** Where a point of the world falls on the fake canvas (800 × 450). */
function onScreen(rig: Rig, x: number, y: number, z: number): { x: number; y: number } {
  rig.camera.updateMatrixWorld();
  const point = new THREE.Vector3(x, y, z).project(rig.camera);
  return { x: (point.x + 1) * 400, y: (1 - point.y) * 225 };
}

describe("walking with a story", () => {
  it("tells the story every walking step: where she is, her speed, the step and the clock", () => {
    const rig = setup();
    rig.controller.start();
    expect(rig.story.walks).toHaveLength(0);
    const probe = {} as CourierProbe;
    let steps = 0;
    rig.keys.forward = 1;
    for (let i = 0; i < 90; i += 1) {
      rig.clock.t += 16;
      rig.controller.update(1 / 60);
      steps += rig.controller.probeInto(probe).steps;
      const tick = last(rig.story.walks);
      // On the home island her island-local position is her world position.
      expect({ x: tick.x, y: tick.y, z: tick.z }).toEqual(rig.controller.position());
      expect(tick.speed).toBe(rig.controller.motion().speed);
      expect(tick.nowMs).toBe(rig.clock.t);
      expect(tick.dt).toBeCloseTo(1 / 60, 12);
      expect(tick.grounded).toBe(true);
      expect(tick.landed).toBe(false);
    }
    expect(steps).toBeGreaterThan(80);
    expect(rig.story.walks).toHaveLength(steps);
    expect(last(rig.story.walks).speed).toBeCloseTo(WALK.walkSpeed, 1);
    const first = rig.story.walks[0]!;
    expect(Math.hypot(last(rig.story.walks).x - first.x, last(rig.story.walks).z - first.z)).toBeGreaterThan(5);
    rig.controller.dispose();
  });

  it("marks the one step she comes back down from a jump as landed", () => {
    const rig = setup();
    rig.controller.start();
    frames(rig, 10);
    rig.story.walks.length = 0;
    rig.keys.jump();
    frames(rig, 90);
    const walks = rig.story.walks;
    const up = walks.findIndex((tick) => !tick.grounded);
    expect(up).toBeGreaterThanOrEqual(0);
    const landings = walks.filter((tick) => tick.landed);
    expect(landings).toHaveLength(1);
    const down = walks.indexOf(landings[0]!);
    expect(down).toBeGreaterThan(up);
    expect(walks[down]!.grounded).toBe(true);
    expect(walks[down - 1]!.grounded).toBe(false);
    expect(Math.max(...walks.map((tick) => tick.y))).toBeGreaterThan(0.8);
    expect(rig.jumps).toEqual({ up: 1, down: 1 });
    rig.controller.dispose();
  });

  it("tells the story nothing while suspended, and forgets a press made before it", () => {
    const rig = setup();
    rig.controller.start();
    frames(rig, 5);
    const told = rig.story.walks.length;
    rig.keys.press();
    rig.keys.jump();
    rig.controller.setSuspended(true);
    frames(rig, 30);
    // Asked for while suspended: ignored, as the keys are.
    rig.controller.interact();
    rig.controller.jump();
    frames(rig, 5);
    expect(rig.story.walks).toHaveLength(told);
    expect(rig.story.presses).toHaveLength(0);
    rig.controller.setSuspended(false);
    frames(rig, 30);
    expect(rig.story.walks).toHaveLength(told + 30);
    expect(rig.story.presses).toHaveLength(0);
    expect(rig.story.walks.every((tick) => tick.grounded)).toBe(true);
    rig.controller.dispose();
  });

  it("hands E to the story with the time of the press, not of the step", () => {
    const rig = setup();
    rig.controller.start();
    rig.clock.t = 7_000_000;
    rig.keys.press();
    rig.clock.t += 250;
    rig.controller.update(1 / 60);
    expect(rig.story.presses).toEqual([7_000_000]);
    // Read once: nothing more arrives until E is pressed again.
    frames(rig, 5);
    expect(rig.story.presses).toHaveLength(1);
    expect(rig.controller.mode).toBe("walk");
    rig.controller.dispose();
  });

  it("stands her still while the story holds her: no walking, no route, no jump, and E still read", () => {
    const rig = setup();
    rig.controller.start();
    frames(rig, 30);
    rig.keys.forward = 1;
    rig.keys.run = true;
    frames(rig, 60);
    expect(last(rig.story.walks).speed).toBeGreaterThan(WALK.walkSpeed);
    rig.story.hold = true;
    // She eases to a stop with the walker's own brake rather than freezing mid-stride.
    frames(rig, 60);
    expect(last(rig.story.walks).speed).toBe(0);
    const stood = rig.controller.position();
    // A jump pressed while held, by the key, a right click's stand-in or the on-screen button, is forgotten.
    rig.keys.jump();
    rig.controller.jump();
    frames(rig, 30);
    expect(rig.controller.position()).toEqual(stood);
    expect(rig.jumps.up).toBe(0);
    // A route under way is dropped.
    rig.story.hold = false;
    rig.keys.forward = 0;
    rig.keys.run = false;
    expect(rig.controller.walkTo(stood.x + 14, stood.z)).toBe(true);
    frames(rig, 2);
    expect(rig.controller.routing).toBe(true);
    rig.story.hold = true;
    frames(rig, 1);
    expect(rig.controller.routing).toBe(false);
    // E is still the story's to read (it is what reads a conversation on).
    rig.keys.press();
    frames(rig, 1);
    expect(rig.story.presses).toHaveLength(1);
    // Let go: she is free again, and the jumps pressed meanwhile do not fire late.
    rig.story.hold = false;
    frames(rig, 30);
    expect(rig.jumps.up).toBe(0);
    rig.keys.forward = 1;
    frames(rig, 30);
    expect(last(rig.story.walks).speed).toBeGreaterThan(1);
    rig.controller.dispose();
  });

  it("counts a click on the town as E, not a walk, while the story holds her", () => {
    const rig = setup({ canvas: true });
    const aim = vi.fn(() => null);
    rig.story.aim = aim;
    rig.controller.start();
    frames(rig, 30);
    rig.story.hold = true;
    rig.clock.t = 6_000_000;
    click(rig, 400, 300);
    expect(rig.controller.routing).toBe(false);
    rig.clock.t += 40;
    frames(rig, 1);
    expect(rig.story.presses).toEqual([6_000_000]);
    expect(aim).not.toHaveBeenCalled();
    // A right click is a jump, and jumps are not taken while held.
    click(rig, 400, 300, 2);
    frames(rig, 20);
    expect(rig.jumps.up).toBe(0);
    expect(rig.story.presses).toHaveLength(1);
    rig.controller.dispose();
  });

  it("reads interact() and jump() on the next step exactly as it reads the keys", () => {
    const rig = setup();
    rig.controller.start();
    frames(rig, 5);
    rig.controller.interact(1234);
    // Like the key, only the oldest unread press is kept.
    rig.controller.interact(5678);
    expect(rig.story.presses).toHaveLength(0);
    frames(rig, 1);
    expect(rig.story.presses).toEqual([1234]);
    frames(rig, 3);
    expect(rig.story.presses).toHaveLength(1);
    // With no time given it is the controller's clock.
    rig.clock.t = 8_000_000;
    rig.controller.interact();
    rig.clock.t += 16;
    frames(rig, 1);
    expect(rig.story.presses).toEqual([1234, 8_000_000]);
    // The key and the button in the same step are one press (the key's), not two.
    rig.clock.t = 8_500_000;
    rig.keys.press();
    rig.controller.interact(8_400_000);
    frames(rig, 3);
    expect(rig.story.presses).toEqual([1234, 8_000_000, 8_500_000]);
    // The button's jump is Space's.
    rig.controller.jump();
    frames(rig, 2);
    expect(rig.jumps.up).toBe(1);
    expect(last(rig.story.walks).grounded).toBe(false);
    rig.controller.dispose();
  });

  it("drops presses that have gone stale: on start, on stop, on boarding and on mooring", () => {
    const rig = setup();
    rig.controller.start();
    frames(rig, 5);
    // Asked for, then the walk is stopped and started again before any step reads them.
    rig.keys.press();
    rig.keys.jump();
    rig.controller.interact();
    rig.controller.jump();
    rig.controller.stop();
    rig.keys.press();
    rig.controller.start();
    frames(rig, 20);
    expect(rig.story.presses).toHaveLength(0);
    expect(rig.jumps.up).toBe(0);
    // Pressed in the air: neither waits for the quay.
    rig.story.answer = "board";
    rig.keys.press();
    frames(rig, 1);
    rig.story.answer = null;
    expect(rig.controller.mode).toBe("fly");
    expect(rig.story.presses).toHaveLength(1);
    rig.keys.press();
    rig.keys.jump();
    rig.controller.interact();
    rig.controller.jump();
    frames(rig, 30);
    rig.controller.moor();
    frames(rig, 20);
    expect(rig.controller.mode).toBe("walk");
    expect(rig.story.presses).toHaveLength(1);
    expect(rig.jumps.up).toBe(0);
    rig.controller.dispose();
  });
});

describe("the old round under a story", () => {
  const runnerOf = (rig: Rig) => (rig.controller as unknown as { runner: TaskRunner }).runner;
  /** Covent Garden's parcel: the old round's first step, which E there silently takes when there is no story. */
  const parcel = createAnchors(layout, flat)["market-parcel"].position;

  it("is not fed: no positions, no E, no prompts, on foot or in the air", () => {
    const rig = setup();
    const runner = runnerOf(rig);
    const update = vi.spyOn(runner, "update");
    const interact = vi.spyOn(runner, "interact");
    const passGate = vi.spyOn(runner, "passGate");
    rig.controller.start();
    rig.keys.forward = 1;
    frames(rig, 30);
    rig.keys.forward = 0;
    rig.controller.teleportTo(parcel.x, parcel.z);
    rig.keys.press();
    frames(rig, 2);
    expect(rig.story.presses).toHaveLength(1);
    expect(rig.controller.hud().task.stepIndex).toBe(0);
    expect(rig.controller.hud().feedback).toBeNull();
    // Nor does the old debug jump to its objective move her.
    const before = rig.controller.position();
    rig.controller.teleportToObjective();
    expect(rig.controller.position()).toEqual(before);
    // Beside the mooring the old "E · Fly" prompt is never offered: the story shows its own.
    rig.controller.teleportToPad();
    frames(rig, 2);
    expect(rig.controller.hud().prompt).toBeNull();
    expect(rig.controller.snapshot().prompt).toBeNull();
    rig.story.answer = "board";
    rig.keys.press();
    frames(rig, SPRING_STEPS + 60);
    expect(rig.controller.mode).toBe("fly");
    expect(rig.controller.hud().prompt).toBeNull();
    rig.controller.moor();
    frames(rig, 10);
    expect(update).not.toHaveBeenCalled();
    expect(interact).not.toHaveBeenCalled();
    expect(passGate).not.toHaveBeenCalled();
    expect(rig.controller.hud().task.stepIndex).toBe(0);
    rig.controller.dispose();
  });

  it("still runs when there is no story (the same press at the same spot takes its first step)", () => {
    const rig = setup({ story: null });
    const update = vi.spyOn(runnerOf(rig), "update");
    rig.controller.start();
    rig.controller.teleportTo(parcel.x, parcel.z);
    rig.keys.press();
    frames(rig, 2);
    expect(update).toHaveBeenCalled();
    expect(rig.controller.hud().task.stepIndex).toBe(1);
    // A flight alone moves the old pad prompt to its own pad (padOf answers the flight's).
    rig.controller.teleportToPad();
    frames(rig, 2);
    const here = rig.controller.position();
    expect(Math.hypot(here.x - PAD.position.x, here.z - PAD.position.z)).toBeLessThanOrEqual(10);
    expect(rig.controller.hud().prompt).toBe("E · Fly to Lanternfall");
    rig.controller.dispose();
  });

  it("is left alone in the hill town too", () => {
    const rig = setup({ hillTown: true });
    const update = vi.spyOn(runnerOf(rig), "update");
    rig.controller.start();
    rig.keys.forward = 1;
    frames(rig, 20);
    rig.keys.press();
    frames(rig, 2);
    expect(rig.story.walks).toHaveLength(22);
    expect(rig.story.presses).toHaveLength(1);
    expect(update).not.toHaveBeenCalled();
    rig.controller.dispose();
  });
});

describe("boarding", () => {
  it("takes off from the flight's pad when the story answers E with \"board\"", () => {
    const rig = setup();
    board(rig);
    expect(rig.story.presses).toHaveLength(1);
    expect(rig.controller.mode).toBe("fly");
    expect(rig.latch.enabled).toBe(true);
    expect(rig.controls.enabled).toBe(false);
    expect(rig.world.getObjectByName("courier")!.visible).toBe(false);
    const at = rig.controller.position();
    expect(at.x).toBeCloseTo(PAD.position.x, 9);
    expect(at.y).toBeCloseTo(PAD.position.y + LIFT, 9);
    expect(at.z).toBeCloseTo(PAD.position.z, 9);
    rig.controller.dispose();
  });

  it("takes off just the same when E came from interact() (the on-screen prompt)", () => {
    const rig = setup({ flight: { takeoff: TAKEOFF } });
    rig.controller.start();
    frames(rig, 3);
    rig.story.answer = "board";
    rig.controller.interact(4321);
    frames(rig, 1);
    expect(rig.story.presses).toEqual([4321]);
    expect(rig.controller.mode).toBe("fly");
    // E means nothing in the air: asked for there, it is not kept for the quay.
    rig.controller.interact();
    frames(rig, 10);
    rig.controller.moor();
    frames(rig, 10);
    expect(rig.story.presses).toHaveLength(1);
    rig.controller.dispose();
  });

  it("stays on foot when E is answered with nothing, or there is no flight to board", () => {
    const quiet = setup();
    quiet.controller.start();
    quiet.keys.press();
    frames(quiet, 3);
    expect(quiet.story.presses).toHaveLength(1);
    expect(quiet.controller.mode).toBe("walk");
    quiet.controller.dispose();

    const grounded = setup({ flight: null });
    board(grounded);
    frames(grounded, 3);
    expect(grounded.story.presses).toHaveLength(1);
    expect(grounded.controller.mode).toBe("walk");
    // Without a flight there is no mooring to come back to either.
    expect(() => grounded.controller.moor()).not.toThrow();
    grounded.controller.dispose();
  });
});

describe("the take-off", () => {
  it("runs from rest along the pad's yaw, stays on the water, then climbs to the hand-over at cruise speed", () => {
    const rig = setup({ flight: { takeoff: TAKEOFF } });
    board(rig);
    expect(rig.story.flies).toHaveLength(0);
    frames(rig, TAKEOFF_STEPS);
    const arc = rig.story.flies;
    expect(arc).toHaveLength(TAKEOFF_STEPS);
    expect(arc.every((tick) => !tick.free)).toBe(true);
    const water = PAD.position.y + LIFT;
    // From rest: the first sixtieth of a second covers next to nothing.
    expect(arc[0]!.speed).toBeLessThan(0.5);
    expect(arc[0]!.x - PAD.position.x).toBeGreaterThan(0);
    expect(arc[0]!.x - PAD.position.x).toBeLessThan(0.01);
    let x = PAD.position.x;
    let y = water;
    arc.forEach((tick, index) => {
      const t = (index + 1) / TAKEOFF_STEPS;
      // Along the yaw (due east) as run × t², and never off to one side.
      expect(tick.x).toBeCloseTo(PAD.position.x + TAKEOFF.run * t * t, 6);
      expect(tick.z).toBeCloseTo(PAD.position.z, 9);
      expect(tick.x).toBeGreaterThan(x);
      // Never below where she rode at her mooring, never dipping, and on the water for the first third of the run.
      expect(tick.y).toBeGreaterThanOrEqual(water);
      expect(tick.y).toBeGreaterThanOrEqual(y);
      if (t <= 0.35) expect(tick.y).toBe(water);
      expect(tick.dt).toBeCloseTo(1 / 60, 12);
      expect(tick.nowMs).toBe(rig.clock.t);
      x = tick.x;
      y = tick.y;
    });
    // Up by the middle of the climb, and at the hand-over exactly `run` along and `rise` up, at cruise speed.
    expect(arc[Math.round(TAKEOFF_STEPS * 0.7)]!.y).toBeGreaterThan(water + TAKEOFF.rise * 0.3);
    const handOver = last(arc);
    expect(handOver.x).toBeCloseTo(PAD.position.x + TAKEOFF.run, 9);
    expect(handOver.y).toBeCloseTo(water + TAKEOFF.rise, 9);
    expect(handOver.speed).toBeCloseTo(CRUISE, 9);
    // Free flight begins from that point: level, and one step on at cruise speed.
    frames(rig, 1);
    const free = last(rig.story.flies);
    expect(free.free).toBe(true);
    expect(free.speed).toBeCloseTo(CRUISE, 0);
    expect(free.x - handOver.x).toBeCloseTo(CRUISE / 60, 1);
    expect(free.y).toBeCloseTo(handOver.y, 6);
    frames(rig, 30);
    expect(rig.story.flies.slice(TAKEOFF_STEPS).every((tick) => tick.free)).toBe(true);
    rig.controller.dispose();
  });

  it("lifts her nose as she leaves the water and has it level again by the hand-over", () => {
    const rig = setup({ flight: { takeoff: TAKEOFF } });
    board(rig);
    const plane = flown(rig);
    expect(plane.rotation.x).toBe(0);
    let steepest = 0;
    for (let i = 0; i < TAKEOFF_STEPS; i += 1) {
      frames(rig, 1);
      // Level for as long as she is on the water.
      if ((i + 1) / TAKEOFF_STEPS <= 0.35) expect(plane.rotation.x).toBe(0);
      expect(plane.rotation.x).toBeGreaterThanOrEqual(0);
      steepest = Math.max(steepest, plane.rotation.x);
    }
    expect(steepest).toBeGreaterThan(0.1);
    expect(steepest).toBeLessThanOrEqual(0.5);
    frames(rig, 2);
    expect(plane.rotation.x).toBeCloseTo(0, 6);
    rig.controller.dispose();
  });

  it("is as long as its maker says under reduced motion too", () => {
    const rig = setup({ flight: { takeoff: TAKEOFF } });
    rig.clock.reduced = true;
    board(rig);
    frames(rig, TAKEOFF_STEPS + 1);
    expect(rig.story.flies.filter((tick) => !tick.free)).toHaveLength(TAKEOFF_STEPS);
    expect(last(rig.story.flies).free).toBe(true);
    rig.controller.dispose();
  });

  it("keeps the spring launch when the flight has no take-off of its own, and still tells the story every step", () => {
    const release = launchRelease(PAD);
    const rig = setup();
    board(rig);
    frames(rig, SPRING_STEPS);
    expect(rig.story.flies).toHaveLength(SPRING_STEPS);
    expect(rig.story.flies.every((tick) => !tick.free)).toBe(true);
    const end = last(rig.story.flies);
    expect(Math.hypot(end.x - release.x, end.y - release.y, end.z - release.z)).toBeLessThan(1e-9);
    // The spring launch runs at a steady 60 units in 1.2 s along the ground.
    expect(end.speed).toBeCloseTo(50, 0);
    frames(rig, 1);
    expect(last(rig.story.flies).free).toBe(true);
    rig.controller.dispose();

    // And that launch is still the short one under reduced motion: 0.25 s.
    const reduced = setup();
    reduced.clock.reduced = true;
    board(reduced);
    frames(reduced, 20);
    expect(reduced.story.flies.filter((tick) => !tick.free)).toHaveLength(15);
    reduced.controller.dispose();
  });

  it("passes over a take-off that cannot be flown for the spring launch", () => {
    const rig = setup({ flight: { takeoff: { seconds: 0, run: Number.NaN, rise: 10 } } });
    board(rig);
    frames(rig, SPRING_STEPS + 1);
    const flies = rig.story.flies;
    expect(flies.every((tick) => Number.isFinite(tick.x) && Number.isFinite(tick.y) && Number.isFinite(tick.z))).toBe(true);
    expect(flies.filter((tick) => !tick.free)).toHaveLength(SPRING_STEPS);
    rig.controller.dispose();
  });
});

describe("the take-off's camera", () => {
  const shot: Vec3 = { x: 185, y: 14, z: 96 };
  const watched: CourierTakeoff = { ...TAKEOFF, shot };
  const at = (rig: Rig) => rig.camera.position.clone();
  /** How squarely the camera faces the plane as drawn: 1 is dead on. */
  const facing = (rig: Rig) => rig.camera.getWorldDirection(new THREE.Vector3())
    .dot(flown(rig).position.clone().sub(rig.camera.position).normalize());

  it("watches from the shot, then comes round to the chase camera with no jump at the hand-over", () => {
    const rig = setup({ flight: { takeoff: watched } });
    // The same flight with no shot: where the chase camera itself would be.
    const chase = setup({ flight: { takeoff: TAKEOFF } });
    board(rig);
    board(chase);
    const bank = new THREE.Vector3(shot.x, shot.y, shot.z);
    expect(at(rig).distanceTo(bank)).toBe(0);
    let previous = at(rig);
    let biggest = 0;
    for (let i = 1; i <= TAKEOFF_STEPS + 30; i += 1) {
      frames(rig, 1);
      frames(chase, 1);
      const now = at(rig);
      const moved = now.distanceTo(previous);
      // On the bank, looking at her, for the first 0.55 of the take-off (frame i draws step i − 1).
      if ((i - 1) / TAKEOFF_STEPS <= 0.55) {
        expect(now.distanceTo(bank)).toBe(0);
        expect(facing(rig)).toBeGreaterThan(0.99999);
      }
      // By the hand-over, and from then on, it is the chase camera.
      if (i > TAKEOFF_STEPS) expect(now.distanceTo(at(chase))).toBeLessThan(0.01);
      biggest = Math.max(biggest, moved);
      previous = now;
    }
    // It did leave the bank, and never faster than a few units a frame: no cut anywhere, the hand-over included.
    expect(previous.distanceTo(bank)).toBeGreaterThan(50);
    expect(biggest).toBeLessThan(4);
    expect(rig.camera.quaternion.angleTo(chase.camera.quaternion)).toBeLessThan(0.001);
    rig.controller.dispose();
    chase.controller.dispose();
  });

  it("stays at the shot to the end under reduced motion, then cuts behind her", () => {
    const rig = setup({ flight: { takeoff: watched } });
    rig.clock.reduced = true;
    board(rig);
    const bank = new THREE.Vector3(shot.x, shot.y, shot.z);
    // On the bank for every frame of the take-off: the last of its steps is the hand-over.
    for (let i = 1; i < TAKEOFF_STEPS; i += 1) {
      frames(rig, 1);
      expect(at(rig).distanceTo(bank)).toBe(0);
      expect(facing(rig)).toBeGreaterThan(0.99999);
    }
    expect(rig.story.flies.every((tick) => !tick.free)).toBe(true);
    // The hand-over is the cut: 42 behind and 14 above the plane, the chase camera's own place, taken at once.
    frames(rig, 1);
    expect(rig.story.flies).toHaveLength(TAKEOFF_STEPS);
    expect(at(rig).distanceTo(flown(rig).position)).toBeCloseTo(Math.hypot(42, 14), 1);
    expect(at(rig).x).toBeLessThan(flown(rig).position.x);
    frames(rig, 20);
    expect(at(rig).distanceTo(flown(rig).position)).toBeCloseTo(Math.hypot(42, 14), 1);
    rig.controller.dispose();
  });

  it("does not let the view wander while the take-off is suspended", () => {
    const rig = setup({ flight: { takeoff: watched } });
    board(rig);
    // Part-way round from the bank to the chase camera.
    frames(rig, 140);
    rig.controller.setSuspended(true);
    const told = rig.story.flies.length;
    // Frames that fall between fixed steps: the plane is drawn where it stopped, and the view's turn is timed there
    // too. All that is left to move is the chase camera settling, a little less each frame.
    let previous = at(rig);
    let step = Infinity;
    for (let i = 0; i < 400; i += 1) {
      rig.controller.update(1 / 144);
      const now = at(rig);
      const moved = now.distanceTo(previous);
      expect(moved).toBeLessThanOrEqual(step + 1e-9);
      step = moved;
      previous = now;
    }
    expect(step).toBeLessThan(1e-3);
    expect(rig.story.flies).toHaveLength(told);
    // And it picks up where it left off.
    rig.controller.setSuspended(false);
    frames(rig, TAKEOFF_STEPS - 140);
    expect(rig.story.flies.filter((tick) => !tick.free)).toHaveLength(TAKEOFF_STEPS);
    rig.controller.dispose();
  });
});

describe("flying with a flight", () => {
  it("flies by the controls as the story's steer bends them", () => {
    const rig = setup();
    const plain = setup();
    const seen: { input: Readonly<FlightInput>; nowMs: number; x: number }[] = [];
    rig.story.steer = (plane, input, nowMs) => {
      seen.push({ input, nowMs, x: plane.position.x });
      return { ...input, aimX: 1 };
    };
    board(rig);
    board(plain);
    frames(rig, SPRING_STEPS);
    frames(plain, SPRING_STEPS);
    // Not asked during the scripted take-off: there are no controls to bend yet.
    expect(seen).toHaveLength(0);
    rig.clock.t += 500;
    frames(rig, 60);
    frames(plain, 60);
    expect(seen).toHaveLength(60);
    expect(seen[0]!.input).toBe(rig.latch.input);
    expect(seen[0]!.nowMs).toBe(rig.clock.t);
    expect(seen[0]!.x).toBeCloseTo(launchRelease(PAD).x, 9);
    // Hands off, she flies straight; steered hard right for a second she has turned about a radian.
    expect(yawOf(flown(plain))).toBeCloseTo(PAD.yaw, 9);
    expect(yawOf(flown(rig)) - PAD.yaw).toBeGreaterThan(0.9);
    expect(last(rig.story.flies).free).toBe(true);
    rig.controller.dispose();
    plain.controller.dispose();
  });

  it("tells the story every free step where the plane is and how fast", () => {
    const rig = setup();
    board(rig);
    frames(rig, SPRING_STEPS);
    rig.story.flies.length = 0;
    for (let i = 0; i < 40; i += 1) {
      rig.clock.t += 16;
      frames(rig, 1);
      const tick = last(rig.story.flies);
      expect({ x: tick.x, y: tick.y, z: tick.z }).toEqual(rig.controller.position());
      expect(tick.free).toBe(true);
      expect(tick.nowMs).toBe(rig.clock.t);
      expect(tick.dt).toBeCloseTo(1 / 60, 12);
      expect(tick.speed).toBeGreaterThan(MATCH_RULES.aircraft.minSpeed);
    }
    expect(rig.story.flies).toHaveLength(40);
    // Nothing is told while the flight is suspended.
    rig.controller.setSuspended(true);
    frames(rig, 10);
    expect(rig.story.flies).toHaveLength(40);
    rig.controller.dispose();
  });

  it("flies in the flight's own sky, with no word about its edge or a bump", () => {
    // An edge the mooring is already beyond: the sky turns her back toward the island's centre from the first step.
    const edged = setup({ flight: { sky: { ...SKY, edgeRadius: 100 } } });
    board(edged);
    frames(edged, SPRING_STEPS + 120);
    expect(Math.abs(yawOf(flown(edged)) - PAD.yaw)).toBeGreaterThan(1);
    expect(edged.controller.hud().flight!.turningBack).toBe(false);
    expect(edged.controller.hud().feedback).toBeNull();
    edged.controller.dispose();

    // A solid in the way of the release point: she is knocked back, and nothing is said.
    const release = launchRelease(PAD);
    const rock = { x: release.x + 70, y: release.y, z: release.z, radius: 20, top: 30, depth: 30 };
    const bumped = setup({ flight: { sky: { ...SKY, islands: [rock] } } });
    board(bumped);
    let slowest = Infinity;
    for (let i = 0; i < SPRING_STEPS + 120; i += 1) {
      frames(bumped, 1);
      slowest = Math.min(slowest, last(bumped.story.flies).speed);
      expect(bumped.controller.hud().feedback).toBeNull();
    }
    expect(slowest).toBeLessThan(CRUISE * 0.75);
    bumped.controller.dispose();
  });

  it("flies through an old landing gate without landing or a word", () => {
    const dir = HOME_GATE.direction;
    const yaw = Math.atan2(dir.x, -dir.z);
    // The spring launch releases 60 along the yaw and 100 up: put that 25 short of the gate's centre, heading through it.
    const pad: Pad = {
      island: "home", yaw,
      position: { x: HOME_GATE.center.x - Math.sin(yaw) * 85, y: HOME_GATE.center.y - 100, z: HOME_GATE.center.z + Math.cos(yaw) * 85 },
    };
    const rig = setup({ flight: { pad, sky: { ...SKY, floor: -500 } } });
    // Throttled right back: slow enough that the old gate would have landed her.
    rig.latch.input = { ...NEUTRAL, throttle: -1 };
    board(rig);
    frames(rig, SPRING_STEPS);
    const before = { ...rig.controller.position() };
    frames(rig, 120);
    expect(gateCrossed(HOME_GATE, before, rig.controller.position())).toBe(true);
    expect(rig.controller.mode).toBe("fly");
    expect(rig.controller.hud().feedback).toBeNull();
    // (The debug jump to a gate is not for a story's flight either.)
    const here = rig.controller.position();
    rig.controller.teleportToGate("lanternfall");
    rig.controller.teleportToObjective();
    expect(rig.controller.position()).toEqual(here);
    rig.controller.dispose();
  });

  it("keeps the chase camera at or above the flight's cameraFloor", () => {
    const rig = setup({ flight: { cameraFloor: 400 } });
    const free = setup();
    board(rig);
    board(free);
    let lowest = rig.camera.position.y;
    for (let i = 0; i < SPRING_STEPS + 120; i += 1) {
      frames(rig, 1);
      frames(free, 1);
      lowest = Math.min(lowest, rig.camera.position.y);
    }
    expect(lowest).toBeGreaterThanOrEqual(400);
    // Left to itself it rides 14 above a plane that is about 100 up.
    expect(free.camera.position.y).toBeLessThan(200);
    expect(free.camera.position.y).toBeGreaterThan(90);
    rig.controller.dispose();
    free.controller.dispose();
  });

  it("stops the chase camera where it is while the story holds it, turning only to watch her go", () => {
    const rig = setup();
    board(rig);
    frames(rig, SPRING_STEPS + 90);
    const plane = flown(rig);
    const from = plane.position.clone();
    const stood = rig.camera.position.clone();
    rig.story.cameraHold = true;
    for (let i = 0; i < 150; i += 1) {
      frames(rig, 1);
      expect(rig.camera.position.distanceTo(stood)).toBe(0);
    }
    expect(plane.position.distanceTo(from)).toBeGreaterThan(100);
    const look = rig.camera.getWorldDirection(new THREE.Vector3());
    expect(look.dot(plane.position.clone().sub(rig.camera.position).normalize())).toBeGreaterThan(0.999);
    // Let go: straight back behind the plane rather than a sweep across the sea.
    rig.story.cameraHold = false;
    frames(rig, 1);
    expect(rig.camera.position.distanceTo(plane.position)).toBeCloseTo(Math.hypot(42, 14), 0);
    expect(rig.camera.position.x).toBeLessThan(plane.position.x);
    rig.controller.dispose();
  });
});

describe("mooring", () => {
  it("ends the flight: the plane back at the pad, her on the quay on foot, the follow camera behind her", () => {
    const rig = setup();
    board(rig);
    frames(rig, SPRING_STEPS + 120);
    expect(rig.controller.mode).toBe("fly");
    rig.controller.moor();
    expect(rig.controller.mode).toBe("walk");
    expect(rig.latch.enabled).toBe(false);
    expect(rig.controls.enabled).toBe(false);
    const courier = rig.world.getObjectByName("courier")!;
    expect(courier.visible).toBe(true);
    const here = rig.controller.position();
    expect(here).toEqual({ x: ASHORE.x, y: 0, z: ASHORE.z });
    expect(courier.position.distanceTo(new THREE.Vector3(here.x, here.y, here.z))).toBeLessThan(1e-9);
    expect(courier.rotation.y).toBeCloseTo(-ASHORE.heading, 9);
    const plane = flown(rig);
    expect(plane.position.x).toBeCloseTo(PAD.position.x, 9);
    expect(plane.position.y).toBeCloseTo(PAD.position.y + LIFT, 9);
    expect(plane.position.z).toBeCloseTo(PAD.position.z, 9);
    expect(yawOf(plane)).toBeCloseTo(PAD.yaw, 9);
    expect(rig.controller.hud().flight).toBeNull();
    // She walks again, the story is told so, and the view settles behind her at the follow distance.
    const told = rig.story.walks.length;
    frames(rig, 240);
    expect(rig.story.walks).toHaveLength(told + 240);
    expect(plane.visible).toBe(true);
    const head = new THREE.Vector3(here.x, here.y + FOLLOW.targetLift, here.z);
    expect(rig.camera.position.distanceTo(head)).toBeLessThan(FOLLOW.distance + 0.5);
    expect(rig.camera.fov).toBeCloseTo(FOLLOW.fov, 1);
    // And she can go up again.
    rig.story.answer = "board";
    rig.keys.press();
    frames(rig, 1);
    expect(rig.controller.mode).toBe("fly");
    rig.controller.dispose();
  });

  it("cuts the camera straight behind her under reduced motion, and flies it in otherwise", () => {
    const behind = (rig: Rig) => {
      const here = rig.controller.position();
      return rig.camera.position.distanceTo(new THREE.Vector3(here.x, here.y + FOLLOW.targetLift, here.z));
    };
    const reduced = setup();
    reduced.clock.reduced = true;
    board(reduced);
    frames(reduced, 60);
    reduced.controller.moor();
    reduced.controller.update(1 / 60);
    expect(behind(reduced)).toBeLessThan(FOLLOW.distance + 0.5);
    reduced.controller.dispose();

    const swooped = setup();
    board(swooped);
    frames(swooped, 60);
    swooped.controller.moor();
    swooped.controller.update(1 / 60);
    expect(behind(swooped)).toBeGreaterThan(FOLLOW.distance + 20);
    swooped.controller.dispose();
  });

  it("works from the middle of a take-off, and does nothing when she is already walking", () => {
    const rig = setup({ flight: { takeoff: TAKEOFF } });
    rig.controller.start();
    frames(rig, 10);
    const stood = rig.controller.position();
    rig.controller.moor();
    frames(rig, 2);
    expect(rig.controller.position()).toEqual(stood);
    expect(rig.controller.mode).toBe("walk");
    rig.story.answer = "board";
    rig.keys.press();
    frames(rig, 60);
    rig.story.answer = null;
    expect(rig.controller.mode).toBe("fly");
    rig.controller.moor();
    expect(rig.controller.mode).toBe("walk");
    const here = rig.controller.position();
    expect(here.x).toBe(ASHORE.x);
    expect(here.z).toBe(ASHORE.z);
    const flies = rig.story.flies.length;
    frames(rig, 30);
    expect(rig.story.flies).toHaveLength(flies);
    expect(flown(rig).position.x).toBeCloseTo(PAD.position.x, 9);
    rig.controller.dispose();
  });
});

describe("a plane the flight supplies", () => {
  function supplied() {
    const group = new THREE.Group();
    group.name = "Mail plane";
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const material = new THREE.MeshBasicMaterial();
    const body = new THREE.Mesh(geometry, material);
    body.castShadow = false;
    body.receiveShadow = false;
    const propeller = new THREE.Group();
    group.add(body, propeller);
    return { group, propeller, body, geometry, material };
  }

  it("is flown as it comes: not renamed, its shadows left alone, never disposed", () => {
    const mine = supplied();
    const geometryGone = vi.spyOn(mine.geometry, "dispose");
    const materialGone = vi.spyOn(mine.material, "dispose");
    const rig = setup({ flight: { takeoff: TAKEOFF, plane: { group: mine.group, propeller: mine.propeller } } });
    expect(mine.group.name).toBe("Mail plane");
    expect(mine.body.castShadow).toBe(false);
    expect(mine.body.receiveShadow).toBe(false);
    expect(mine.group.parent).toBeNull();
    // Compiled ahead with her figure and her dust.
    expect(rig.controller.walkObjects()).toContain(mine.group);

    // In the world while she walks: shown, parked at the pad.
    rig.controller.start();
    frames(rig, 5);
    expect(mine.group.parent).toBe(rig.world);
    expect(rig.world.getObjectByName("courierPlane")).toBeUndefined();
    expect(mine.group.visible).toBe(true);
    expect(mine.group.position.x).toBeCloseTo(PAD.position.x, 9);
    expect(mine.group.position.y).toBeCloseTo(PAD.position.y + LIFT, 9);
    expect(mine.group.position.z).toBeCloseTo(PAD.position.z, 9);
    expect(yawOf(mine.group)).toBeCloseTo(PAD.yaw, 9);

    // Flown in flight, its propeller turned.
    rig.story.answer = "board";
    rig.keys.press();
    frames(rig, TAKEOFF_STEPS + 30);
    expect(rig.controller.mode).toBe("fly");
    expect(mine.group.position.x).toBeGreaterThan(PAD.position.x + TAKEOFF.run);
    expect(mine.group.position.y).toBeGreaterThan(PAD.position.y + TAKEOFF.rise);
    expect(mine.propeller.rotation.z).not.toBe(0);
    const focus = rig.controller.focusPoint(new THREE.Vector3());
    expect(focus.distanceTo(mine.group.position)).toBe(0);

    // Out of the world on stop, and still whole after dispose.
    rig.controller.stop();
    expect(mine.group.parent).toBeNull();
    rig.controller.start();
    expect(mine.group.parent).toBe(rig.world);
    rig.controller.dispose();
    expect(mine.group.parent).toBeNull();
    expect(geometryGone).not.toHaveBeenCalled();
    expect(materialGone).not.toHaveBeenCalled();
    expect(mine.group.name).toBe("Mail plane");
    expect(mine.body.castShadow).toBe(false);
    expect(mine.body.receiveShadow).toBe(false);
  });

  it("is the controller's own plane otherwise: built, moored, shown and disposed by it", () => {
    const rig = setup();
    const plane = (rig.controller as unknown as { plane: { group: THREE.Group } }).plane.group;
    expect(plane.name).toBe("courierPlane");
    expect(rig.controller.walkObjects()).toContain(plane);
    rig.controller.start();
    frames(rig, 2);
    expect(plane.parent).toBe(rig.world);
    expect(plane.visible).toBe(true);
    expect(plane.position.x).toBeCloseTo(PAD.position.x, 9);
    const meshes: THREE.Mesh[] = [];
    plane.traverse((object) => { if (object instanceof THREE.Mesh) meshes.push(object); });
    const gone = meshes.map((mesh) => vi.spyOn(mesh.geometry, "dispose"));
    rig.controller.dispose();
    expect(plane.parent).toBeNull();
    for (const spy of gone) expect(spy).toHaveBeenCalled();
  });

  it("is not there at all without a flight (the walking island as it was)", () => {
    const rig = setup({ flight: null });
    const plane = (rig.controller as unknown as { plane: { group: THREE.Group } }).plane.group;
    expect(rig.controller.walkObjects()).not.toContain(plane);
    rig.controller.start();
    frames(rig, 2);
    expect(rig.world.getObjectByName("courierPlane")).toBeUndefined();
    expect(plane.visible).toBe(false);
    rig.controller.dispose();
  });
});

describe("a click that means something to the story", () => {
  it("walks her up to the spot the story answers with, and presses E for her as she arrives", () => {
    const rig = setup({ canvas: true });
    rig.controller.start();
    frames(rig, 60);
    const here = rig.controller.position();
    const spot = { x: here.x + 9, z: here.z + 4 };
    const rays: { from: Vec3; direction: Vec3 }[] = [];
    rig.story.aim = (from, direction) => { rays.push({ from: { ...from }, direction: { ...direction } }); return spot; };
    click(rig, 520, 180);
    // The click's ray, island-local: from the camera, one unit long.
    expect(rays).toHaveLength(1);
    expect(new THREE.Vector3(rays[0]!.from.x, rays[0]!.from.y, rays[0]!.from.z).distanceTo(rig.camera.position)).toBeLessThan(1e-6);
    expect(Math.hypot(rays[0]!.direction.x, rays[0]!.direction.y, rays[0]!.direction.z)).toBeCloseTo(1, 9);
    expect(rig.controller.routing).toBe(true);
    expect(rig.story.presses).toHaveLength(0);
    const away = (tick: WalkTick) => Math.hypot(tick.x - spot.x, tick.z - spot.z);
    let pressedOn = -1;
    for (let i = 0; i < 600 && pressedOn < 0; i += 1) {
      rig.clock.t += 16;
      frames(rig, 1);
      if (rig.story.presses.length > 0) pressedOn = rig.story.walks.length - 1;
    }
    // E on the very step she comes within reach (about a unit and a half), told to the story after her position.
    expect(pressedOn).toBeGreaterThan(0);
    expect(rig.story.presses).toEqual([rig.clock.t]);
    expect(away(rig.story.walks[pressedOn]!)).toBeLessThanOrEqual(1.5);
    expect(away(rig.story.walks[pressedOn - 1]!)).toBeGreaterThan(1.5);
    // She walks on to the spot itself, and E is not pressed twice.
    frames(rig, 120);
    expect(away(last(rig.story.walks))).toBeLessThan(0.3);
    expect(rig.controller.routing).toBe(false);
    expect(rig.story.presses).toHaveLength(1);
    rig.controller.dispose();
  });

  it("presses E at once when she is already there", () => {
    const rig = setup({ canvas: true });
    rig.controller.start();
    frames(rig, 60);
    const here = rig.controller.position();
    rig.story.aim = () => ({ x: here.x + 1.2, z: here.z });
    rig.clock.t = 9_000_000;
    expect(rig.controller.walkToScreen(400, 200)).toBe(false);
    expect(rig.controller.routing).toBe(false);
    rig.clock.t += 16;
    frames(rig, 1);
    expect(rig.story.presses).toEqual([9_000_000]);
    rig.controller.dispose();
  });

  it("forgets the errand when the keys take over, or the story holds her", () => {
    const arriving = (rig: Rig) => (rig.controller as unknown as { arriving: unknown }).arriving;
    const rig = setup({ canvas: true });
    rig.controller.start();
    frames(rig, 60);
    const here = rig.controller.position();
    const spot = { x: here.x + 12, z: here.z };
    rig.story.aim = () => spot;
    click(rig, 400, 200);
    frames(rig, 5);
    expect(arriving(rig)).toEqual(spot);
    rig.keys.strafe = 1;
    frames(rig, 1);
    rig.keys.strafe = 0;
    expect(rig.controller.routing).toBe(false);
    expect(arriving(rig)).toBeNull();
    // Reaching the place some other way presses nothing.
    rig.controller.walkTo(spot.x, spot.z);
    frames(rig, 400);
    expect(Math.hypot(rig.controller.position().x - spot.x, rig.controller.position().z - spot.z)).toBeLessThan(0.5);
    expect(rig.story.presses).toHaveLength(0);

    click(rig, 400, 200);
    frames(rig, 1);
    expect(rig.controller.routing).toBe(false); // (she is standing on it: E at once)
    expect(rig.story.presses).toHaveLength(1);
    rig.controller.teleportTo(here.x, here.z);
    click(rig, 400, 200);
    frames(rig, 5);
    expect(arriving(rig)).toEqual(spot);
    rig.story.hold = true;
    frames(rig, 1);
    expect(arriving(rig)).toBeNull();
    rig.story.hold = false;
    frames(rig, 200);
    expect(rig.story.presses).toHaveLength(1);
    rig.controller.dispose();
  });

  it("is an ordinary walk when the story answers null", () => {
    const rig = setup({ canvas: true });
    // The same click with no story at all: where an ordinary walk takes her.
    const plain = setup({ canvas: true, story: null, flight: null });
    const aim = vi.fn(() => null);
    rig.story.aim = aim;
    rig.controller.start();
    plain.controller.start();
    frames(rig, 120);
    frames(plain, 120);
    // The pavement a few units ahead of her, found on the screen as the camera now sees it.
    const here = rig.controller.position();
    const look = rig.camera.getWorldDirection(new THREE.Vector3());
    const length = Math.hypot(look.x, look.z);
    const pixel = onScreen(rig, here.x + (look.x / length) * 7, 0, here.z + (look.z / length) * 7);
    click(rig, pixel.x, pixel.y);
    click(plain, pixel.x, pixel.y);
    expect(aim).toHaveBeenCalledTimes(1);
    expect(rig.controller.routing).toBe(true);
    expect(plain.controller.routing).toBe(true);
    frames(rig, 400);
    frames(plain, 400);
    expect(rig.controller.routing).toBe(false);
    const after = rig.controller.position();
    expect(Math.hypot(after.x - here.x, after.z - here.z)).toBeGreaterThan(2);
    expect(after).toEqual(plain.controller.position());
    // Arriving presses nothing: it was not the story's place.
    expect(rig.story.presses).toHaveLength(0);
    rig.controller.dispose();
    plain.controller.dispose();
  });
});

describe("three draw calls back", () => {
  /** Stands in for the renderer having drawn the mesh (three calls this after each draw). */
  const drawn = (mesh: THREE.Object3D) => (mesh.onAfterRender as unknown as () => void)();

  it.each([["with a story", {}], ["with neither story nor flight", { story: null, flight: null }]] as const)(
    "hides the dust, the ring and the × while they show nothing (%s)", (_name, options) => {
      const rig = setup(options);
      rig.controller.start();
      const dust = rig.world.getObjectByName("Courier dust")!;
      const ring = rig.world.getObjectByName("Route mark")!;
      const cross = rig.world.getObjectByName("Refused mark")!;
      const showing = () => [dust.visible, ring.visible, cross.visible];
      // Until each has been drawn once it stays in the frame, empty: its shader is built with the walk's first frame,
      // as it always was, not at her first puff or click.
      frames(rig, 3);
      expect(showing()).toEqual([true, true, true]);
      drawn(dust);
      frames(rig, 1);
      expect(showing()).toEqual([false, true, true]);
      drawn(ring);
      drawn(cross);
      frames(rig, 1);
      expect(showing()).toEqual([false, false, false]);

      // Dust: there for a landing's puffs, gone when they have faded.
      rig.keys.jump();
      let puffed = false;
      for (let i = 0; i < 90; i += 1) {
        frames(rig, 1);
        if (rig.jumps.down > 0 && !puffed) {
          puffed = true;
          expect(showing()).toEqual([true, false, false]);
        }
      }
      expect(puffed).toBe(true);
      expect(showing()).toEqual([false, false, false]);

      // The ring: there while she follows a route and while it shrinks away after.
      const here = rig.controller.position();
      expect(rig.controller.walkTo(here.x + 6, here.z)).toBe(true);
      frames(rig, 1);
      expect(ring.visible).toBe(true);
      let ringShown = 0;
      for (let i = 0; i < 300; i += 1) {
        frames(rig, 1);
        if (ring.visible) ringShown += 1;
        // (Shown for as long as she is on her way.)
        if (rig.controller.routing) expect(ring.visible).toBe(true);
      }
      expect(rig.controller.routing).toBe(false);
      expect(ringShown).toBeGreaterThan(20);
      expect(ring.visible).toBe(false);
      expect(cross.visible).toBe(false);

      // The ×: there for its 0.6 s.
      rig.controller.refuseAt(here.x + 3, here.z);
      frames(rig, 1);
      expect(cross.visible).toBe(true);
      frames(rig, 20);
      expect(cross.visible).toBe(true);
      frames(rig, 30);
      expect(cross.visible).toBe(false);
      // Hidden, not removed: all three are still in the world.
      expect([dust.parent, ring.parent, cross.parent]).toEqual([rig.world, rig.world, rig.world]);
      rig.controller.dispose();
    });

  it("never shows the dust under reduced motion (there are no puffs to show)", () => {
    const rig = setup();
    rig.clock.reduced = true;
    rig.controller.start();
    const dust = rig.world.getObjectByName("Courier dust")!;
    drawn(dust);
    rig.keys.jump();
    for (let i = 0; i < 90; i += 1) {
      frames(rig, 1);
      expect(dust.visible).toBe(false);
    }
    expect(rig.jumps.down).toBe(1);
    rig.controller.dispose();
  });
});
