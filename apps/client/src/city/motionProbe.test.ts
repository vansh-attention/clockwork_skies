import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCameraWorld, type CameraWorld } from "../courier/cameraWorld";
import { CourierController, type CourierProbe, type WalkKeys } from "../courier/CourierController";
import { FOLLOW, FollowCamera } from "../courier/followCamera";
import { NEUTRAL_FLIGHT } from "../courier/flightInput";
import { Palette } from "./kit";
import { MOTION_CAPACITY, MOTION_COLUMNS, MotionProbe, refreshGuess, withoutCourier } from "./motionProbe";

/** Record one frame drawn at `t` (ms), with x standing in for everything else the scene would fill in. */
function frame(probe: MotionProbe, t: number): void {
  probe.row.t = t;
  probe.row.x = t * 2;
  probe.record(probe.row);
}

describe("MotionProbe", () => {
  it("records a row a frame only while recording, and reads them oldest first once the ring wraps", () => {
    const probe = new MotionProbe({ capacity: 4 });
    expect(new MotionProbe().capacity).toBe(MOTION_CAPACITY);
    frame(probe, 1);
    expect(probe.read().rows).toBe(0);
    probe.start();
    expect(probe.recording).toBe(true);
    for (let t = 10; t < 16; t += 1) frame(probe, t);
    probe.stop();
    frame(probe, 16);
    const read = probe.read();
    expect(read.rows).toBe(4);
    expect(read.capacity).toBe(4);
    expect(Object.keys(read.columns)).toEqual([...MOTION_COLUMNS]);
    expect(read.columns.t).toEqual([12, 13, 14, 15]);
    expect(read.columns.x).toEqual([24, 26, 28, 30]);
    expect(read.passes).toBeNull();
    expect(Array.isArray(read.columns.camDist)).toBe(true);
  });

  it("starts afresh: rows, marks and long frames from before are forgotten", () => {
    const probe = new MotionProbe({ capacity: 8 });
    probe.start();
    frame(probe, 1);
    probe.mark("old");
    probe.longFrame(5, 60, 10);
    probe.start();
    frame(probe, 2);
    const read = probe.read();
    expect(read.columns.t).toEqual([2]);
    expect(read.marks).toEqual([]);
    expect(read.loaf).toEqual([]);
  });

  it("marks the row that comes next, keeps at most 64 marks, and counts their rows from the oldest row kept", () => {
    const probe = new MotionProbe({ capacity: 4 });
    probe.start();
    probe.mark("walk");
    frame(probe, 1);
    frame(probe, 2);
    probe.mark("run");
    frame(probe, 3);
    let read = probe.read();
    expect(read.marks.map(({ label, row }) => [label, row])).toEqual([["walk", 0], ["run", 2]]);
    expect(read.marks.every((mark) => Number.isFinite(mark.t))).toBe(true);
    // Two more rows push the first two out of the ring: the marks' rows follow.
    frame(probe, 4);
    frame(probe, 5);
    read = probe.read();
    expect(read.columns.t).toEqual([2, 3, 4, 5]);
    expect(read.marks.map(({ row }) => row)).toEqual([-1, 1]);
    for (let i = 0; i < 70; i += 1) probe.mark(`mark ${i}`);
    expect(probe.read().marks).toHaveLength(64);
  });

  it("writes into the same typed arrays however long it records", () => {
    const probe = new MotionProbe({ capacity: 16, passes: true });
    const ring = probe as unknown as { columns: Float64Array[]; passColumns: Float64Array[] };
    const columns = [...ring.columns, ...ring.passColumns];
    probe.start();
    for (let t = 0; t < 100; t += 1) frame(probe, t);
    const after = [...ring.columns, ...ring.passColumns];
    expect(after).toHaveLength(columns.length);
    after.forEach((column, i) => {
      expect(column).toBe(columns[i]);
      expect(column.length).toBe(16);
    });
  });

  it("puts each frame's GPU times per pass on the row of the frame they timed, and drops those of frames it did not record", () => {
    const probe = new MotionProbe({ capacity: 8, passes: true });
    const before = probe.nextFrame;
    frame(probe, 0);
    probe.start();
    const first = probe.nextFrame;
    frame(probe, 1);
    const second = probe.nextFrame;
    frame(probe, 2);
    expect(probe.read().passes!.painted).toEqual([-1, -1]);
    probe.resolvePasses(second, [0.5, 6, 2, 1, 0.25]);
    probe.resolvePasses(before, [9, 9, 9, 9, 9]);
    let passes = probe.read().passes!;
    expect(passes.prepass).toEqual([-1, 0.5]);
    expect(passes.painted).toEqual([-1, 6]);
    expect(passes.overlay).toEqual([-1, 0.25]);
    // Times arrive a few frames late, after recording may have stopped; frames after that have no row.
    probe.stop();
    const unrecorded = probe.nextFrame;
    frame(probe, 3);
    probe.resolvePasses(first, [1, 2, 3, 4, 5]);
    probe.resolvePasses(unrecorded, [9, 9, 9, 9, 9]);
    passes = probe.read().passes!;
    expect(passes.line).toEqual([3, 2]);
    expect(probe.read().rows).toBe(2);
    // A new recording does not take the old one's late arrivals.
    probe.start();
    frame(probe, 4);
    probe.resolvePasses(second, [7, 7, 7, 7, 7]);
    expect(probe.read().passes!.painted).toEqual([-1]);
  });

  it("keeps the last 64 long animation frames, oldest first", () => {
    const probe = new MotionProbe();
    probe.start();
    for (let i = 0; i < 70; i += 1) probe.longFrame(i * 100, 60 + i, i);
    const loaf = probe.read().loaf;
    expect(loaf).toHaveLength(64);
    expect(loaf[0]).toEqual({ start: 600, duration: 66, blockingDuration: 6 });
    expect(loaf[63]).toEqual({ start: 6900, duration: 129, blockingDuration: 69 });
  });

  it("offers start, stop, mark, read and recording as the page's handle", () => {
    const probe = new MotionProbe({ capacity: 8 });
    const handle = probe.handle;
    expect(handle.recording).toBe(false);
    handle.start();
    expect(handle.recording).toBe(true);
    handle.mark("go");
    frame(probe, 1);
    handle.stop();
    expect(handle.recording).toBe(false);
    expect(handle.read().marks.map((mark) => mark.label)).toEqual(["go"]);
    expect(handle.read().columns.t).toEqual([1]);
  });

  it("leaves the courier's columns empty for a frame without her", () => {
    const row = withoutCourier(new MotionProbe({ capacity: 1 }).row);
    expect([row.x, row.y, row.z, row.heading, row.speed, row.grounded, row.camYaw, row.camPitch, row.camDist].every(Number.isNaN)).toBe(true);
    expect([row.steps, row.alpha, row.intent]).toEqual([0, 0, 0]);
  });
});

describe("the frame interval strip", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Just enough of a document for the strip: elements that note what is done to them, and a 2D context that notes text. */
  function fakeDocument() {
    const texts: string[] = [];
    let bars = 0;
    const context = {
      font: "", fillStyle: "",
      clearRect: () => {},
      fillRect: () => { bars += 1; },
      fillText: (text: string) => { texts.push(text); },
    };
    type Element = {
      style: { cssText: string }; attributes: Record<string, string>; children: unknown[]; width: number; height: number;
      removed: boolean; shadowMode: string; shadowChildren: unknown[];
      setAttribute(name: string, value: string): void; appendChild(child: unknown): unknown;
      attachShadow(init: { mode: string }): { appendChild(child: unknown): unknown };
      getContext(kind: string): unknown; remove(): void;
    };
    const created: Element[] = [];
    const createElement = (): Element => {
      const element: Element = {
        style: { cssText: "" }, attributes: {}, children: [], width: 300, height: 150, removed: false, shadowMode: "", shadowChildren: [],
        setAttribute(name, value) { element.attributes[name] = value; },
        appendChild(child) { element.children.push(child); return child; },
        attachShadow(init) {
          element.shadowMode = init.mode;
          return { appendChild: (child: unknown) => { element.shadowChildren.push(child); return child; } };
        },
        getContext: (kind) => (kind === "2d" ? context : null),
        remove() { element.removed = true; },
      };
      created.push(element);
      return element;
    };
    const body = createElement();
    return { doc: { createElement, body } as unknown as Document, body, created, texts, get bars() { return bars; } };
  }

  it("is a fixed, unclickable, hidden-from-readers canvas at the screen's own pixels, kept out of the page's canvas queries", () => {
    vi.stubGlobal("devicePixelRatio", 1.25);
    const fake = fakeDocument();
    const probe = new MotionProbe({ capacity: 8, strip: fake.doc });
    const host = fake.body.children[0] as (typeof fake.created)[number];
    const canvas = fake.created.find((element) => element !== host && element !== fake.body)!;
    expect(host.attributes["aria-hidden"]).toBe("true");
    expect(host.style.cssText).toContain("position:fixed");
    expect(host.style.cssText).toContain("pointer-events:none");
    expect(host.style.cssText).toContain("width:260px;height:56px");
    expect(host.shadowMode).toBe("closed");
    expect(host.shadowChildren).toEqual([canvas]);
    expect([canvas.width, canvas.height]).toEqual([325, 70]);
    probe.dispose();
    expect(host.removed).toBe(true);
  });

  it("draws every frame, recording or not, and rewrites its label at most four times a second", () => {
    const fake = fakeDocument();
    const probe = new MotionProbe({ capacity: 8, strip: fake.doc });
    const label = () => fake.texts[fake.texts.length - 1];
    const at144 = (i: number) => i * 1000 / 144;
    // A quarter of a second of frames: the label was written at the first, before any interval had come.
    let i = 0;
    for (; at144(i) < 250; i += 1) frame(probe, at144(i));
    expect(fake.texts).toHaveLength(i);
    expect(label()).toBe("measuring frames");
    // With no median yet, a frame is just the backdrop.
    expect(fake.bars).toBe(i);
    for (; at144(i) < 1000; i += 1) frame(probe, at144(i));
    expect(fake.texts).toHaveLength(i);
    expect(label()).toBe("median 6.9 ms · ~144 Hz");
    // Then every frame draws its bars and the three guides over the backdrop.
    const drawn = fake.bars;
    frame(probe, at144(i));
    i += 1;
    expect(fake.bars - drawn).toBe(1 + Math.min(i - 1, 180) + 3);
    // A slower screen: the label follows once the last 180 frames are mostly the new ones.
    const start = at144(i);
    for (let j = 1; j <= 180; j += 1) frame(probe, start + j * 1000 / 60);
    expect(label()).toBe("median 16.7 ms · ~60 Hz");
    expect(probe.read().rows).toBe(0);
  });

  it("guesses the common refresh rate nearest a frame interval", () => {
    expect(refreshGuess(1000 / 144)).toBe(144);
    expect(refreshGuess(16.9)).toBe(60);
    expect(refreshGuess(8.4)).toBe(120);
    expect(refreshGuess(0)).toBe(0);
    expect(refreshGuess(Number.NaN)).toBe(0);
  });
});

describe("what the courier and her camera give the probe", () => {
  class Keys implements WalkKeys {
    forward = 0;
    strafe = 0;
    run = false;
    takeInteract(): number | null { return null; }
  }

  function controller() {
    const keys = new Keys();
    const camera = new THREE.PerspectiveCamera(34, 16 / 9, 2, 7000);
    const controls = {
      target: new THREE.Vector3(), enabled: false, enablePan: true, minDistance: 0, maxDistance: 0, maxPolarAngle: Math.PI,
      autoRotate: true, update: () => true,
    };
    const flightInput = { enable() {}, disable() {}, latest: () => NEUTRAL_FLIGHT };
    const courier = new CourierController({ world: new THREE.Scene(), camera, controls, palette: new Palette(), keys, flightInput, now: () => 1_000_000 });
    courier.start();
    return { courier, keys };
  }

  it("fills the steps run, the blend between them, the keys' intent and the drawn courier", () => {
    const { courier, keys } = controller();
    const out = withoutCourier(new MotionProbe({ capacity: 1 }).row) as CourierProbe;
    courier.update(1 / 60);
    courier.probeInto(out);
    expect(out.steps).toBe(1);
    expect(out.intent).toBe(0);
    expect(out.grounded).toBe(1);
    expect([out.x, out.y, out.z, out.heading, out.speed, out.alpha].every(Number.isFinite)).toBe(true);
    expect([out.camYaw, out.camPitch].every(Number.isFinite)).toBe(true);
    expect(out.camDist).toBeGreaterThan(0);
    // At 144 frames a second most frames run no step, and a second runs 60 of them.
    let steps = 0;
    keys.forward = 1;
    for (let i = 0; i < 144; i += 1) {
      courier.update(1 / 144);
      courier.probeInto(out);
      steps += out.steps;
      expect(out.steps).toBeLessThanOrEqual(1);
      expect(out.alpha).toBeGreaterThanOrEqual(0);
      expect(out.alpha).toBeLessThanOrEqual(1);
    }
    expect(steps).toBeGreaterThanOrEqual(59);
    expect(steps).toBeLessThanOrEqual(61);
    expect(out.intent).toBe(1);
    expect(out.speed).toBeGreaterThan(0);
    courier.setSuspended(true);
    courier.probeInto(out);
    expect(out.intent).toBe(0);
    courier.dispose();
  });

  it("gives the follow camera's yaw, its pitch with any rise, and its actual distance", () => {
    const view = (follow: FollowCamera) => follow.probeInto({ yaw: NaN, pitch: NaN, distance: NaN });
    /** A follow camera snapped behind a subject at the origin facing north, so it stands to the south (+Z). */
    const snapped = (world: CameraWorld | null, heading = 0) => {
      const camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.5, 5000);
      const follow = new FollowCamera(camera);
      follow.setWorld(world, { x: 0, y: 0, z: 0 });
      follow.snapBehind({ x: 0, y: 0, z: 0, heading, vx: 0, vz: 0 });
      return { camera, follow };
    };
    const ground = { surfaceAt: () => ({ height: 0, walkable: true }) };
    // In the open: the view's own yaw, its pitch and the zoom distance.
    expect(view(snapped(null, 0.5).follow)).toEqual({ yaw: 0.5, pitch: FOLLOW.pitch, distance: FOLLOW.distance });

    // A tall wall behind her pulls the camera in, and no rise clears it. The distance is then where the camera actually
    // stands: on the line from her eyes to its full orbit position, that fraction of the way along.
    const wall = createCameraWorld({ ground, islandRadius: 1000, houses: [{ x: 0, z: 9.5, theta: 0, y: 0, width: 60, depth: 8, height: 40 }] });
    const pinned = snapped(wall);
    const lift = FOLLOW.sightLift - FOLLOW.targetLift;
    const fullFromEyes = Math.sqrt(FOLLOW.distance ** 2 - 2 * lift * FOLLOW.distance * Math.sin(FOLLOW.pitch) + lift ** 2 + FOLLOW.shoulder ** 2);
    const pulledIn = (pinned.camera.position.distanceTo(new THREE.Vector3(0, FOLLOW.sightLift, 0)) * FOLLOW.distance) / fullFromEyes;
    expect(pulledIn).toBeLessThan(FOLLOW.distance - 1);
    const pinnedView = view(pinned.follow);
    expect(pinnedView.distance).toBeCloseTo(pulledIn, 9);
    expect(pinnedView.pitch).toBe(FOLLOW.pitch);

    // Something low behind her makes the view rise rather than pull in: the pitch given is the camera's actual elevation
    // over the point it orbits (her chest, moved over the shoulder), above the resting pitch.
    const low = createCameraWorld({ ground, islandRadius: 1000, boxes: [{ x: 0, z: 3, theta: 0, halfX: 6, halfZ: 1.2, bottom: 0, top: 3.95 }] });
    const risen = snapped(low);
    const offset = risen.camera.position.clone().sub(new THREE.Vector3(FOLLOW.shoulder, FOLLOW.targetLift, 0));
    const elevation = Math.asin(offset.y / offset.length());
    expect(elevation).toBeGreaterThan(FOLLOW.pitch + 0.05);
    const risenView = view(risen.follow);
    expect(risenView.pitch).toBeCloseTo(elevation, 9);
    expect(risenView.distance).toBeCloseTo(offset.length(), 9);
    expect(risenView.distance).toBeCloseTo(FOLLOW.distance, 9);
  });
});
