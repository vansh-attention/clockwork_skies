import { MATCH_RULES } from "@clockwork/shared";
import type { FlightInput, SkyPlane, SkyWorld } from "../courier/skyFlight";
import type { FlightCourse } from "./types";

/**
 * The gentle autopilot of the flight out: the reason the last errand cannot go wrong.
 *
 * - It keeps her out of trouble whoever is flying: the nose comes up when she is low over the sea or closing on the
 *   town, and down near the ceiling. Clear of all three, her controls pass through untouched.
 * - Course "auto": when her hands have been off for a few seconds it eases into a wide, slow, left-hand circuit of
 *   the island at a steady height; the moment she steers, it lets go.
 * - Course "out": it turns her smoothly away from the island, levels off and flies straight out to sea; her steering
 *   is ignored. Far out it bends her into a circle just inside the sky's edge, so the flight model's own turn-back
 *   is never met. When the course is "auto" again the controls are hers the moment she touches them; with her hands
 *   off it flies on as it was for the usual few seconds and then eases into the circuit.
 * - It never boosts, and it holds cruising speed when it is flying and she has not set the throttle herself.
 *
 * Called once per fixed flight step, before the step. Its only memory is three times on the caller's clock (when it
 * was first asked, when she last steered, and when the course turned out to sea) and whether that course has ended.
 */
export type FlightAssist = {
  /**
   * The controls to fly this step with. The answer is the assist's own object, the same one every call: copy it to
   * keep it past the next call.
   */
  steer(plane: Readonly<SkyPlane>, input: Readonly<FlightInput>, nowMs: number, course: FlightCourse): FlightInput;
  /** Forget when she last steered (a new flight): hands off, the circuit eases in again from now. */
  reset(): void;
};

export type FlightAssistOptions = {
  /** The hands-off circuit's distance from the sky's centre. Default 260: one lap in about 33 seconds at cruise. */
  circuitRadius?: number;
  /** The circuit's height. Default: 16 above the height the tallest solid lifts her to. */
  circuitHeight?: number;
  /** How long her hands must be off before the circuit begins, milliseconds. Default 3000. */
  idleMs?: number;
  /**
   * How far the town runs on beyond a solid's edge: the roofs that stand outside the dome because the mooring had to
   * stay clear of it. She is kept above the dome's height over this skirt too. Default 60.
   */
  skirt?: number;
};

/** The assist's defaults and gains. */
export const ASSIST = {
  circuitRadius: 260,
  /** The circuit flies this far above the height a solid lifts her to. */
  circuitAbove: 16,
  idleMs: 3000,
  skirt: 60,
  /** Aim or roll within this of centre is hands off (a resting mouse's aim fades through it in about two seconds). */
  deadZone: 0.1,
  /** The circuit eases in over this long; the turn out to sea takes the controls over this long. */
  easeMs: 2500,
  outEaseMs: 1200,
  /** Over the sea she is held at least this far above the sky's floor, and this far below its ceiling. */
  margin: 5,
  /** Past the skirt the kept height falls away to the sea over this distance: a cone she can always out-climb. */
  ramp: 160,
} as const;

// The flight model's own numbers (skyFlight.ts keeps them private; assist.test.ts checks them against it).
/** The nose settles at this many radians per unit of aimY (negative aim is nose up), and no steeper than MAX_PITCH. */
const PITCH_PER_AIM = 0.55;
const MAX_PITCH = 0.5;
/** A solid reaches this far beyond its radius, and lifts her to this far above its top. */
const SOLID_MARGIN = 4;
const SOLID_HEADROOM = 6;

/** Heading error to stick: a full stick's worth at about 50 degrees off. */
const TURN_GAIN = 1.2;
/** The assist's own turns use at most this much stick: wide and slow in the circuit, a little firmer out to sea. */
const TURN_LIMIT = { circuit: 0.6, out: 0.7 } as const;
/** How the circuit closes on its radius: heading this far (radians) inside or outside the tangent when `band` units off it. */
const CIRCUIT = { intercept: 1.05, band: 120 } as const;
/** Height keeping: radians of climb per unit below the wanted height, and the steepest the assist climbs or sinks by itself. */
const HEIGHT_GAIN = 0.012;
const HEIGHT_PITCH = 0.22;
/** Near the centre a bearing from it means little: steering by bearing fades out inside this distance. */
const CENTRE = { none: 30, full: 120 } as const;
/** The neutral throttle settles a touch above cruise; this holds cruise exactly. */
const CRUISE_THROTTLE = 2 * (MATCH_RULES.aircraft.cruiseSpeed - MATCH_RULES.aircraft.minSpeed) / (MATCH_RULES.aircraft.maxSpeed - MATCH_RULES.aircraft.minSpeed) - 1;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
/** A finite stick value in −1..1; anything else is centre. */
const axis = (value: number) => (Number.isFinite(value) ? clamp(value, -1, 1) : 0);
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const smooth = (t: number) => { const u = clamp(t, 0, 1); return u * u * (3 - 2 * u); };

export function createFlightAssist(sky: SkyWorld, options: FlightAssistOptions = {}): FlightAssist {
  const circuitRadius = options.circuitRadius ?? ASSIST.circuitRadius;
  const idleMs = options.idleMs ?? ASSIST.idleMs;
  const skirt = options.skirt ?? ASSIST.skirt;
  /** The height each solid lifts her to (its top plus the flight model's headroom). */
  const lifts = sky.islands.map((island) => island.y + island.top + SOLID_HEADROOM);
  const circuitHeight = options.circuitHeight
    ?? Math.min(sky.ceiling - 4 * ASSIST.margin, Math.max(sky.floor + 4 * ASSIST.margin, ...lifts.map((lift) => lift + ASSIST.circuitAbove)));
  /** Out to sea the course bends into a far circuit just inside the sky's edge, so she never reaches its turn-back. */
  const farRadius = sky.edgeRadius - 60;

  let startMs: number | null = null;
  let steeredMs: number | null = null;
  /** When the turn out to sea began. It outlives the course, hands off, until she steers or the circuit has come in. */
  let outMs: number | null = null;
  let outEnded = false;
  const out: FlightInput = { aimX: 0, aimY: 0, throttle: 0, fineRoll: 0, boost: false };

  /**
   * The height nothing of hers may go below at (x, z), before the margin: the sky's floor over open sea, rising in a
   * cone to just under each solid's lifting height over it and its skirt.
   */
  function keptHeight(x: number, z: number): number {
    let height = sky.floor;
    for (let i = 0; i < sky.islands.length; i += 1) {
      const island = sky.islands[i]!;
      const beyond = Math.hypot(x - island.x, z - island.z) - (island.radius + SOLID_MARGIN + skirt);
      const share = clamp(1 - beyond / ASSIST.ramp, 0, 1);
      height = Math.max(height, sky.floor + (lifts[i]! - 1 - sky.floor) * share);
    }
    return height;
  }

  /**
   * The stick that flies a left-hand circuit of the sky's centre at `radius`. Inside it by more than `band` she
   * heads `intercept` outward of the tangent, outside it the same inward; a quarter turn of intercept is straight out.
   */
  function circuitStick(plane: Readonly<SkyPlane>, radius: number, intercept: number, band: number, limit: number): number {
    const { x, z } = plane.position;
    const distance = Math.hypot(x, z);
    const bearing = Math.atan2(x, -z);
    const wanted = bearing - Math.PI / 2 - intercept * clamp((distance - radius) / band, -1, 1);
    // As she flies the wanted heading itself turns with her bearing: lead it, so she holds the circle without lagging.
    const lead = plane.speed * Math.sin(plane.yaw - bearing) / Math.max(distance, CENTRE.none) / MATCH_RULES.aircraft.turnRate;
    const trust = clamp((distance - CENTRE.none) / (CENTRE.full - CENTRE.none), 0, 1);
    return clamp((TURN_GAIN * wrap(wanted - plane.yaw) + lead) * trust, -limit, limit);
  }

  return {
    reset() {
      startMs = null;
      steeredMs = null;
      outMs = null;
      outEnded = false;
    },
    steer(plane, input, nowMs, course) {
      const now = Number.isFinite(nowMs) ? nowMs : startMs ?? 0;
      // A clock that has gone backwards (a new game on the same assist) starts the memory again.
      if (startMs === null || now < startMs) startMs = now;
      if (steeredMs !== null && now < steeredMs) steeredMs = now;
      const aimX = axis(input.aimX), aimY = axis(input.aimY), roll = axis(input.fineRoll);
      const hands = Math.abs(aimX) > ASSIST.deadZone || Math.abs(aimY) > ASSIST.deadZone || Math.abs(roll) > ASSIST.deadZone;
      if (hands) steeredMs = now;
      if (course === "out") {
        if (outMs === null || now < outMs) outMs = now;
        outEnded = false;
      } else if (outMs !== null) {
        // The course is hers again. A touch and the controls are hers at once; with her hands off it is as if she
        // had only now let go: the assist flies on as it was (three seconds straight on could carry her through the
        // sky's edge) until the circuit has waited its few seconds and eased in over it.
        if (!outEnded) {
          outEnded = true;
          steeredMs = now;
        }
        if (hands) {
          outMs = null;
          outEnded = false;
        }
      }

      // What she asks for: a turn (aim and roll together, as the flight model adds them) and a pitch.
      let turn = aimX, fine = roll;
      let pitch = clamp(-aimY * PITCH_PER_AIM, -MAX_PITCH, MAX_PITCH);
      let turned = false, pitched = false, flying = false;

      // Out to sea: away from the centre, level, whatever her hands are doing.
      if (outMs !== null) {
        const share = smooth((now - outMs) / ASSIST.outEaseMs);
        const stick = circuitStick(plane, farRadius, Math.PI / 2, 150, TURN_LIMIT.out);
        turn += (stick - turn) * share;
        fine *= 1 - share;
        pitch *= 1 - share;
        turned = pitched = flying = true;
      }

      // Hands off for long enough (or never on), and not bound out to sea: ease into the circuit.
      const since = steeredMs === null ? now - startMs : now - steeredMs - idleMs;
      if (course !== "out" && !hands && since >= 0) {
        const share = smooth(since / ASSIST.easeMs);
        const stick = circuitStick(plane, circuitRadius, CIRCUIT.intercept, CIRCUIT.band, TURN_LIMIT.circuit);
        const hold = clamp(HEIGHT_GAIN * (circuitHeight - plane.position.y), -HEIGHT_PITCH, HEIGHT_PITCH);
        turn += (stick - turn) * share;
        fine *= 1 - share;
        pitch += (hold - pitch) * share;
        turned = pitched = flying = true;
        // The circuit has the controls outright: nothing is left of the course out to sea.
        if (share >= 1) {
          outMs = null;
          outEnded = false;
        }
      }

      // Out of trouble, whoever is flying. The nose may not be lower than the kept height allows: level when she is
      // the margin above it, steeper the nearer she comes, and climbing with the cone where it rises ahead of her.
      const { x, y, z } = plane.position;
      const here = keptHeight(x, z);
      const look = Math.max(24, plane.speed * 0.5);
      const rising = Math.max(0, (keptHeight(x + Math.sin(plane.yaw) * look, z - Math.cos(plane.yaw) * look) - here) / look);
      const lowest = clamp(Math.atan(rising) - HEIGHT_GAIN * (y - here - ASSIST.margin), -MAX_PITCH, MAX_PITCH);
      const highest = clamp(HEIGHT_GAIN * (sky.ceiling - ASSIST.margin - y), -MAX_PITCH, MAX_PITCH);
      if (pitch > highest) { pitch = highest; pitched = true; }
      if (pitch < lowest) { pitch = lowest; pitched = true; }

      out.aimX = turned ? turn : input.aimX;
      out.fineRoll = turned ? fine : input.fineRoll;
      // (Adding nought turns a level nose's −0 into a plain 0.)
      out.aimY = pitched ? clamp(-pitch / PITCH_PER_AIM, -1, 1) + 0 : input.aimY;
      out.throttle = flying && Math.abs(axis(input.throttle)) <= ASSIST.deadZone ? CRUISE_THROTTLE : input.throttle;
      out.boost = false;
      return out;
    },
  };
}
