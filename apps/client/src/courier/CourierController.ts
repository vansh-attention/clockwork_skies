import * as THREE from "three";
import { MATCH_RULES } from "@clockwork/shared";
import type { Vec3 } from "@clockwork/shared";
import { enableShadows, type MaterialSource } from "../city/kit";
import { cycleMs, tickValue } from "../city/clockwork";
import { DISTRICTS } from "../city/districts";
import { createCityLayout, createHillTownLayout, polarToXZ, type CityLayout } from "../city/layout";
import { fitIndicator } from "../hudMarker";
import { createPlaneModel } from "../planeModel";
import { FixedClock } from "../space/clock";
import { easeFactor, fit, lerp, lerpFPS, shortestAngle, stepSpring, type Spring } from "../motion/ease";
import { animateBeacon, animateCourier, animateHuman, createBeacon, createCourierModel, disposeModel, type CourierModel } from "./models";
import { animateFigureExpression, createFigurePose } from "./figure";
import { createHumanGait, humanPose, relaxPose, resetHumanGait, updateHumanGait } from "./humanGait";
import { FlightInputLatch, NEUTRAL_FLIGHT } from "./flightInput";
import {
  HOME_GATE, HOME_PAD, KEEPER_DOOR, LANTERNFALL_CENTER, LANTERNFALL_GATE, LANTERNFALL_PAD,
  createHomeWalkWorld, createLanternfallCameraWorld, createLanternfallWalkWorld, gateCrossed, launchRelease, launcherBox, skyWorld,
  type Gate, type Pad,
} from "./outpost";
import { createSkyPlane, stepSkyPlane, type FlightInput, type SkyPlane, type SkyWorld } from "./skyFlight";
import {
  LANDING_SPEED, TASKS, TaskRunner,
  type Anchor, type AnchorId, type CourierMode, type IslandId, type StepKind, type TaskEvent, type TaskDef, type TaskSnapshot, type TaskStep,
} from "./tasks";
import { WALK, createWalker, stepWalker, type Walker } from "./walker";
import { createGait, createPose, gaitPose, resetGait, updateGait } from "./gait";
import { createHomeCameraWorld, type CameraWorld } from "./cameraWorld";
import { createDust, type Dust } from "./dust";
import { FOLLOW, FollowCamera, attachFollowInput, type FollowProbe, type FollowSubject } from "./followCamera";
import { createHillTownWalkWorld, type WalkWorld } from "./walkWorld";
import { ROUTE, RouteFollower, findRoute, nearestStandable, warmRouteGrid, type Point } from "./walkTo";
import type { CourierFlight, CourierStory, CourierTakeoff } from "./story";

/**
 * The walking half of the courier controller: it owns the courier model, the task beacon, the follow camera and the
 * task runner, and feeds them from keyboard input. In fly mode it also owns the plane, the flight input and the chase camera.
 *
 * A story told on the island (story.ts) reaches it as two optional objects: `story` is told where she walks and flies
 * and is asked what E does; `flight` says where a plane is moored and what sky it flies in. With neither, nothing here
 * behaves any differently.
 */

export type WalkKeys = {
  /** −1..1 each: W/S or ↑/↓ forward, D/A or →/← strafe; Shift runs. */
  readonly forward: number;
  readonly strafe: number;
  readonly run: boolean;
  /** The wall-clock time (ms) of the oldest unread E press, or null when there is none; reading it clears it. */
  takeInteract(): number | null;
  /** Whether Space was pressed since the last read; reading it clears it. Optional: without it the courier never jumps. */
  takeJump?(): boolean;
};

/** x/y are percentages of the canvas; `bearing` is degrees with 0 = up, for an edge arrow. */
/** Diagnostics (see CourierController.motion): simulated speed and the drawn gait. */
export type CourierMotion = { speed: number; phase: number; move: number; walk: number; jog: number; run: number };
/**
 * Her frame as the debug motion probe records it (see CourierController.probeInto): where she is drawn and which way
 * she faces, her walking speed, whether she stands on the ground (1 or 0), the fixed steps the last update ran and how
 * far it then stood between two, whether the keys ask her to move (1 or 0), and the walking camera's yaw, pitch and
 * actual distance (NaN while flying, when it is not the view).
 */
export type CourierProbe = {
  x: number; y: number; z: number; heading: number; speed: number; grounded: number; steps: number; alpha: number; intent: number;
  camYaw: number; camPitch: number; camDist: number;
};
export type MarkerState = { visible: boolean; x: number; y: number; offscreen: boolean; bearing: number; distance: number };
export type Feedback = { text: string; tone: "good" | "warn" | "info" };
/** The flight readout; null while walking. */
export type FlightHud = {
  speed: number;
  altitude: number;
  boost: number;
  boostLocked: boolean;
  /** Distance to the gate the plane is heading for: the task's land gate, or the other island's gate in free flight. */
  gateDistance: number;
  landingSpeed: number;
  tooFast: boolean;
  pointerLocked: boolean;
  turningBack: boolean;
};
export type CourierHud = {
  mode: CourierMode;
  task: TaskSnapshot;
  marker: MarkerState;
  feedback: Feedback | null;
  /** The interaction hint now: the task's prompt, else the free-flight prompt near the pad, else null. */
  prompt: string | null;
  flight: FlightHud | null;
};

/** What the controller needs from the flight controls (a FlightInputLatch fits). */
export type FlightInputLike = { enable(): void; disable(): void; latest(): Readonly<FlightInput> };

export type ControlsLike = {
  target: THREE.Vector3;
  update(dt?: number): unknown;
  enabled: boolean;
  enablePan: boolean;
  minDistance: number;
  maxDistance: number;
  maxPolarAngle: number;
  autoRotate: boolean;
};

/** Her body against other people, as a share of her collision radius (WALK.radius 1.5: 0.45). */
const PERSON_BODY = 0.3;

export type CourierControllerOptions = {
  /** A walking experience, without the retired clock and flight quest loop. */
  freeRoam?: boolean;
  world: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: ControlsLike;
  /** The city's shared palette (the courier and beacon reuse its materials). */
  palette: MaterialSource;
  /** The canvas that receives flight input and pointer lock; used for the default flight input. */
  canvas?: HTMLElement;
  /** Default: a FlightInputLatch on `canvas`, or neutral controls when there is no canvas. */
  flightInput?: FlightInputLike;
  /** Default: createCityLayout(). Used for the task anchors. */
  layout?: CityLayout;
  /** Default: createHomeWalkWorld() (the hill town plus the home launcher's uprights). */
  walkWorld?: WalkWorld;
  /**
   * People in the home town (world coordinates): whether a body of `radius` at (x, z) would touch one. The courier
   * walks round them; only her own step uses it (not the camera, the task anchors or the spawn).
   */
  people?: (x: number, z: number, radius: number) => boolean;
  /** Default: a DOM keyboard reader attached in start() and removed in stop(), only when `window` exists. */
  keys?: WalkKeys;
  /** Wall-clock milliseconds; default Date.now. Task timing (tick presses) uses this clock. */
  now?: () => number;
  reducedMotion?: () => boolean;
  /** Called when she leaves the ground on a jump, and when she comes back down (for sound). */
  onJump?: () => void;
  onLand?: () => void;
  /**
   * A story told on the island (story.ts). With one, the old three-task round is not run: each walking step is told to
   * the story, E is the story's to answer ("board" takes off when a `flight` is given), the old prompts are never
   * shown, and while it holds her she stands and listens.
   */
  story?: CourierStory;
  /**
   * A moored plane and the sky it flies in (story.ts). With one, the pad, the sky and (if supplied) the plane are the
   * flight's own, there are no landing gates, and `moor()` is the way back to the quay.
   */
  flight?: CourierFlight;
};

const SPAWN_RADIUS = 50;
/** West of the clock tower (bearing 270 degrees, clockwise from north), facing west. */
const SPAWN_BEARING = 270 * Math.PI / 180;
const SPAWN_HEADING = -Math.PI / 2;
const FEEDBACK_MS = 1600;
/** Height above a task target for both the beacon and the HUD marker. */
const TARGET_LIFT = 10;
const MAX_ANIMATION_DT = 0.1;
/** A sudden step in height (a kerb, a stair) is eased out on a critically damped spring this stiff (rad/s). */
const SHOWN_Y_OMEGA = 22;
/** A height change bigger than this is a teleport, not a step, and is shown at once. */
const SHOWN_Y_SNAP = 3;
/** Height changes faster than this (units/s) are steps to ease; anything slower is a slope, followed exactly. */
const SLOPE_RATE = 12;
const STEP_MIN = 0.15;
/** A Space press stays queued this long, so pressing just before touching down still jumps. */
const JUMP_BUFFER_SECONDS = 0.15;
/** She steps round small things in her way (walker.ts SLIP); `?slip=0` turns it off for A/B. */
const SLIP_ROUND = typeof window === "undefined" || new URLSearchParams(window.location.search).get("slip") !== "0";
const switchOff = (name: string, off: string) => typeof window !== "undefined" && new URLSearchParams(window.location.search).get(name) === off;
/** Click a spot to walk there, a short right click to jump (walkTo.ts); `?pointer=off` for A/B. */
const POINTER_WALK = !switchOff("pointer", "off");
/** The camera swings behind her while she follows a route; `?routecam=off` for A/B. */
const ROUTE_CAMERA = !switchOff("routecam", "off");
/** The destination's ink ring: its radii and lift (units), and seconds to ink in and to shrink out. */
const MARK = { inner: 0.55, outer: 0.9, lift: 0.06, in: 0.15, out: 0.25 } as const;
/**
 * Following a route: plan again after less than `progress` units in `seconds`, round the people within `window` units
 * of her; give up after `tries`.
 */
const STUCK = { seconds: 0.75, progress: 0.25, tries: 3, window: 32 } as const;
/** A click that cannot be walked to shows a small × there for `seconds`. */
const REFUSED = { seconds: 0.6, size: 1.3, bar: 0.22 } as const;
/** A click on something of the story's walks her up to it; she has arrived, and E is pressed for her, within this of the spot. */
const ARRIVE_REACH = 1.5;

/**
 * The dust, the destination ring and the refused-click × are instanced meshes that are never culled, so each cost a
 * draw call on every frame, even with nothing to show. This hides a mesh while it is empty. It is still drawn once
 * first (three calls `onAfterRender` when it has been): its shader is then built with the walk's first frame, as it
 * always was, and never in the middle of a walk at her first puff or click.
 */
class DrawnWhenShowing {
  private drawn = false;
  constructor(private readonly mesh: THREE.Object3D) {
    mesh.onAfterRender = () => { this.drawn = true; };
  }
  set(showing: boolean): void { this.mesh.visible = showing || !this.drawn; }
}

/** The × for a refused click: two crossed bars, as two instances of the dust's own material (no shader of its own). */
function createRefusedMark(palette: MaterialSource): THREE.InstancedMesh {
  const geometry = new THREE.BoxGeometry(REFUSED.size, 0.05, REFUSED.bar);
  const mark = new THREE.InstancedMesh(geometry, palette.get("dust"), 2);
  mark.name = "Refused mark";
  mark.frustumCulled = false;
  mark.castShadow = false;
  mark.receiveShadow = false;
  const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  mark.setMatrixAt(0, hidden);
  mark.setMatrixAt(1, hidden);
  return mark;
}

/** The destination ring: one instance of the dust's own material, so it adds no shader of its own. */
function createRouteMark(palette: MaterialSource): THREE.InstancedMesh {
  const geometry = new THREE.RingGeometry(MARK.inner, MARK.outer, 32).rotateX(-Math.PI / 2);
  const mark = new THREE.InstancedMesh(geometry, palette.get("dust"), 1);
  mark.name = "Route mark";
  mark.frustumCulled = false;
  mark.castShadow = false;
  mark.receiveShadow = false;
  mark.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0));
  return mark;
}
/**
 * Dust puffs, as the reference's footstep particles: none on take-off; a pair on landing; while moving over the ground
 * faster than about half the jog, a try every half second that comes good every other time (the reference tosses a
 * coin), at one foot then the other, a little behind; never more than two in the air at once.
 */
const DUST = {
  landing: 2, landingRadius: 0.35, stepRadius: 0.25, every: 0.5, fromSpeed: 0.55 * WALK.walkSpeed, side: 0.27, back: 0.4, most: 2,
} as const;
/** Teleport spots keep this much height margin inside the anchor's allowed height difference. */
const TELEPORT_DY_MARGIN = 1;
const SPOT_RINGS = 8;
const SPOT_RING_POINTS = 24;
const SPOT_REACH = 0.9;

const NO_FLIGHT_INPUT: FlightInputLike = { enable() {}, disable() {}, latest: () => NEUTRAL_FLIGHT };
const ARC_SECONDS = 1.2;
const ARC_SECONDS_REDUCED = 0.25;
const ARC_PITCH = 0.5;
const PLANE_PAD_LIFT = 1.2;
/**
 * A story's take-off (story.ts CourierTakeoff), as shares of its length: she runs along the water until `lift`, and a
 * camera standing on the bank (`shot`) watches until `meet`, then comes round to meet the chase camera by the end.
 */
const TAKEOFF = { lift: 0.35, meet: 0.55 } as const;
/** 0 to 1 with no speed or acceleration at either end. */
const smoother = (t: number) => { const u = Math.min(1, Math.max(0, t)); return u * u * u * (u * (u * 6 - 15) + 10); };
const NEAR_PAD = 10;
/**
 * How far inward of the pad the courier steps off after landing: far enough that the follow camera, settling about
 * 19 behind the courier, ends up past the launcher arch (6.5 tall, 8 behind the pad) with the arch behind it, not
 * hanging across the bottom of the view.
 */
const LAND_OFFSET = 32;
/**
 * The flight chase camera: `back` behind and `up` above the plane, looking `look` ahead of it. Position eases at
 * k60 (height a little more lazily, so climbs and dives feel floaty), the look point eases too, and in a turn the
 * view leads into it by `turnLead` units per rad/s of yaw rate (at most `turnLeadMax`).
 */
const CHASE = { back: 42, up: 14, look: 30, k60: 0.07, upK60: 0.05, lookK60: 0.2, turnLead: 22, turnLeadMax: 28, turnK60: 0.08 } as const;
const GATE_RUN_UP = 60;
const GATE_RUN_UP_SPEED = 40;
const GATE_RUN_UP_THROTTLE = 0.1;
/** Propeller rad/s at idle and full throttle, plus a boost kick; the spin eases so it spools up and winds down. */
const PROPELLER = { idle: 14, full: 46, boost: 16, k60: 0.06 } as const;
/** The chase camera's field of view widens by up to this many degrees as the plane speeds past cruise. */
const FOV_KICK = 9;
const FOV_K60 = 0.05;
/** The chase camera rolls this fraction of the plane's own roll, so turns feel banked without the horizon spinning. */
const CHASE_ROLL = 0.22;
/** After landing the plane drops onto its pad from this high and settles on a bouncy spring. */
const SETTLE = { drop: 2.4, omega: 9, zeta: 0.42, maxSink: 0.4 } as const;
const DEBOUNCE_MS = { bump: 1000, tooFast: 1000 } as const;
const PLANE_BANK_SCALE = 0.6;
const GATES: readonly Gate[] = [LANTERNFALL_GATE, HOME_GATE];
const ZERO_OFFSET: Readonly<Vec3> = { x: 0, y: 0, z: 0 };

// --- anchors ----------------------------------------------------------------------------------------------------

/** Start on a real pavement with a short clear walk ahead, rather than in a leftover radial plaza/back garden. */
export function chooseIslandSpawn(layout: CityLayout, world: WalkWorld): { x: number; z: number; heading: number } {
  const plan = layout.plan;
  if (!plan) return { ...polarToXZ(SPAWN_BEARING, SPAWN_RADIUS), heading: SPAWN_HEADING };
  // The walk opens mid-block on Kew Road's long straight stretch: a narrow street closed in by terraces on both
  // sides, looking down it, as the reference's walk opens in a narrow lane. Longest straight stretches first, either
  // way along them, on the left-hand pavement first, so the over-the-shoulder camera (which sits to the courier's
  // right) looks across the street rather than into the house fronts.
  const streets = plan.streets.slice().sort((a, b) => {
    const priority = (id: string) => id === "kew-road" ? 0 : id === "long-acre" ? 1 : id === "fleet-street" ? 2 : 3;
    return priority(a.id) - priority(b.id);
  });
  for (const street of streets) {
    const segments = street.points.slice(1).map((_, i) => i + 1);
    const span = (i: number) => Math.hypot(street.points[i]!.x - street.points[i - 1]!.x, street.points[i]!.z - street.points[i - 1]!.z);
    segments.sort((i, j) => span(j) - span(i));
    for (const i of segments) {
      const a = street.points[i - 1]!; const b = street.points[i]!;
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const tx = (b.x - a.x) / length; const tz = (b.z - a.z) / length;
      for (const side of [-1, 1]) for (const [t, way] of [[0.25, 1], [0.75, -1], [0.4, 1], [0.6, -1], [0.65, 1], [0.35, -1]] as const) {
        // Travelling `way` along the segment; `side` −1 is the left-hand pavement.
        const ux = tx * way, uz = tz * way;
        const offset = side * (street.width / 2 + street.pavement / 2);
        const x = a.x + (b.x - a.x) * t - uz * offset;
        const z = a.z + (b.z - a.z) * t + ux * offset;
        let clear = true;
        for (let d = -2; d <= 7; d += 0.5) {
          const px = x + ux * d; const pz = z + uz * d;
          if (!world.surfaceAt(px, pz).walkable || world.blocked(px, pz, WALK.radius)) { clear = false; break; }
        }
        if (clear) return { x, z, heading: Math.atan2(ux, -uz) };
      }
    }
  }
  throw new Error("The London island has no clear pavement spawn");
}

/**
 * The anchors the round uses, in world coordinates. The optional arguments let callers reuse an existing layout and
 * walk world (the controller does); each home anchor's height comes from the walk surface.
 */
export function createAnchors(layout: CityLayout = createHillTownLayout(), walk: WalkWorld = createHillTownWalkWorld(layout)): Record<AnchorId, Anchor> {
  const grounded = (x: number, z: number): Vec3 => ({ x, y: walk.surfaceAt(x, z).height, z });
  /** A landmark's local frame has +Z outward and +X along the street. */
  const inLandmark = (district: number, lx: number, lz: number): Vec3 => {
    const landmark = layout.landmarks[district];
    if (!landmark) throw new RangeError(`createAnchors: no landmark for district ${district} (${DISTRICTS.length} districts)`);
    const rotation = landmark.rotation ?? Math.PI - landmark.bearing;
    const sin = Math.sin(rotation);
    const cos = Math.cos(rotation);
    return grounded(landmark.x + lx * cos + lz * sin, landmark.z - lx * sin + lz * cos);
  };
  return {
    "market-parcel": { island: "home", position: inLandmark(6, 0, 0), radius: 16 },
    "observatory-door": { island: "home", position: inLandmark(1, 0, 19), radius: 8 },
    escapement: { island: "home", position: inLandmark(4, 0, 9), radius: 14 },
    "port-letter": { island: "home", position: inLandmark(2, 0, 0), radius: 12 },
    "home-launcher": { island: "home", position: grounded(HOME_PAD.position.x, HOME_PAD.position.z), radius: 10 },
    "lanternfall-gate": { island: "lanternfall", position: { ...LANTERNFALL_GATE.center }, radius: 24 },
    "keeper-door": { island: "lanternfall", position: { ...KEEPER_DOOR }, radius: 6 },
  };
}

// --- keyboard ---------------------------------------------------------------------------------------------------

const FORWARD_KEYS = ["KeyW", "ArrowUp"];
const BACK_KEYS = ["KeyS", "ArrowDown"];
const RIGHT_KEYS = ["KeyD", "ArrowRight"];
const LEFT_KEYS = ["KeyA", "ArrowLeft"];
const RUN_KEYS = ["ShiftLeft", "ShiftRight"];
const ARROW_KEYS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
const HELD_KEYS = new Set([...FORWARD_KEYS, ...BACK_KEYS, ...RIGHT_KEYS, ...LEFT_KEYS, ...RUN_KEYS]);

/** Elements that keep their own keyboard behaviour: form fields, buttons, links, anything with a role, editable text. */
function isIgnoredTarget(target: EventTarget | null): boolean {
  const element = target as { tagName?: unknown; isContentEditable?: unknown; hasAttribute?: (name: string) => boolean } | null;
  if (!element) return false;
  if (element.isContentEditable === true) return true;
  if (typeof element.hasAttribute === "function" && element.hasAttribute("role")) return true;
  return typeof element.tagName === "string" && IGNORED_TAGS.includes(element.tagName.toUpperCase());
}

const IGNORED_TAGS = ["INPUT", "SELECT", "TEXTAREA", "BUTTON", "A"];

/** Reads W/A/S/D, the arrows, Shift, Space and E from the window. Only attached while the controller is started ("playing"). */
class DomWalkKeys implements WalkKeys {
  private readonly down = new Set<string>();
  private interact: number | null = null;
  private jump = false;
  private suspended = false;

  constructor(private readonly now: () => number) {}

  attach(): void {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.release);
  }

  detach(): void {
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.release);
    this.release();
  }

  /** While suspended (e.g. a dialog is open) keys are ignored, held keys clear and queued E presses are dropped. */
  setSuspended(suspended: boolean): void {
    this.suspended = suspended;
    if (suspended) this.release();
  }

  /** Forget held keys and any queued E press (used when the mode changes). */
  clear(): void { this.release(); }

  get forward(): number { return this.axis(FORWARD_KEYS) - this.axis(BACK_KEYS); }
  get strafe(): number { return this.axis(RIGHT_KEYS) - this.axis(LEFT_KEYS); }
  get run(): boolean { return this.axis(RUN_KEYS) > 0; }

  takeInteract(): number | null {
    const value = this.interact;
    this.interact = null;
    return value;
  }

  takeJump(): boolean {
    const value = this.jump;
    this.jump = false;
    return value;
  }

  // A plain loop: this is read every fixed step (and by the debug probe every frame), so it makes no closure.
  private axis(codes: readonly string[]): number {
    for (let i = 0; i < codes.length; i += 1) if (this.down.has(codes[i]!)) return 1;
    return 0;
  }

  private release = (): void => {
    this.down.clear();
    this.interact = null;
    this.jump = false;
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    if (this.suspended || event.defaultPrevented || event.isComposing) return;
    if (event.ctrlKey || event.metaKey || event.altKey || isIgnoredTarget(event.target)) return;
    const { code } = event;
    if (code === "KeyE") {
      if (!event.repeat && this.interact === null) this.interact = this.now();
    } else if (code === "Space") {
      // Space would scroll the page too.
      event.preventDefault();
      if (!event.repeat) this.jump = true;
    } else if (HELD_KEYS.has(code)) {
      // Arrows would scroll the page; stop that only when the key is actually consumed.
      if (ARROW_KEYS.includes(code)) event.preventDefault();
      this.down.add(code);
    }
  };

  // Releases are never filtered, so a key can't stick if focus or a modifier changed while it was down.
  private onKeyUp = (event: KeyboardEvent): void => {
    this.down.delete(event.code);
  };
}

// --- feedback ---------------------------------------------------------------------------------------------------

type Candidate = { rank: number; feedback: Feedback };

const STEP_TEXT: Readonly<Record<StepKind, string | null>> = {
  pickup: "Picked up", deliver: "Delivered", tick: "Escapement oiled", launch: null, land: null,
};

/**
 * What an event says to the player. When one press produces several events the highest rank wins, so finishing a
 * task reads "<title> complete" rather than the step text. Launch and land steps say nothing themselves; the "landed" event does.
 */
function describeEvent(event: TaskEvent): Candidate | null {
  switch (event.type) {
    case "round-done":
      return { rank: 5, feedback: { text: "Round complete", tone: "good" } };
    case "task-done": {
      const title = TASKS.find((task) => task.id === event.taskId)?.title ?? "Task";
      return { rank: 4, feedback: { text: `${title} complete`, tone: "good" } };
    }
    case "step-done": {
      const kind = TASKS.find((task) => task.id === event.taskId)?.steps[event.stepIndex]?.kind;
      const text = kind ? STEP_TEXT[kind] : null;
      return text ? { rank: 3, feedback: { text, tone: "good" } } : null;
    }
    case "tick-miss":
      return { rank: 2, feedback: { text: "Watch the wheel", tone: "warn" } };
    case "too-fast":
      return { rank: 2, feedback: { text: "Ease the throttle (S) to land", tone: "warn" } };
    case "tick-hit":
      return { rank: 1, feedback: { text: `On the tick (${event.hits}/3)`, tone: "info" } };
    case "landed":
      return { rank: 3, feedback: { text: "Landed", tone: "good" } };
    case "launch":
      return null;
    default: {
      const unhandled: never = event;
      return unhandled;
    }
  }
}

// --- controller -------------------------------------------------------------------------------------------------

type Pose = { x: number; y: number; z: number; yaw: number; pitch: number; bank: number };
/**
 * `before` is `elapsed` as it was before the latest fixed step (the drawn frame lies between the two). `takeoff` is a
 * story's own take-off; null is the spring launch.
 */
type LaunchArc = { pad: Pad; release: Readonly<Vec3>; elapsed: number; before: number; duration: number; takeoff: CourierTakeoff | null };

/**
 * Where a story's take-off hands over to free flight: `run` ahead of the pad along its yaw and `rise` above where the
 * plane rides at its mooring.
 */
function takeoffRelease(pad: Pad, takeoff: CourierTakeoff): Vec3 {
  return {
    x: pad.position.x + Math.sin(pad.yaw) * takeoff.run,
    y: pad.position.y + PLANE_PAD_LIFT + takeoff.rise,
    z: pad.position.z - Math.cos(pad.yaw) * takeoff.run,
  };
}

function copyPose(target: Pose, source: Readonly<Pose>): void {
  target.x = source.x;
  target.y = source.y;
  target.z = source.z;
  target.yaw = source.yaw;
  target.pitch = source.pitch;
  target.bank = source.bank;
}

/** A frame time long enough that every eased value reaches its target: used to snap a camera into place. */
const SNAP_DT = 1e3;

/**
 * The courier dissolves once the camera is closer than `from` to its head, completely by `full` (`most` 1 leaves no
 * fragments: every cell of the dissolve lattice is gone).
 */
const PINNED_FADE = { from: 2.6, full: 1.5, most: 1 } as const;

export class CourierController {
  private currentMode: CourierMode = "walk";
  private currentIsland: IslandId = "home";
  private started = false;
  private disposed = false;
  private suspended = false;

  private readonly now: () => number;
  private readonly reducedMotion: () => boolean;
  private readonly homeWorld: WalkWorld;
  private lanternfallWorld: WalkWorld | null = null;
  /** The walk world of the current island, in that island's local coordinates. */
  private walkWorld: WalkWorld;
  private readonly anchors: Record<AnchorId, Anchor>;
  private readonly runner: TaskRunner;
  private readonly clock: FixedClock;
  private readonly walker: Walker;
  private readonly spawnPose: { x: number; z: number; heading: number };
  private readonly courier: CourierModel;
  private readonly beacon: THREE.Group;
  private readonly plane: { group: THREE.Group; propeller: THREE.Group };
  /** False when the flight supplied the plane: its maker names it, sets its shadows and disposes it. */
  private readonly ownPlane: boolean;
  private readonly latch: FlightInputLike;
  private readonly sky: SkyWorld;
  /** The story being told and its flight (story.ts); null without one, and then nothing below differs from before. */
  private readonly story: CourierStory | null;
  private readonly flight: CourierFlight | null;
  /** An E press and a jump asked for by interact() and jump() (an on-screen button, a tap): read once by the next walking step, as the keys are. */
  private queuedInteract: number | null = null;
  private queuedJump = false;
  /** The spot (island-local) of something of the story's that a click is walking her to: E is pressed for her on arriving. */
  private arriving: Point | null = null;
  /** The flight controls as the story's `steer` last bent them; null when nothing bends them. */
  private steered: Readonly<FlightInput> | null = null;
  private ownKeys: DomWalkKeys | null = null;
  private feedback: Feedback | null = null;
  private feedbackUntil = 0;
  private cameraYaw = 0;

  private skyPlane: SkyPlane | null = null;
  private arc: LaunchArc | null = null;
  private turningBack = false;
  private readonly pose: Pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, bank: 0 };
  private readonly previous: Vec3 = { x: 0, y: 0, z: 0 };
  /** How far (0..1) the frame is between the last two fixed steps; drawn states blend previous to current by it. */
  private alpha = 0;
  /** Fixed steps the last update ran (for the debug motion probe). */
  private stepsRun = 0;
  /** The fixed clock's tick, made once rather than as a new closure every frame, counting the steps it runs. */
  private readonly tick = (dt: number): void => { this.stepsRun += 1; this.fixedStep(dt); };
  private readonly followProbe: FollowProbe = { yaw: 0, pitch: 0, distance: 0 };
  /** The walker (island-local) and flight pose as they were before the latest fixed step. */
  private readonly prevWalk = { x: 0, y: 0, z: 0, heading: 0 };
  private readonly prevFlight: Pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, bank: 0 };
  /** What is drawn this frame: the courier in world coordinates (y eased by a spring so steps glide), and the plane. */
  private readonly shown = { x: 0, y: 0, z: 0, heading: 0 };
  /** How far the drawn height still trails a recent step (eased to 0); slopes are followed exactly. */
  private readonly stepOffset: Spring = { value: 0, velocity: 0 };
  private lastTargetY = 0;
  private readonly drawnFlight: Pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, bank: 0 };
  /** The courier's procedural gait, fed from the drawn courier each frame, and the pose it produces. */
  private readonly gait = createGait();
  private readonly courierPose = createPose();
  /** The London courier walks with the human gait (humanGait.ts) and this pose; the wind-up courier keeps its own. */
  private readonly humanGait = createHumanGait();
  private readonly figurePose = createFigurePose();
  private readonly lastShown = { x: 0, z: 0 };
  private readonly gaitInput = { dt: 0, distance: 0, speed: 0, heading: 0, y: 0, reduced: false, airborne: false, compact: false };
  /** Seconds a Space press stays queued, so a press just before landing still jumps. */
  private jumpBuffer = 0;
  /** Click a spot (walkTo.ts): the route she follows, where it ends, re-plans so far, and her progress check. */
  private route: RouteFollower | null = null;
  private routeGoal: Point | null = null;
  private routeReplans = 0;
  private readonly routeCheck = { x: 0, z: 0, seconds: 0 };
  /** A short right click jumps, as Space does; read once by the next fixed step. */
  private pointerJump = false;
  /** The destination ring, how far it is shown (0..1), and where (island-local). */
  private readonly mark: THREE.InstancedMesh;
  private markShow = 0;
  private readonly markAt = { x: 0, y: 0, z: 0 };
  private readonly markMatrix = new THREE.Matrix4();
  /** The × for a refused click, where it is (island-local) and the seconds it has left. */
  private readonly refused: THREE.InstancedMesh;
  private readonly refusedAt = { x: 0, y: 0, z: 0, left: 0 };
  private readonly refusedTurn = new THREE.Quaternion();
  private readonly raycaster = new THREE.Raycaster();
  /** Puffs kicked up by landings and brisk steps (world coordinates). */
  private readonly dust: Dust;
  /** The dust, the ring and the × are only drawn while they have something to show (see DrawnWhenShowing). */
  private readonly dustDrawn: DrawnWhenShowing;
  private readonly markDrawn: DrawnWhenShowing;
  private readonly refusedDrawn: DrawnWhenShowing;
  /** Time towards the next step puff, the tries so far (every other one puffs) and the foot of the last one (±1). */
  private dustClock = 0;
  private dustTries = 0;
  private dustSide = 1;
  /** The camera's field of view when the controller was made; flight widens it, walking eases it back. */
  private readonly baseFov: number;
  private propellerSpin = 0;
  private readonly planeSettle: Spring = { value: 0, velocity: 0 };
  private parkedPad: Pad | null = null;
  private readonly debounced = new Map<string, number>();

  /** Where the courier was when the camera last followed it (world coordinates). */
  /** The walking camera, its occluders per island, and its canvas input (drag to orbit, wheel to zoom). */
  private readonly follow: FollowCamera;
  private readonly homeCameraWorld: CameraWorld;
  private lanternfallCameraWorld: CameraWorld | null = null;
  private detachFollowInput: (() => void) | null = null;
  private readonly subject: FollowSubject = { x: 0, y: 0, z: 0, heading: 0, vx: 0, vz: 0 };
  /** The scene camera's own near plane, put back when play stops. */
  private readonly baseNear: number;
  private readonly scratch = new THREE.Vector3();
  private readonly chaseTarget = new THREE.Vector3();
  private readonly chaseLook = new THREE.Vector3();
  private readonly chaseLookShown = new THREE.Vector3();
  /** Where the chase camera would be while a take-off is watched from the bank instead (see chaseCamera). */
  private readonly chaseEye = new THREE.Vector3();
  private chaseYaw = 0;
  private chaseTurn = 0;
  /** The roll the chase camera last took from the plane's bank (it eases out while a story holds the camera). */
  private chaseRoll = 0;
  /** Set when the chase camera takes over (launch, gate teleport): its smoothing starts from the current pose. */
  private chaseFresh = true;
  /** A story held the camera on the last flying frame (its `cameraHold`); when it lets go the view cuts back behind the plane. */
  private chaseHeld = false;
  /** The last flying frame was a take-off watched from the bank (its `shot`), with the chase camera flown unseen as `chaseEye`. */
  private chaseWatched = false;

  constructor(private readonly options: CourierControllerOptions) {
    // Free walking can safely catch up a 200 ms frame through fixed collision steps; ordinary hitches must not
    // slow the character to half speed. The retired flight mode retains its existing simulation work budget.
    this.clock = new FixedClock(options.freeRoam ? 12 : undefined);
    this.now = options.now ?? Date.now;
    this.reducedMotion = options.reducedMotion ?? (() => false);
    this.story = options.story ?? null;
    this.flight = options.flight ?? null;
    this.sky = this.flight ? this.flight.sky : skyWorld();
    const layout = options.layout ?? (options.freeRoam ? createCityLayout() : createHillTownLayout());
    this.homeWorld = options.walkWorld ?? (options.freeRoam ? createHillTownWalkWorld(layout) : createHomeWalkWorld());
    this.walkWorld = this.homeWorld;
    this.anchors = createAnchors(layout, this.homeWorld);
    this.homeCameraWorld = createHomeCameraWorld(this.homeWorld, layout, [launcherBox(HOME_PAD, ZERO_OFFSET)]);
    this.follow = new FollowCamera(options.camera);
    this.runner = new TaskRunner(this.anchors, this.now());
    this.spawnPose = options.freeRoam ? chooseIslandSpawn(layout, this.homeWorld) : { ...polarToXZ(SPAWN_BEARING, SPAWN_RADIUS), heading: SPAWN_HEADING };
    this.walker = createWalker(this.spawnPose.x, this.spawnPose.z, this.homeWorld, this.spawnPose.heading);
    this.courier = createCourierModel(options.palette, options.freeRoam);
    if (options.freeRoam) this.courier.rig.key.visible = false;
    this.beacon = createBeacon(options.palette);
    this.dust = createDust(options.palette);
    this.mark = createRouteMark(options.palette);
    this.refused = createRefusedMark(options.palette);
    this.dustDrawn = new DrawnWhenShowing(this.dust.mesh);
    this.markDrawn = new DrawnWhenShowing(this.mark);
    this.refusedDrawn = new DrawnWhenShowing(this.refused);
    // A plane the flight supplies is flown as it comes: its name, its shadow flags and its disposal are its maker's.
    const supplied = this.flight?.plane;
    this.ownPlane = !supplied;
    this.plane = supplied ?? createPlaneModel("cream-copper", "world");
    if (this.ownPlane) {
      this.plane.group.name = "courierPlane";
      this.plane.group.rotation.order = "YXZ";
    }
    this.baseFov = options.camera.fov;
    this.baseNear = options.camera.near;
    this.latch = options.flightInput ?? (options.canvas ? new FlightInputLatch(options.canvas) : NO_FLIGHT_INPUT);
    this.courier.group.visible = false;
    this.beacon.visible = false;
    for (const root of this.ownPlane ? [this.courier.group, this.beacon, this.plane.group] : [this.courier.group, this.beacon]) enableShadows(root);
  }

  get mode(): CourierMode { return this.currentMode; }

  /** Ready the home island's route search a slice at a time (at most `budgetMs`); true once it is all ready. */
  warmRoutes(budgetMs: number): boolean {
    return warmRouteGrid(this.homeWorld, budgetMs);
  }

  /**
   * What start() adds to the world on foot: her figure and her dust, and a flight's moored plane. Their shaders can be
   * compiled before she is first drawn.
   */
  walkObjects(): THREE.Object3D[] {
    const objects: THREE.Object3D[] = [this.courier.group, this.dust.mesh, this.mark, this.refused];
    if (this.flight) objects.push(this.plane.group);
    return objects;
  }

  /** Whether she is on foot and off the ground (mid-jump). */
  get airborne(): boolean { return this.currentMode === "walk" && !this.walker.grounded; }

  /** The island the courier is on (while flying: the island it took off from). */
  get island(): IslandId { return this.currentIsland; }

  /** Spawn the courier, reset the round, configure the follow camera, show the beacon. */
  start(): void {
    if (this.disposed) throw new Error("CourierController: start() after dispose()");
    this.started = true;
    this.feedback = null;
    this.clock.reset();
    this.runner.reset(this.now());
    this.options.world.add(this.courier.group, this.dust.mesh, this.mark, this.refused);
    if (!this.options.freeRoam) this.options.world.add(this.beacon, this.plane.group);
    // Free roam has no plane of its own; a flight's is moored in the world while she walks.
    else if (this.flight) this.options.world.add(this.plane.group);

    if (!this.options.keys && !this.ownKeys && typeof window !== "undefined") {
      this.ownKeys = new DomWalkKeys(this.now);
      this.ownKeys.setSuspended(this.suspended);
      this.ownKeys.attach();
    }

    this.skyPlane = null;
    this.arc = null;
    this.turningBack = false;
    this.steered = null;
    this.chaseHeld = false;
    this.debounced.clear();
    this.latch.disable();
    this.setIsland("home");
    this.parkPlane(this.flight ? this.flight.pad : HOME_PAD);
    const camera = this.options.camera;
    if (camera.near !== FOLLOW.near) {
      camera.near = FOLLOW.near;
      camera.updateProjectionMatrix();
    }
    const canvas = this.options.canvas;
    if (canvas && !this.detachFollowInput) {
      this.detachFollowInput = attachFollowInput(canvas, this.follow, () => this.started && this.currentMode === "walk" && !this.suspended,
        POINTER_WALK ? this.onPointerClick : undefined);
    }
    this.enterWalk(this.spawnPose, this.spawnPose.heading, FOLLOW.swoopSeconds);
    this.updateBeacon(this.runner.snapshot(this.now()));
  }

  /** Remove the courier, plane and beacon from the world, drop keyboard and flight input, release anything held. Safe to call twice. */
  stop(): void {
    this.started = false;
    // Flight widens the view; the title and explore cameras must get the scene's own field of view back.
    const camera = this.options.camera;
    if (camera.fov !== this.baseFov || camera.near !== this.baseNear) {
      camera.fov = this.baseFov;
      camera.near = this.baseNear;
      camera.updateProjectionMatrix();
    }
    this.detachFollowInput?.();
    this.detachFollowInput = null;
    this.cancelRoute(true);
    this.options.world.remove(this.courier.group, this.beacon, this.plane.group, this.dust.mesh, this.mark, this.refused);
    this.dust.clear();
    this.latch.disable();
    // While playing the orbit controls are off; leave them usable (CityScene restores its own settings anyway).
    this.options.controls.enabled = true;
    this.ownKeys?.detach();
    this.ownKeys = null;
    this.drainInteract();
  }

  /**
   * While suspended (a dialog is open, say) key input is ignored: held keys clear and queued E presses are dropped.
   * The courier stands still, a flight (and any launch arc) is frozen where it is, and the world keeps animating.
   */
  setSuspended(suspended: boolean): void {
    this.suspended = suspended;
    this.ownKeys?.setSuspended(suspended);
    if (suspended) { this.drainInteract(); this.cancelRoute(); this.pointerJump = false; }
    // A frozen flight is drawn exactly where it stopped, from this frame on.
    if (suspended && this.currentMode === "fly") this.freezeFlight();
  }

  /** Nothing is moving (the flight is suspended): the plane, and the view of any take-off, are drawn as of the last step. */
  private freezeFlight(): void {
    copyPose(this.prevFlight, this.flightPose());
    if (this.arc) this.arc.before = this.arc.elapsed;
  }

  /**
   * Per rendered frame: advance a 60 Hz fixed clock over `frameDt` (seconds), step the walker or plane and the task
   * runner each fixed step, then animate and update the camera once.
   */
  update(frameDt: number): void {
    if (!this.started) return;
    if (this.options.freeRoam && this.currentMode === "walk") this.cameraYaw = this.follow.yaw;
    else {
      this.options.camera.getWorldDirection(this.scratch);
      this.cameraYaw = Math.atan2(this.scratch.x, -this.scratch.z);
    }

    this.stepsRun = 0;
    this.alpha = this.clock.step(frameDt, this.tick);

    const animationDt = Number.isFinite(frameDt) ? Math.min(Math.max(frameDt, 0), this.options.freeRoam ? 0.2 : MAX_ANIMATION_DT) : 0;
    const nowMs = this.now();
    this.updateBeacon(this.runner.snapshot(nowMs));

    if (this.currentMode === "walk") {
      this.poseCourier(animationDt);
      this.animateGait(animationDt, nowMs);
      this.showMark(animationDt);
      this.showRefused(animationDt);
      this.followWalkCamera(animationDt);
      this.settlePlane(animationDt);
      this.easeFov(FOLLOW.fov, animationDt);
    } else {
      this.poseFlight();
      // A × she left on the quay fades as it would have, rather than standing there for the whole of a story's flight.
      if (this.flight) this.showRefused(animationDt);
      this.chaseCamera(animationDt);
    }
    this.spinPropeller(animationDt);
    // Reduced motion: no puffs at all (any still drifting from before the switch go at once).
    if (this.reducedMotion()) {
      if (this.dust.alive > 0) this.dust.clear();
    } else {
      this.dust.update(animationDt);
    }
    this.dustDrawn.set(this.dust.alive > 0);
    this.markDrawn.set(this.markShow > 0);
    this.refusedDrawn.set(this.refusedAt.left > 0);
  }

  /**
   * E, from somewhere other than the keyboard (an on-screen button, a tap on a conversation): the next walking step
   * reads it exactly as it reads the key, with `atMs` (on the controller's clock) as the time of the press. Like the
   * key, it is ignored while suspended or flying, and only the oldest unread press is kept.
   */
  interact(atMs: number = this.now()): void {
    if (!this.started || this.suspended || this.currentMode !== "walk") return;
    if (this.queuedInteract === null) this.queuedInteract = Number.isFinite(atMs) ? atMs : this.now();
  }

  /** Space, from somewhere other than the keyboard (an on-screen button): the next walking step reads it exactly as the key. */
  jump(): void {
    if (!this.started || this.suspended || this.currentMode !== "walk") return;
    this.queuedJump = true;
  }

  /**
   * Bring a story's flight home: the plane is put back at its mooring (the flight's pad) and she stands on the quay
   * (the flight's `ashore` spot) on foot, the follow camera flown in behind her (cut straight there under reduced
   * motion). Does nothing without a flight, or when she is already walking.
   */
  moor(): void {
    const flight = this.flight;
    if (!flight || !this.started || this.currentMode !== "fly") return;
    this.skyPlane = null;
    this.arc = null;
    this.turningBack = false;
    this.steered = null;
    this.chaseHeld = false;
    this.latch.disable();
    this.setIsland(flight.pad.island);
    this.parkPlane(flight.pad);
    this.enterWalk(flight.ashore, flight.ashore.heading, FOLLOW.landingSwoopSeconds);
  }

  /** Her frame as drawn, for the debug motion probe (see CourierProbe). Allocates nothing. */
  probeInto(out: CourierProbe): CourierProbe {
    const { shown, walker } = this;
    out.x = shown.x;
    out.y = shown.y;
    out.z = shown.z;
    out.heading = shown.heading;
    out.speed = walker.speed;
    out.grounded = walker.grounded ? 1 : 0;
    out.steps = this.stepsRun;
    out.alpha = this.alpha;
    // The keys as the fixed step reads them: while suspended they count for nothing.
    const keys = this.suspended ? null : this.options.keys ?? this.ownKeys;
    out.intent = keys && (keys.forward !== 0 || keys.strafe !== 0) ? 1 : 0;
    const view = this.currentMode === "walk" ? this.follow.probeInto(this.followProbe) : null;
    out.camYaw = view ? view.yaw : NaN;
    out.camPitch = view ? view.pitch : NaN;
    out.camDist = view ? view.distance : NaN;
    return out;
  }

  /** Where the action is, for the sun's shadow fit: the drawn courier, or the drawn plane while flying. */
  focusPoint(out: THREE.Vector3): THREE.Vector3 {
    if (this.currentMode === "fly") return out.copy(this.plane.group.position);
    return out.set(this.shown.x, this.shown.y, this.shown.z);
  }

  /** Point the walking view along `yaw` at once (heading convention). Debug and tests. */
  setCameraYaw(yaw: number): void {
    if (this.currentMode === "walk") this.follow.lookAlong(yaw);
  }

  /** What the HUD shows now. Cheap enough to call 10 times a second. */
  hud(): CourierHud {
    const nowMs = this.now();
    const task = this.runner.snapshot(nowMs);
    if (this.feedback && nowMs >= this.feedbackUntil) this.feedback = null;
    const prompt = this.promptFor(task);
    return {
      mode: this.currentMode, task, marker: this.markerFor(task), feedback: this.feedback, prompt,
      flight: this.currentMode === "fly" ? this.flightHud(task) : null,
    };
  }

  /** A read-only look for diagnostics: no feedback expiry, no marker projection. */
  snapshot(): { mode: CourierMode; position: { x: number; y: number; z: number }; task: TaskSnapshot; prompt: string | null } {
    const task = this.runner.snapshot(this.now());
    return { mode: this.currentMode, position: this.position(), task, prompt: this.promptFor(task) };
  }

  private promptFor(task: TaskSnapshot): string | null {
    // A story shows its own prompts: the old round's and the pad's are never offered.
    if (this.story) return null;
    if (task.prompt === null && this.currentMode === "walk" && this.nearPad()) {
      return this.currentIsland === "home" ? "E · Fly to Lanternfall" : "E · Fly home";
    }
    return task.prompt;
  }

  /**
   * Debug and tests. Walking: put the courier next to the current task target (a walkable, unblocked spot within the
   * anchor radius) when the target is on this island. Flying (finishing any launch arc first): see teleportToGate.
   */
  teleportToObjective(): void {
    // The old round is not run under a story, and a flight has no landing gates: there is no objective of theirs to go to.
    if (this.story || (this.flight && this.currentMode === "fly")) return;
    if (this.currentMode === "fly") {
      this.teleportToGate(this.targetGate().island);
      return;
    }
    const target = this.runner.snapshot(this.now()).target;
    const anchor = target ? this.anchors[target] : undefined;
    if (!anchor || anchor.island !== this.currentIsland) return;
    const offset = this.offset();
    this.placeCourierNear({ x: anchor.position.x - offset.x, y: anchor.position.y - offset.y, z: anchor.position.z - offset.z },
      anchor.radius, anchor.maxDy ?? 6);
  }

  /** Debug and tests (walk mode): put the courier at the clear spot nearest (x, z) on the current island (island-local). */
  teleportTo(x: number, z: number): void {
    if (this.currentMode !== "walk" || !Number.isFinite(x) || !Number.isFinite(z)) return;
    this.placeCourierNear({ x, y: this.walkWorld.surfaceAt(x, z).height, z }, 6, 6);
  }

  /** Debug and tests (walk mode): put the courier within the free-flight prompt range of the current island's pad. */
  teleportToPad(): void {
    if (this.currentMode !== "walk") return;
    const pad = this.padOf();
    const offset = this.offset();
    this.placeCourierNear({ x: pad.position.x - offset.x, y: pad.position.y - offset.y, z: pad.position.z - offset.z }, NEAR_PAD - 1, 6);
  }

  /**
   * Debug and tests (fly mode): put the plane 60 units before `island`'s gate, aimed through its centre at speed 40
   * with a low throttle, so the next fixed steps cross the gate. Finishes any launch arc first.
   */
  teleportToGate(island: IslandId): void {
    // (A story's flight has no gates.)
    if (this.currentMode !== "fly" || this.flight) return;
    this.finishArc();
    const plane = this.skyPlane;
    if (!plane) return;
    const gate = island === "lanternfall" ? LANTERNFALL_GATE : HOME_GATE;
    plane.position.x = gate.center.x - gate.direction.x * GATE_RUN_UP;
    plane.position.y = gate.center.y;
    plane.position.z = gate.center.z - gate.direction.z * GATE_RUN_UP;
    plane.yaw = Math.atan2(gate.direction.x, -gate.direction.z);
    plane.pitch = 0;
    plane.bank = 0;
    plane.speed = GATE_RUN_UP_SPEED;
    plane.throttle = GATE_RUN_UP_THROTTLE;
    plane.bumpCooldown = 0;
    // A jump, not a flight: draw it (and put the chase camera behind it) at once rather than sweeping across the gap.
    copyPose(this.prevFlight, this.flightPose());
    this.feedRunner("fly", plane.position);
    this.chaseFresh = true;
    if (this.started) this.chaseCamera(SNAP_DT);
  }

  /**
   * Diagnostics: the walker's simulated horizontal speed (units per second) and the drawn gait (the left leg's cycle
   * phase in [0, 1), how far into moving, and the walk/jog/run mix), so movement can be measured in the running game.
   */
  motion(): CourierMotion {
    const gait = this.humanGait;
    return { speed: Math.hypot(this.walker.vx, this.walker.vz), phase: gait.phase, move: gait.move, walk: gait.walk, jog: gait.jog, run: gait.run };
  }

  /** Position (copy) for diagnostics, in world coordinates: the courier, or the plane while flying. */
  position(): { x: number; y: number; z: number } {
    if (this.currentMode === "fly") {
      const pose = this.flightPose();
      return { x: pose.x, y: pose.y, z: pose.z };
    }
    const offset = this.offset();
    return { x: this.walker.x + offset.x, y: this.walker.y + offset.y, z: this.walker.z + offset.z };
  }

  dispose(): void {
    this.stop();
    if (this.disposed) return;
    this.disposed = true;
    disposeModel(this.courier.group);
    disposeModel(this.beacon);
    this.dust.dispose();
    // The ring's geometry is its own; its material is the palette's dust and is not.
    this.mark.geometry.dispose();
    this.mark.dispose();
    this.refused.geometry.dispose();
    this.refused.dispose();
    // A plane the flight supplied is its maker's to dispose (stop() above has taken it out of the world).
    if (!this.ownPlane) return;
    // The plane's two materials are its own (the town palette's are shared and must never be disposed here).
    const materials = new Set<THREE.Material>();
    this.plane.group.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.geometry.dispose();
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
    });
    for (const material of materials) material.dispose();
  }

  // --- mode changes (the only places `currentMode` is written) -----------------------------------------------------

  /** Take off from the current island's pad: hide the courier, take the flight controls, and start the scripted launch arc. */
  private enterFly(): void {
    if (this.currentMode === "fly") return;
    const pad = this.padOf();
    this.cancelRoute(true);
    this.currentMode = "fly";
    this.drainInteract();
    this.courier.group.visible = false;
    this.skyPlane = null;
    this.turningBack = false;
    this.steered = null;
    // A story's take-off starts level and at rest on the water, and is as long as its maker says (it is the scene, so
    // reduced motion does not shorten it); the spring launch starts nose-up, as it always has.
    // (One whose numbers cannot be flown, a zero length or a NaN, is passed over for the spring launch.)
    const given = this.flight?.takeoff;
    const takeoff = given && given.seconds > 0 && Number.isFinite(given.seconds) && Number.isFinite(given.run) && Number.isFinite(given.rise) ? given : null;
    this.arc = takeoff
      ? { pad, release: takeoffRelease(pad, takeoff), elapsed: 0, before: 0, duration: takeoff.seconds, takeoff }
      : { pad, release: launchRelease(pad), elapsed: 0, before: 0, duration: this.reducedMotion() ? ARC_SECONDS_REDUCED : ARC_SECONDS, takeoff: null };
    Object.assign(this.pose, { x: pad.position.x, y: pad.position.y + PLANE_PAD_LIFT, z: pad.position.z, yaw: pad.yaw, pitch: takeoff ? 0 : ARC_PITCH, bank: 0 });
    copyPose(this.prevFlight, this.pose);
    this.chaseFresh = true;
    this.chaseHeld = false;
    this.chaseWatched = false;
    this.options.controls.enabled = false;
    this.latch.enable();
    this.feedRunner("fly", this.pose);
  }

  /** Stand the courier at island-local (x, z) facing `heading`, show it, and take the camera back (also used after landing). */
  private enterWalk(position: { x: number; z: number }, heading: number, swoopSeconds = 0): void {
    this.cancelRoute(true);
    this.currentMode = "walk";
    this.drainInteract();
    this.resetWalker(this.walker, position.x, position.z, heading);
    this.courier.group.visible = true;
    this.snapCourier();
    this.enterWalkCamera(swoopSeconds);
    this.feedRunner("walk", this.worldWalker());
  }

  /** Park the plane on the gate's pad, release the controls, and walk off beside it. */
  private land(gate: Gate): void {
    this.skyPlane = null;
    this.arc = null;
    this.turningBack = false;
    this.latch.disable();
    this.setIsland(gate.island);
    const pad = gate.parkAt;
    this.parkPlane(pad);
    if (!this.reducedMotion()) {
      this.planeSettle.value = SETTLE.drop;
      this.settlePlane(0);
    }
    const offset = this.offset();
    const localX = pad.position.x - offset.x;
    const localZ = pad.position.z - offset.z;
    const length = Math.hypot(localX, localZ);
    // Toward the island centre; facing the same way.
    const inwardX = length > 0 ? -localX / length : 0;
    const inwardZ = length > 0 ? -localZ / length : 1;
    const spot = this.clearSpotNear(localX + inwardX * LAND_OFFSET, localZ + inwardZ * LAND_OFFSET);
    this.enterWalk(spot, Math.atan2(inwardX, -inwardZ), FOLLOW.landingSwoopSeconds);
    // Landing at the wrong island leaves the round on its land step: bring the launch prompt back.
    if (this.currentStep()?.kind === "land") this.runner.retryLaunch();
  }

  // --- internals ------------------------------------------------------------------------------------------------

  private setIsland(island: IslandId): void {
    this.currentIsland = island;
    if (island === "home") {
      this.walkWorld = this.homeWorld;
      this.follow.setWorld(this.homeCameraWorld, ZERO_OFFSET);
    } else {
      this.walkWorld = this.lanternfallWorld ??= createLanternfallWalkWorld();
      this.lanternfallCameraWorld ??= createLanternfallCameraWorld(this.walkWorld);
      this.follow.setWorld(this.lanternfallCameraWorld, LANTERNFALL_CENTER);
    }
  }

  /** World position of the current island's local origin. */
  /**
   * The world her step is taken in: the walk world, with the town's people solid on the home island. Her collision
   * radius is sized for walls and keeps the camera clear of them; against people her own body counts, so she can pass
   * someone on a pavement.
   */
  private stepWorld(): WalkWorld {
    const people = this.options.people;
    if (!people || this.currentIsland !== "home") return this.walkWorld;
    const world = this.walkWorld;
    this.peopleWorld ??= {
      surfaceAt: (x, z) => world.surfaceAt(x, z),
      blocked: (x, z, radius) => world.blocked(x, z, radius) || people(x, z, radius * PERSON_BODY),
    };
    return this.peopleWorld;
  }
  private peopleWorld: WalkWorld | null = null;

  private offset(): Readonly<Vec3> {
    return this.currentIsland === "lanternfall" ? LANTERNFALL_CENTER : ZERO_OFFSET;
  }

  private padOf(): Pad {
    if (this.flight) return this.flight.pad;
    return this.currentIsland === "home" ? HOME_PAD : LANTERNFALL_PAD;
  }

  private worldWalker(): Vec3 {
    const offset = this.offset();
    return { x: this.walker.x + offset.x, y: this.walker.y + offset.y, z: this.walker.z + offset.z };
  }

  /** Tell the old round where she (or the plane) is. Under a story that round is not run, so it is told nothing. */
  private feedRunner(mode: CourierMode, position: Readonly<Vec3>): void {
    if (!this.story) this.runner.update(mode, position);
  }

  private currentStep(snapshot: TaskSnapshot = this.runner.snapshot(this.now())): TaskStep | undefined {
    const { taskIndex, stepIndex } = snapshot;
    const task: TaskDef | undefined = TASKS[taskIndex];
    return task?.steps[stepIndex];
  }

  /** The gate the plane is heading for: the task's land gate, else the other island's gate. */
  private targetGate(snapshot?: TaskSnapshot): Gate {
    const step = this.currentStep(snapshot);
    if (step?.kind === "land" && step.anchor === "lanternfall-gate") return LANTERNFALL_GATE;
    return this.currentIsland === "home" ? LANTERNFALL_GATE : HOME_GATE;
  }

  private nearPad(): boolean {
    const pad = this.padOf();
    const world = this.worldWalker();
    return Math.hypot(world.x - pad.position.x, world.z - pad.position.z) <= NEAR_PAD;
  }

  private parkPlane(pad: Pad): void {
    this.parkedPad = pad;
    this.planeSettle.value = 0;
    this.planeSettle.velocity = 0;
    this.plane.group.position.set(pad.position.x, pad.position.y + PLANE_PAD_LIFT, pad.position.z);
    this.plane.group.rotation.set(0, -pad.yaw, 0, "YXZ");
  }

  /** The parked plane's landing bounce: it drops onto the pad and rocks a little before it rests. */
  private settlePlane(dt: number): void {
    const settle = this.planeSettle;
    const pad = this.parkedPad;
    if (!pad || (settle.value === 0 && settle.velocity === 0)) return;
    if (this.reducedMotion()) {
      settle.value = 0;
      settle.velocity = 0;
    }
    stepSpring(settle, 0, SETTLE.omega, SETTLE.zeta, dt);
    if (Math.abs(settle.value) < 1e-3 && Math.abs(settle.velocity) < 1e-3) {
      settle.value = 0;
      settle.velocity = 0;
    }
    this.plane.group.position.y = pad.position.y + PLANE_PAD_LIFT + Math.max(-SETTLE.maxSink, settle.value);
    this.plane.group.rotation.x = Math.min(0.12, Math.max(-0.12, settle.velocity * 0.012));
  }

  /** Spool the propeller toward the throttle (and boost) while flying, and wind it down once parked. */
  private spinPropeller(dt: number): void {
    const plane = this.skyPlane;
    let target = 0;
    if (this.currentMode === "fly") {
      const throttle = plane ? plane.throttle : 1;
      // (The controls as flown: a story's autopilot may have bent them.)
      const boosting = plane !== null && (this.steered ?? this.latch.latest()).boost && !plane.boostLocked && plane.boost > 0;
      target = lerp(PROPELLER.idle, PROPELLER.full, throttle) + (boosting ? PROPELLER.boost : 0);
    }
    this.propellerSpin = lerpFPS(this.propellerSpin, target, PROPELLER.k60, dt);
    if (!this.reducedMotion()) this.plane.propeller.rotation.z += dt * this.propellerSpin;
  }

  /** Ease the camera's field of view toward `target` degrees. */
  private easeFov(target: number, dt: number): void {
    const camera = this.options.camera;
    if (camera.fov === target) return;
    const next = this.reducedMotion() ? target : lerpFPS(camera.fov, target, FOV_K60, dt);
    camera.fov = Math.abs(next - target) < 1e-3 ? target : next;
    camera.updateProjectionMatrix();
  }

  private resetWalker(walker: Walker, x: number, z: number, heading: number): void {
    walker.x = x;
    walker.y = this.walkWorld.surfaceAt(x, z).height;
    walker.z = z;
    walker.heading = heading;
    walker.vx = 0;
    walker.vz = 0;
    walker.speed = 0;
    walker.moving = false;
    walker.stride = 0;
    walker.acc = 0;
    this.groundWalker(walker);
  }

  /** Stand the walker on the ground it is at: no vertical speed, no queued jump. */
  private groundWalker(walker: Walker): void {
    walker.vy = 0;
    walker.grounded = true;
    walker.baseY = walker.y;
    this.jumpBuffer = 0;
  }

  private drainInteract(): void {
    // Presses asked for through interact() and jump(), and a click's errand, go stale exactly as the keys' do.
    this.queuedInteract = null;
    this.queuedJump = false;
    this.arriving = null;
    // Free roam leaves the keys alone here, as it always has. Under a story E and Space mean something wherever she
    // is, so stale ones are dropped there too (and a key held through a flight does not walk her off the quay).
    if (this.options.freeRoam && !this.story) return;
    this.options.keys?.takeInteract();
    this.options.keys?.takeJump?.();
    this.ownKeys?.clear();
    this.jumpBuffer = 0;
  }

  private takeQueuedJump(): boolean {
    const value = this.queuedJump;
    this.queuedJump = false;
    return value;
  }

  private takeQueuedInteract(): number | null {
    const value = this.queuedInteract;
    this.queuedInteract = null;
    return value;
  }

  private allow(key: keyof typeof DEBOUNCE_MS, nowMs: number): boolean {
    const last = this.debounced.get(key);
    if (last !== undefined && nowMs - last < DEBOUNCE_MS[key]) return false;
    this.debounced.set(key, nowMs);
    return true;
  }

  private setFeedback(feedback: Feedback): void {
    this.feedback = feedback;
    this.feedbackUntil = this.now() + FEEDBACK_MS;
  }

  private fixedStep(dt: number): void {
    if (this.currentMode === "fly") {
      // Suspended (the guide is open): freeze the simulation, arc included, so nothing happens behind the dialog.
      // Nothing moved, so the drawn plane must not keep blending between the last two poses either.
      if (this.suspended) this.freezeFlight();
      else this.flyStep(dt);
      return;
    }
    const keys = this.options.keys ?? this.ownKeys;
    const live = this.suspended ? null : keys;
    const walker = this.walker;
    const story = this.story;
    // A story that holds her (a conversation, a scene card): she stands and listens. No walk intent, no clicked route,
    // and a jump pressed meanwhile is forgotten rather than kept for when she is let go.
    const held = story !== null && story.hold;
    this.capturePrevWalk();
    if (live?.takeJump?.() || this.takePointerJump() || this.takeQueuedJump()) this.jumpBuffer = JUMP_BUFFER_SECONDS;
    let forward = live?.forward ?? 0, strafe = live?.strafe ?? 0, cameraYaw = this.cameraYaw;
    if (held) {
      forward = 0;
      strafe = 0;
      this.jumpBuffer = 0;
      // (The line above stops at the first press it finds: the others are dropped here.)
      this.pointerJump = false;
      this.queuedJump = false;
      if (this.route) this.cancelRoute();
    }
    // A route steers her as a world direction (cameraYaw 0: forward is −Z, strafe +X); any movement key takes over.
    if (this.route) {
      if (forward !== 0 || strafe !== 0) this.cancelRoute();
      else {
        const way = this.route.steer(walker.x, walker.z, walker.speed);
        if (way) { forward = -way.dz; strafe = way.dx; cameraYaw = 0; }
        else if (walker.speed < 0.05) this.cancelRoute();
      }
    }
    const result = stepWalker(walker, {
      forward, strafe, run: held ? false : live?.run ?? false, cameraYaw, jump: this.jumpBuffer > 0, slip: SLIP_ROUND,
    }, dt, this.stepWorld());
    if (this.route) this.watchRoute(dt);
    this.jumpBuffer = result.jumped ? 0 : Math.max(0, this.jumpBuffer - dt);
    if (result.jumped) this.options.onJump?.();
    if (result.landed) {
      this.puff(Math.min(DUST.landing, DUST.most - this.dust.alive), DUST.landingRadius);
      this.options.onLand?.();
    }
    if (story) {
      // The story is told nothing, and E is not read, while the walk is suspended (a dialog is open over it).
      if (!this.suspended) this.tellStory(story, result.landed, dt);
      return;
    }
    this.runner.update("walk", this.worldWalker());
    const pressedAt = this.suspended ? null : keys?.takeInteract() ?? this.takeQueuedInteract();
    if (pressedAt === null) return;
    const events = this.runner.interact(pressedAt);
    // Nothing for the task to do here: E beside the pad is a free flight.
    if (events.length === 0 && this.nearPad()) this.enterFly();
    else this.apply(events);
  }

  /**
   * One walking step, told to the story: where she now is (island-local), then E if it was pressed. The old round is
   * told nothing. A click that was walking her up to something of the story's presses E for her as she arrives.
   */
  private tellStory(story: CourierStory, landed: boolean, dt: number): void {
    const walker = this.walker;
    const nowMs = this.now();
    story.walk({ x: walker.x, y: walker.y, z: walker.z, speed: walker.speed, grounded: walker.grounded, landed, dt, nowMs });
    // The story may have moved her or sent her up from inside its own step: this one is then over.
    if (this.currentMode !== "walk") return;
    const arriving = this.arriving;
    if (arriving && Math.hypot(arriving.x - walker.x, arriving.z - walker.z) <= ARRIVE_REACH) {
      this.arriving = null;
      if (this.queuedInteract === null) this.queuedInteract = nowMs;
    }
    // The key's press and one asked for (a button, a tap, the arrival above) in the same step are one press, not two:
    // the second would read a conversation on by a line nobody asked for.
    const keys = this.options.keys ?? this.ownKeys;
    const keyed = keys?.takeInteract() ?? null;
    const asked = this.takeQueuedInteract();
    const pressedAt = keyed ?? asked;
    if (pressedAt === null) return;
    if (story.interact(pressedAt) === "board" && this.flight) this.enterFly();
  }

  private flyStep(dt: number): void {
    copyPose(this.prevFlight, this.flightPose());
    if (this.arc) {
      this.stepArc(this.arc, dt);
      return;
    }
    const plane = this.skyPlane;
    if (!plane) return;
    this.previous.x = plane.position.x;
    this.previous.y = plane.position.y;
    this.previous.z = plane.position.z;
    const story = this.story;
    if (this.flight) {
      // A story's flight: its own sky, no landing gates and nothing said about bumps or turning back. The story may
      // bend the controls first (a gentle autopilot), and is told where the plane has got to afterwards.
      const nowMs = this.now();
      const controls = this.latch.latest();
      this.steered = story?.steer ? story.steer(plane, controls, nowMs) : null;
      this.turningBack = stepSkyPlane(plane, this.steered ?? controls, dt, this.sky).turningBack;
      this.feedRunner("fly", plane.position);
      story?.fly({ x: plane.position.x, y: plane.position.y, z: plane.position.z, speed: plane.speed, free: true, dt, nowMs });
      return;
    }
    const step = stepSkyPlane(plane, this.latch.latest(), dt, this.sky);
    this.turningBack = step.turningBack;
    this.feedRunner("fly", plane.position);
    const nowMs = this.now();
    for (const gate of GATES) {
      if (!gateCrossed(gate, this.previous, plane.position)) continue;
      this.crossGate(gate, plane.speed, nowMs);
      if (this.currentMode !== "fly") return;
    }
    if (step.bumped && this.allow("bump", nowMs)) this.setFeedback({ text: "Bumped the island", tone: "info" });
  }

  /** The scripted spring launch: no physics, just a curve from the pad to the release point. */
  private stepArc(arc: LaunchArc, dt: number): void {
    arc.before = arc.elapsed;
    arc.elapsed += dt;
    const done = arc.elapsed >= arc.duration - 1e-9;
    const t = done ? 1 : arc.elapsed / arc.duration;
    if (arc.takeoff) {
      this.stepTakeoff(arc, arc.takeoff, t, done, dt);
      return;
    }
    const { release } = arc;
    const from = arc.pad.position;
    const before = this.flight ? { x: this.pose.x, y: this.pose.y, z: this.pose.z } : null;
    const rise = 1 - (1 - t) ** 3; // rises quickly ...
    const run = t; // ... at a constant horizontal speed (60 units in 1.2 s = cruise speed) into the hand-over
    this.pose.x = from.x + (release.x - from.x) * run;
    this.pose.y = from.y + PLANE_PAD_LIFT + (release.y - from.y - PLANE_PAD_LIFT) * rise;
    this.pose.z = from.z + (release.z - from.z) * run;
    this.pose.yaw = arc.pad.yaw;
    this.pose.pitch = ARC_PITCH * (1 - t);
    this.pose.bank = 0;
    if (done) this.finishArc();
    else this.feedRunner("fly", this.pose);
    // A flight with no take-off of its own keeps the spring launch; its story is still told every step of it.
    if (before && dt > 0) this.tellArc(Math.hypot(this.pose.x - before.x, this.pose.y - before.y, this.pose.z - before.z) / dt, dt);
  }

  /**
   * A story's take-off (CourierTakeoff): from rest at the mooring she runs `run` units along the pad's yaw, as
   * run × t², and climbs `rise` on a smooth step that keeps her on the water until TAKEOFF.lift. Her nose follows the
   * path (never steeper than the spring launch's ARC_PITCH, and closing on that limit gently rather than hitting it),
   * so it comes up as she lifts and is level again at the hand-over, where she is doing 2 × run / seconds (the maker
   * picks `run` to make that the cruise speed free flight starts at).
   */
  private stepTakeoff(arc: LaunchArc, takeoff: CourierTakeoff, t: number, done: boolean, dt: number): void {
    const from = arc.pad.position;
    const yaw = arc.pad.yaw;
    const along = takeoff.run * t * t;
    const u = Math.min(1, Math.max(0, (t - TAKEOFF.lift) / (1 - TAKEOFF.lift)));
    this.pose.x = from.x + Math.sin(yaw) * along;
    this.pose.y = from.y + PLANE_PAD_LIFT + takeoff.rise * smoother(u);
    this.pose.z = from.z - Math.cos(yaw) * along;
    // Speed along the water and upward (units a second): the derivatives of the two curves above.
    const forward = (2 * takeoff.run * t) / arc.duration;
    const upward = (takeoff.rise * 30 * u * u * (1 - u) * (1 - u)) / ((1 - TAKEOFF.lift) * arc.duration);
    this.pose.yaw = yaw;
    this.pose.pitch = ARC_PITCH * Math.tanh(Math.atan2(upward, Math.abs(forward)) / ARC_PITCH);
    this.pose.bank = 0;
    if (done) this.finishArc();
    else this.feedRunner("fly", this.pose);
    this.tellArc(Math.hypot(forward, upward), dt);
  }

  /** Tell the story one step of a scripted take-off (`free` false): the plane is where the arc has put it. */
  private tellArc(speed: number, dt: number): void {
    this.story?.fly({ x: this.pose.x, y: this.pose.y, z: this.pose.z, speed, free: false, dt, nowMs: this.now() });
  }

  /** Ends the launch arc at once: the plane appears at the release point at cruise speed. */
  private finishArc(): void {
    const arc = this.arc;
    if (!arc) return;
    this.arc = null;
    this.skyPlane = createSkyPlane({ ...arc.release }, arc.pad.yaw);
    this.feedRunner("fly", this.skyPlane.position);
  }

  private crossGate(gate: Gate, speed: number, nowMs: number): void {
    const step = this.currentStep();
    if (step?.kind === "land" && step.anchor === "lanternfall-gate" && gate === LANTERNFALL_GATE) {
      const events = this.runner.passGate("lanternfall-gate", speed, nowMs);
      this.apply(events);
      if (events.some((event) => event.type === "landed")) this.land(gate);
      return;
    }
    // Free flight (or the wrong island for the task): any gate lands, if slow enough.
    if (speed <= LANDING_SPEED) {
      this.land(gate);
      this.setFeedback({ text: "Landed", tone: "good" });
    } else if (this.allow("tooFast", nowMs)) {
      this.setFeedback({ text: "Ease the throttle (S) to land", tone: "warn" });
    }
  }

  /** Turns task events into one feedback line (the highest ranked) and handles the mode-changing ones. */
  private apply(events: readonly TaskEvent[]): void {
    let best: Candidate | null = null;
    for (const event of events) {
      if (event.type === "launch") this.enterFly();
      const candidate = describeEvent(event);
      if (candidate && (!best || candidate.rank > best.rank)) best = candidate;
    }
    if (best) this.setFeedback(best.feedback);
  }

  private flightPose(): Pose {
    const plane = this.skyPlane;
    if (plane) {
      const pose = this.pose;
      pose.x = plane.position.x;
      pose.y = plane.position.y;
      pose.z = plane.position.z;
      pose.yaw = plane.yaw;
      pose.pitch = plane.pitch;
      pose.bank = plane.bank;
    }
    return this.pose;
  }

  /** The flight pose blended from before the last fixed step to now by the frame's alpha, so the plane never judders. */
  private renderedFlight(): Pose {
    const now = this.flightPose();
    const prev = this.prevFlight;
    const t = this.alpha;
    const out = this.drawnFlight;
    out.x = lerp(prev.x, now.x, t);
    out.y = lerp(prev.y, now.y, t);
    out.z = lerp(prev.z, now.z, t);
    out.yaw = prev.yaw + shortestAngle(prev.yaw, now.yaw) * t;
    out.pitch = lerp(prev.pitch, now.pitch, t);
    out.bank = lerp(prev.bank, now.bank, t);
    return out;
  }

  private poseFlight(): void {
    const pose = this.renderedFlight();
    this.plane.group.position.set(pose.x, pose.y, pose.z);
    this.plane.group.rotation.set(pose.pitch, -pose.yaw, -pose.bank * PLANE_BANK_SCALE, "YXZ");
  }

  private flightHud(task: TaskSnapshot): FlightHud {
    const pose = this.flightPose();
    const plane = this.skyPlane;
    const gate = this.targetGate(task).center;
    const speed = plane?.speed ?? MATCH_RULES.aircraft.cruiseSpeed;
    const { canvas } = this.options;
    return {
      speed,
      altitude: pose.y,
      boost: plane?.boost ?? MATCH_RULES.aircraft.boostCapacity,
      boostLocked: plane?.boostLocked ?? false,
      gateDistance: Math.hypot(gate.x - pose.x, gate.y - pose.y, gate.z - pose.z),
      landingSpeed: LANDING_SPEED,
      tooFast: speed > LANDING_SPEED,
      pointerLocked: typeof document !== "undefined" && canvas !== undefined && document.pointerLockElement === canvas,
      // A story's sky turns her back without a word (its edge is a quiet backstop, not a wall to be told about).
      turningBack: this.flight ? false : this.turningBack,
    };
  }

  /**
   * Draw the courier between its last two fixed steps (by the frame's alpha), with the height eased by a spring so
   * stairs and kerbs glide instead of snapping. `dt` is the frame time; 0 holds the spring where it is.
   */
  private poseCourier(dt = 0): void {
    const { group } = this.courier;
    const walker = this.walker;
    const prev = this.prevWalk;
    const offset = this.offset();
    const t = this.alpha;
    const shown = this.shown;
    shown.x = lerp(prev.x, walker.x, t) + offset.x;
    shown.z = lerp(prev.z, walker.z, t) + offset.z;
    shown.heading = prev.heading + shortestAngle(prev.heading, walker.heading) * t;
    const targetY = lerp(prev.y, walker.y, t) + offset.y;
    const rise = targetY - this.lastTargetY;
    this.lastTargetY = targetY;
    const step = this.stepOffset;
    if (Math.abs(rise) > SHOWN_Y_SNAP || this.reducedMotion()) {
      // A teleport or island change (or reduced motion): show it at once.
      step.value = 0;
      step.velocity = 0;
    } else if (walker.grounded && dt > 0 && Math.abs(rise) > Math.max(STEP_MIN, SLOPE_RATE * dt)) {
      // (A jump is drawn exactly as simulated: only a grounded rise is a kerb or stair.)
      // Too sudden for a slope: a kerb or stair. Keep the drawn height where it was and ease it across.
      step.value = Math.min(SHOWN_Y_SNAP, Math.max(-SHOWN_Y_SNAP, step.value - rise));
    }
    stepSpring(step, 0, SHOWN_Y_OMEGA, 1, dt);
    shown.y = targetY + step.value;
    group.position.set(shown.x, shown.y, shown.z);
    group.rotation.y = -shown.heading;
  }

  private capturePrevWalk(): void {
    const { prevWalk, walker } = this;
    prevWalk.x = walker.x;
    prevWalk.y = walker.y;
    prevWalk.z = walker.z;
    prevWalk.heading = walker.heading;
  }

  /** Make the drawn courier match the simulation exactly (after a spawn, teleport or landing). */
  private snapCourier(): void {
    const walker = this.walker;
    this.capturePrevWalk();
    this.alpha = 0;
    this.lastTargetY = walker.y + this.offset().y;
    this.stepOffset.value = 0;
    this.stepOffset.velocity = 0;
    this.poseCourier();
    this.lastShown.x = this.shown.x;
    this.lastShown.z = this.shown.z;
    this.subject.vx = 0;
    this.subject.vz = 0;
    resetGait(this.gait, this.shown.heading, this.shown.y);
    resetHumanGait(this.humanGait, this.shown.heading, this.shown.y);
    // A spawn or teleport starts the step-puff clock afresh.
    this.dustClock = 0;
  }

  /** Drive the gait from what is drawn (ground covered, speed, turning, height) and put the pose on the rig. */
  private animateGait(dt: number, nowMs: number): void {
    const shown = this.shown;
    const dx = shown.x - this.lastShown.x;
    const dz = shown.z - this.lastShown.z;
    const distance = Math.hypot(dx, dz);
    this.subject.vx = dt > 0 ? dx / dt : 0;
    this.subject.vz = dt > 0 ? dz / dt : 0;
    this.lastShown.x = shown.x;
    this.lastShown.z = shown.z;
    const reduced = this.reducedMotion();
    const input = this.gaitInput;
    input.dt = dt;
    input.distance = distance;
    // Speed from what is drawn: the walker's own speed only changes on fixed steps and would flicker the lean.
    input.speed = dt > 0 ? distance / dt : 0;
    input.heading = shown.heading;
    input.y = shown.y;
    input.reduced = reduced;
    input.airborne = !this.walker.grounded;
    input.compact = this.options.freeRoam === true;
    const figure = this.courier.figure;
    if (figure) {
      updateHumanGait(this.humanGait, { ...input, scale: figure.scale, pace: figure.pace, leg: figure.leg });
      animateHuman(this.courier, relaxPose(this.humanGait, humanPose(this.humanGait, this.figurePose, figure.leg)));
      animateFigureExpression(figure, this.humanGait.time, reduced);
    } else {
      updateGait(this.gait, input);
      animateCourier(this.courier, gaitPose(this.gait, this.courierPose), tickValue(cycleMs(nowMs)), reduced);
    }
    this.kickRunDust(dt);
  }

  /**
   * Where the stride is, whichever gait draws the courier: phase in radians (footfalls at 0 and PI), how much of it is
   * running flat out, and how much of the airborne pose shows.
   */
  private stride(): { phase: number; run: number; air: number } {
    if (this.courier.figure) {
      const gait = this.humanGait;
      return { phase: gait.phase * Math.PI * 2, run: gait.run, air: gait.air };
    }
    return { phase: this.gait.phase, run: this.gait.run, air: this.gait.air };
  }

  /**
   * While the courier moves briskly over the ground, a puff about once a second. As the reference: half a second after
   * the last try, the next is made as soon as the courier is on the ground and moving faster than about half the jog;
   * every other try puffs (the reference tosses a coin), at one foot then the other; never more than two in the air.
   */
  private kickRunDust(dt: number): void {
    this.dustClock = Math.min(DUST.every, this.dustClock + (Number.isFinite(dt) ? Math.max(0, dt) : 0));
    if (this.dustClock < DUST.every) return;
    const speed = Math.hypot(this.walker.vx, this.walker.vz);
    if (!this.walker.grounded || this.stride().air > 0.1 || !(speed >= DUST.fromSpeed)) return;
    this.dustClock = 0;
    this.dustTries += 1;
    if (this.dustTries % 2 === 1 || this.dust.alive >= DUST.most) return;
    this.dustSide = -this.dustSide;
    // A little behind the courier (heading 0 faces −Z, so behind is (−sin, cos)) and to one side (its right is (cos, sin)).
    const h = this.shown.heading;
    const dx = -Math.sin(h) * DUST.back + Math.cos(h) * DUST.side * this.dustSide;
    const dz = Math.cos(h) * DUST.back + Math.sin(h) * DUST.side * this.dustSide;
    this.puff(1, DUST.stepRadius, dx, dz);
  }

  /** Kick up `count` puffs at the courier's feet (offset by dx, dz world units), unless motion is reduced. */
  private puff(count: number, radius: number, dx = 0, dz = 0): void {
    if (this.reducedMotion() || this.currentMode !== "walk") return;
    const world = this.worldWalker();
    this.dust.spawn(world.x + dx, world.y, world.z + dz, count, radius);
  }

  private updateBeacon(task: TaskSnapshot): void {
    // Free roam has no beacon and no plane of its own; a flight's plane is always shown (moored, or flown).
    if (this.options.freeRoam) { this.beacon.visible = false; this.plane.group.visible = this.flight !== null; return; }
    const target = task.done ? null : task.targetPosition;
    this.beacon.visible = target !== null;
    if (!target) return;
    this.beacon.position.set(target.x, target.y + TARGET_LIFT, target.z);
    animateBeacon(this.beacon, this.now() / 1000, this.reducedMotion());
  }

  /**
   * Hand the view to the follow camera, behind the courier: flown in over `swoopSeconds` from wherever the camera is
   * (0, or reduced motion, cuts straight there). The orbit controls stay off while walking; CityScene restores its own.
   */
  private enterWalkCamera(swoopSeconds: number): void {
    this.options.controls.enabled = false;
    const subject = this.followSubject();
    if (swoopSeconds > 0 && !this.reducedMotion()) this.follow.swoopTo(subject, swoopSeconds);
    else this.follow.snapBehind(subject);
  }

  /** The follow camera tracks what is drawn (blended between fixed steps), so it moves as smoothly as the courier. */
  // --- click a spot (walkTo.ts) -------------------------------------------------------------------------------------

  /** A still click on the canvas while walking: left walks her to the spot, right jumps. */
  private readonly onPointerClick = (button: 0 | 2, clientX: number, clientY: number): void => {
    if (button === 2) { this.pointerJump = true; return; }
    this.walkToScreen(clientX, clientY);
  };

  private takePointerJump(): boolean {
    const value = this.pointerJump;
    this.pointerJump = false;
    return value;
  }

  /**
   * Walk her to the ground under a point on the canvas. The camera's ray stops at the first thing it meets (the
   * ground, a house front, a roof, a tree's crown: the camera world's own test); that spot moves to the nearest ground
   * she can stand on (a click on the river finds the quay). The sky, the sea past the island, or a spot under her feet
   * do nothing.
   *
   * With a story: while it holds her the click is E and no walk (it reads the conversation on); otherwise the story is
   * first asked whether the click was on something of its own (`aim`), and if so she walks up to that and E is pressed
   * for her on arriving. True when she sets off on a walk.
   */
  walkToScreen(clientX: number, clientY: number): boolean {
    const canvas = this.options.canvas;
    if (!this.started || this.currentMode !== "walk" || this.suspended) return false;
    const story = this.story;
    if (story?.hold) {
      this.interact();
      return false;
    }
    if (!canvas) return false;
    const rect = canvas.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return false;
    const pointer = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(pointer, this.options.camera);
    const { origin, direction } = this.raycaster.ray;
    const offset = this.offset();
    const reach = 600;
    const from = { x: origin.x - offset.x, y: origin.y - offset.y, z: origin.z - offset.z };
    if (story?.aim) {
      // The ray as the story's places are laid out: island-local (an island's offset moves it without turning it).
      const aimed = story.aim(from, { x: direction.x, y: direction.y, z: direction.z });
      if (aimed && Number.isFinite(aimed.x) && Number.isFinite(aimed.z)) return this.walkToStory(aimed);
    }
    const to = { x: from.x + direction.x * reach, y: from.y + direction.y * reach, z: from.z + direction.z * reach };
    const sight = this.currentIsland === "home" ? this.homeCameraWorld : this.lanternfallCameraWorld;
    const clear = sight ? sight.clearFraction(from, to, 0) : 1;
    if (!(clear < 1)) return false;
    const hitX = from.x + (to.x - from.x) * clear, hitZ = from.z + (to.z - from.z) * clear;
    const spot = nearestStandable(this.walkWorld, hitX, hitZ);
    // Under her feet: nothing to do, and nothing to say.
    if (spot && Math.hypot(spot.x - this.walker.x, spot.z - this.walker.z) < ROUTE.minDistance) return false;
    if (spot && this.walkTo(spot.x, spot.z)) return true;
    // Ground she cannot reach from here: a brief × where the click landed.
    this.refuse(hitX, hitZ);
    return false;
  }

  /** Debug and tests: show the refused-click × at island-local (x, z). */
  refuseAt(x: number, z: number): void {
    if (this.started && this.currentMode === "walk" && Number.isFinite(x) && Number.isFinite(z)) this.refuse(x, z);
  }

  /** Show the × at island-local (x, z) for REFUSED.seconds. */
  private refuse(x: number, z: number): void {
    const surface = this.walkWorld.surfaceAt(x, z);
    this.refusedAt.x = x;
    this.refusedAt.z = z;
    this.refusedAt.y = surface.walkable ? surface.height : Math.max(surface.height, 0);
    this.refusedAt.left = REFUSED.seconds;
  }

  /** The × pops up, holds, and shrinks away (at once under reduced motion: just shown, then gone). */
  private showRefused(dt: number): void {
    const at = this.refusedAt;
    if (at.left <= 0) return;
    at.left = Math.max(0, at.left - dt);
    const t = 1 - at.left / REFUSED.seconds;
    const s = at.left <= 0 ? 0 : this.reducedMotion() ? 1 : Math.min(1, t / 0.2, at.left / 0.2);
    const offset = this.offset();
    for (const [i, angle] of [[0, Math.PI / 4], [1, -Math.PI / 4]] as const) {
      this.refusedTurn.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, angle);
      this.markMatrix.compose(
        this.scratch.set(at.x + offset.x, at.y + offset.y + MARK.lift, at.z + offset.z), this.refusedTurn, new THREE.Vector3(s, s, s),
      );
      this.refused.setMatrixAt(i, this.markMatrix);
    }
    this.refused.instanceMatrix.needsUpdate = true;
  }

  /**
   * People and pets near her, judged as they stand now, for re-planning round whoever is in the way. Only within
   * STUCK.window units: further off they will have moved on by the time she gets there.
   */
  private peopleNear(): ((x: number, z: number) => boolean) | undefined {
    const people = this.options.people;
    if (!people || this.currentIsland !== "home") return undefined;
    const walker = this.walker;
    return (x, z) => Math.hypot(x - walker.x, z - walker.z) <= STUCK.window && people(x, z, WALK.radius);
  }

  /** Walk her to island-local (x, z) by herself, round whatever is in the way. Debug, tests and clicks. */
  walkTo(x: number, z: number): boolean {
    if (!this.started || this.currentMode !== "walk" || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    if (Math.hypot(x - this.walker.x, z - this.walker.z) < ROUTE.minDistance) return false;
    this.routeReplans = 0;
    // A new place to go replaces whatever of the story's she was walking up to.
    this.arriving = null;
    return this.planRoute({ x, z });
  }

  /**
   * A click on something of the story's (its `aim` answered with this island-local spot): walk her up to it and press
   * E for her as she arrives, or at once when she is already there. True when she sets off.
   */
  private walkToStory(spot: Point): boolean {
    if (Math.hypot(spot.x - this.walker.x, spot.z - this.walker.z) <= ARRIVE_REACH) {
      this.interact();
      return false;
    }
    if (this.walkTo(spot.x, spot.z)) {
      this.arriving = { x: spot.x, z: spot.z };
      return true;
    }
    // No way there from here: the same brief × as for any ground she cannot reach.
    this.refuse(spot.x, spot.z);
    return false;
  }

  private planRoute(goal: Point, busy?: (x: number, z: number) => boolean): boolean {
    const walker = this.walker;
    const route = findRoute(this.walkWorld, { x: walker.x, z: walker.z }, goal, busy);
    if (!route) { this.cancelRoute(); return false; }
    this.route = new RouteFollower(route.points);
    this.routeGoal = goal;
    const end = this.route.end;
    this.markAt.x = end.x;
    this.markAt.z = end.z;
    this.markAt.y = this.walkWorld.surfaceAt(end.x, end.z).height;
    this.routeCheck.x = walker.x;
    this.routeCheck.z = walker.z;
    this.routeCheck.seconds = 0;
    return true;
  }

  /** Held up (a person in the way, a corner the route grazed): plan again from here, a few times, then give up. */
  private watchRoute(dt: number): void {
    const check = this.routeCheck;
    check.seconds += dt;
    if (check.seconds < STUCK.seconds) return;
    const walker = this.walker;
    const progress = Math.hypot(walker.x - check.x, walker.z - check.z);
    check.x = walker.x;
    check.z = walker.z;
    check.seconds = 0;
    if (progress >= STUCK.progress || !this.route || !this.routeGoal) return;
    // Already letting go onto the spot: that is arriving, not being stuck.
    if (this.route.steer(walker.x, walker.z, walker.speed) === null) return;
    this.routeReplans += 1;
    if (this.routeReplans > STUCK.tries) { this.cancelRoute(); return; }
    // Round whoever is in the way now; if that finds nothing, the plain way again.
    if (!this.planRoute(this.routeGoal, this.peopleNear()) && this.routeGoal) this.planRoute(this.routeGoal);
  }

  /** Stop following (the ring shrinks away, or goes at once with `now`). */
  private cancelRoute(now = false): void {
    this.route = null;
    this.routeGoal = null;
    // (She is no longer on her way to anything of the story's either.)
    this.arriving = null;
    if (now) { this.markShow = 0; this.mark.setMatrixAt(0, this.markMatrix.makeScale(0, 0, 0)); this.mark.instanceMatrix.needsUpdate = true; }
  }

  /** True while she is walking a route by herself (debug and tests). */
  get routing(): boolean { return this.route !== null; }

  /** The ring inks in over MARK.in seconds while a route is followed and shrinks out over MARK.out after. */
  private showMark(dt: number): void {
    const target = this.route ? 1 : 0;
    if (this.markShow === target && target === 0) return;
    if (this.reducedMotion()) this.markShow = target;
    else if (target > this.markShow) this.markShow = Math.min(1, this.markShow + dt / MARK.in);
    else this.markShow = Math.max(0, this.markShow - dt / MARK.out);
    const offset = this.offset();
    const s = this.markShow * (2 - this.markShow);
    this.markMatrix.makeScale(s, s, s).setPosition(this.markAt.x + offset.x, this.markAt.y + offset.y + MARK.lift, this.markAt.z + offset.z);
    this.mark.setMatrixAt(0, this.markMatrix);
    this.mark.instanceMatrix.needsUpdate = true;
  }

  private followWalkCamera(dt: number): void {
    this.follow.update(dt, this.followSubject(), this.reducedMotion(), ROUTE_CAMERA && this.route !== null);
    this.fadeWhenPinned(dt);
  }

  /**
   * A camera pinned close behind the courier (backed against a wall, a van or a tree) would show nothing but its back.
   * Like the reference does for its own courier, the figure dissolves while the camera is that close, so the street
   * stays in view; it eases back as the camera pulls out. Shadows are unaffected.
   */
  private fadeWhenPinned(dt: number): void {
    const figure = this.courier.figure;
    if (!figure) return;
    const uniform = (figure.mesh.material as THREE.ShaderMaterial).uniforms.uFade;
    if (!uniform) return;
    const head = this.scratch.set(this.shown.x, this.shown.y + figure.height * 0.85, this.shown.z);
    const near = this.options.camera.position.distanceTo(head);
    const target = THREE.MathUtils.clamp((PINNED_FADE.from - near) / (PINNED_FADE.from - PINNED_FADE.full), 0, 1) * PINNED_FADE.most;
    uniform.value = this.reducedMotion() ? target : lerpFPS(uniform.value, target, 0.25, dt);
    if (uniform.value < 0.01) uniform.value = 0;
  }

  private followSubject(): FollowSubject {
    const { subject, shown } = this;
    subject.x = shown.x;
    subject.y = shown.y;
    subject.z = shown.z;
    subject.heading = shown.heading;
    return subject;
  }

  /**
   * Flight camera: eases to behind and above the plane and looks ahead of it. The orbit controls are off and not updated.
   *
   * A story's flight adds three things, none of them without one:
   * - its take-off may be watched from a fixed spot on the bank (the take-off's `shot`), the view coming round to the
   *   chase camera over the last part of the run;
   * - the camera is kept at or above the flight's `cameraFloor`;
   * - while the story holds the camera (`cameraHold`) it stops where it is and only turns to watch the plane go.
   */
  private chaseCamera(dt: number): void {
    const { camera } = this.options;
    const pose = this.renderedFlight();
    const reduced = this.reducedMotion();
    const k = (k60: number) => (reduced ? 1 : easeFactor(k60, dt));
    const floor = this.flight?.cameraFloor;
    if (this.story?.cameraHold) {
      // The look eases from where the chase camera was looking (ahead of the plane) onto the plane itself, and the
      // roll taken from its bank eases out, so stopping is not a jolt.
      this.chaseHeld = true;
      this.chaseLook.set(pose.x, pose.y, pose.z);
      if (this.chaseFresh) this.chaseLookShown.copy(this.chaseLook);
      else this.chaseLookShown.lerp(this.chaseLook, k(CHASE.lookK60));
      this.chaseFresh = false;
      this.chaseYaw = pose.yaw;
      this.chaseTurn = 0;
      this.chaseRoll = reduced ? 0 : lerp(this.chaseRoll, 0, k(CHASE.k60));
      if (floor !== undefined && camera.position.y < floor) camera.position.y = floor;
      camera.lookAt(this.chaseLookShown);
      if (this.chaseRoll !== 0) camera.rotateZ(this.chaseRoll);
      camera.updateMatrixWorld(true);
      this.easeChaseFov(dt);
      return;
    }
    // Let go by the story: straight back behind the plane. It may be a long way off by now, and easing there would
    // sweep the view across the whole sea.
    const cut = this.chaseHeld;
    if (cut) {
      this.chaseHeld = false;
      this.chaseFresh = true;
    }
    if (this.chaseFresh) {
      this.chaseYaw = pose.yaw;
      this.chaseTurn = 0;
    }
    const cosPitch = Math.cos(pose.pitch);
    const fx = Math.sin(pose.yaw) * cosPitch;
    const fy = Math.sin(pose.pitch);
    const fz = -Math.cos(pose.yaw) * cosPitch;
    this.chaseTarget.set(pose.x - fx * CHASE.back, pose.y - fy * CHASE.back + CHASE.up, pose.z - fz * CHASE.back);
    // A take-off watched from the bank: the chase camera is flown unseen meanwhile (as `chaseEye`, starting where it
    // wants to be), so the view has somewhere to come round to and takes over from it without a jump.
    const arc = this.arc;
    const shot = arc?.takeoff?.shot ?? null;
    // The hand-over: the view had all but reached that unseen camera, and is exactly it from here on.
    if (this.chaseWatched && !shot && !cut && !reduced) camera.position.copy(this.chaseEye);
    this.chaseWatched = shot !== null;
    const eye = shot ? this.chaseEye : camera.position;
    if (cut || (shot && this.chaseFresh)) eye.copy(this.chaseTarget);
    else {
      eye.x = lerp(eye.x, this.chaseTarget.x, k(CHASE.k60));
      eye.y = lerp(eye.y, this.chaseTarget.y, k(CHASE.upK60));
      eye.z = lerp(eye.z, this.chaseTarget.z, k(CHASE.k60));
    }
    if (floor !== undefined && eye.y < floor) eye.y = floor;
    // Lead into turns: look a little toward the side the plane is turning to.
    const yawRate = dt > 0 ? shortestAngle(this.chaseYaw, pose.yaw) / dt : 0;
    this.chaseYaw = pose.yaw;
    const turnGoal = reduced ? 0 : Math.min(CHASE.turnLeadMax, Math.max(-CHASE.turnLeadMax, yawRate * CHASE.turnLead));
    this.chaseTurn = lerp(this.chaseTurn, turnGoal, k(CHASE.turnK60));
    const rightX = Math.cos(pose.yaw);
    const rightZ = Math.sin(pose.yaw);
    this.chaseLook.set(
      pose.x + fx * CHASE.look + rightX * this.chaseTurn,
      pose.y + fy * CHASE.look,
      pose.z + fz * CHASE.look + rightZ * this.chaseTurn,
    );
    if (this.chaseFresh) this.chaseLookShown.copy(this.chaseLook);
    else this.chaseLookShown.lerp(this.chaseLook, k(CHASE.lookK60));
    this.chaseFresh = false;
    if (shot && arc) {
      // From the bank she is watched herself until TAKEOFF.meet; from there the view and what it looks at come round
      // to the chase camera's, and are the chase camera's by the hand-over. Reduced motion stays on the bank to the
      // end, and the chase camera (which then never eases) takes over as a cut.
      const t = lerp(arc.before, arc.elapsed, this.alpha) / arc.duration;
      const meet = reduced ? 0 : smoother((t - TAKEOFF.meet) / (1 - TAKEOFF.meet));
      camera.position.set(lerp(shot.x, eye.x, meet), lerp(shot.y, eye.y, meet), lerp(shot.z, eye.z, meet));
      const look = this.chaseLookShown;
      camera.lookAt(this.scratch.set(lerp(pose.x, look.x, meet), lerp(pose.y, look.y, meet), lerp(pose.z, look.z, meet)));
    } else {
      camera.lookAt(this.chaseLookShown);
    }
    // Roll a little with the plane (lookAt resets the roll every frame, and the walk camera's lookAt clears it).
    this.chaseRoll = -pose.bank * PLANE_BANK_SCALE * CHASE_ROLL;
    if (!this.reducedMotion()) camera.rotateZ(this.chaseRoll);
    camera.updateMatrixWorld(true);
    this.easeChaseFov(dt);
  }

  /** Speed past cruise widens the flying view. */
  private easeChaseFov(dt: number): void {
    const speed = this.skyPlane?.speed ?? MATCH_RULES.aircraft.cruiseSpeed;
    const rush = fit(speed, MATCH_RULES.aircraft.cruiseSpeed, MATCH_RULES.aircraft.maxSpeed, 0, 1);
    this.easeFov(FOLLOW.fov + (this.reducedMotion() ? 0 : FOV_KICK * rush), dt);
  }

  /** Put the courier at the clear spot nearest `centre` (island-local) within `radius`, then re-sync the runner and camera. */
  private placeCourierNear(centre: Vec3, radius: number, maxDy: number): void {
    const spot = this.findSpot(centre, radius, maxDy - TELEPORT_DY_MARGIN);
    if (!spot) return;
    this.cancelRoute(true);
    const walker = this.walker;
    walker.x = spot.x;
    walker.y = spot.y;
    walker.z = spot.z;
    walker.vx = 0;
    walker.vz = 0;
    walker.speed = 0;
    walker.moving = false;
    walker.acc = 0;
    this.groundWalker(walker);
    this.feedRunner("walk", this.worldWalker());
    if (this.started) {
      this.snapCourier();
      this.follow.jumpTo(this.followSubject());
    }
  }

  /** The point closest to `centre` where the courier can stand and still be in range. */
  private findSpot(centre: Vec3, radius: number, maxDy: number): { x: number; y: number; z: number } | null {
    for (let ring = 0; ring <= SPOT_RINGS; ring += 1) {
      const reach = (radius * SPOT_REACH * ring) / SPOT_RINGS;
      const count = ring === 0 ? 1 : SPOT_RING_POINTS;
      for (let i = 0; i < count; i += 1) {
        const angle = (i / count) * Math.PI * 2;
        const x = centre.x + Math.cos(angle) * reach;
        const z = centre.z + Math.sin(angle) * reach;
        const surface = this.walkWorld.surfaceAt(x, z);
        if (surface.walkable && !this.walkWorld.blocked(x, z, WALK.radius) && Math.abs(surface.height - centre.y) <= maxDy) {
          return { x, y: surface.height, z };
        }
      }
    }
    return null;
  }

  /** A walkable, unblocked spot at or near (x, z) in island-local coordinates; (x, z) itself if none is found. */
  private clearSpotNear(x: number, z: number): { x: number; z: number } {
    const spot = this.findSpot({ x, y: this.walkWorld.surfaceAt(x, z).height, z }, 16, 6);
    return spot ? { x: spot.x, z: spot.z } : { x, z };
  }

  private markerFor(task: TaskSnapshot): MarkerState {
    // The task's target, else the other island's gate.
    const target = task.done ? null : task.targetPosition;
    const point = target ?? (this.currentIsland === "home" ? LANTERNFALL_GATE : HOME_GATE).center;
    const { camera } = this.options;
    camera.updateMatrixWorld();
    // Into view space (looking down -Z, so z >= 0 is behind the camera), then on to normalised device coordinates.
    this.scratch.set(point.x, point.y + TARGET_LIFT, point.z).applyMatrix4(camera.matrixWorldInverse);
    const behind = this.scratch.z >= 0;
    this.scratch.applyMatrix4(camera.projectionMatrix);
    const out = { x: 50, y: 50, bearing: 0, offscreen: false };
    fitIndicator(this.scratch.x, this.scratch.y, behind, out);
    const here = this.position();
    return { visible: true, ...out, distance: Math.hypot(point.x - here.x, point.z - here.z) };
  }
}
