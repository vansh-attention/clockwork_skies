import type * as THREE from "three";
import type { Vec3 } from "@clockwork/shared";
import type { Pad } from "./outpost";
import type { FlightInput, SkyPlane, SkyWorld } from "./skyFlight";

/**
 * The courier controller's whole view of a story told on the island (types only).
 *
 * The controller knows nothing of errands, stamps or islanders. It is handed a `CourierStory` to tell where she is
 * and to ask what E does, and a `CourierFlight` saying where a plane is moored and what sky it flies in. With neither,
 * the controller behaves exactly as it did before they existed.
 */

/** One fixed step of walking, in island-local coordinates. */
export type WalkTick = {
  x: number; y: number; z: number;
  /** Ground speed, units a second. */
  speed: number;
  grounded: boolean;
  /** True on the one step she comes back down from a jump. */
  landed: boolean;
  dt: number;
  /** The controller's clock (its `now` option), milliseconds. */
  nowMs: number;
};

/** One fixed step of flying, in world coordinates. */
export type FlyTick = {
  x: number; y: number; z: number;
  speed: number;
  /** False during the scripted take-off, true once the plane flies by the controls. */
  free: boolean;
  dt: number;
  nowMs: number;
};

export type CourierStory = {
  /**
   * A conversation or a chapter card is up: she stands still (no walk intent, any clicked route dropped) and a click
   * counts as E. E is still read.
   */
  readonly hold: boolean;
  /**
   * While flying: stop the chase camera where it is and only turn it to watch the plane go. Used for the last look
   * as she leaves.
   */
  readonly cameraHold?: boolean;
  /** Called once a walking step, after the walker has moved. Not called while the controller is suspended. */
  walk(tick: WalkTick): void;
  /** E was pressed (at `atMs` on the controller's clock) while walking. "board" asks the controller to take off. */
  interact(atMs: number): "board" | null;
  /** Called once a flying step, after the plane has moved (scripted take-off included). */
  fly(tick: FlyTick): void;
  /** May bend the flight controls before a free-flight step (a gentle autopilot). Called once a step. */
  steer?(plane: Readonly<SkyPlane>, input: Readonly<FlightInput>, nowMs: number): Readonly<FlightInput>;
  /**
   * A click's ray (island-local origin and unit direction). Return a spot to walk to and then interact at, when the
   * click was on something of the story's; null to let the click be an ordinary walk.
   */
  aim?(from: Readonly<Vec3>, direction: Readonly<Vec3>): { x: number; z: number } | null;
};

/** The scripted take-off of a story flight; without it the controller keeps its own short spring arc. */
export type CourierTakeoff = {
  /** How long the run and climb last. */
  seconds: number;
  /** Units travelled along the pad's yaw by the hand-over to free flight. */
  run: number;
  /** Units climbed by the hand-over. */
  rise: number;
  /**
   * A fixed camera position (world) that watches the run from the bank. The view blends from it to the chase camera
   * over the last part of the take-off; with reduced motion it cuts instead.
   */
  shot?: Readonly<Vec3>;
};

export type CourierFlight = {
  /** Where the plane is moored and which way it takes off. */
  pad: Pad;
  /** The sky she flies in: its solids, floor, ceiling and turn-back edge. */
  sky: SkyWorld;
  /** Where she stands (island-local) after `moor()`. Must be a spot she can stand on. */
  ashore: { x: number; z: number; heading: number };
  /**
   * The plane to fly instead of the controller's own. The controller moves and shows it, and spins `propeller`, but
   * neither names nor disposes it: its maker does.
   */
  plane?: { group: THREE.Group; propeller: THREE.Group };
  /** The chase camera is kept at or above this height (so it never dips under the sea). */
  cameraFloor?: number;
  takeoff?: CourierTakeoff;
};
