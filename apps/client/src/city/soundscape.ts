import { riverAt, type LondonPlan } from "./londonPlan";

/**
 * Where each sound of the island belongs. The structure follows the reference game's sound design (one bed that never
 * stops, beds that belong to places and fade in as the listener walks into them, footsteps tied to the drawn stride,
 * one source of music that sits in the world); every sound itself is this game's own (IslandAudio.ts makes them).
 *
 * Everything here is plain arithmetic on the island's plan, in the island's own coordinates, so it can be tested
 * without a sound card.
 */

/** The beds that belong to places. `sea` and `river` follow the water; the rest sit on landmarks. */
export type ZoneId = "sea" | "river" | "garden" | "market" | "works" | "bells";
/** What the courier's feet are on. */
export type GroundKind = "stone" | "grass" | "deck";
export type SoundMode = "title" | "explore" | "play";
/** How loud a source in the world is to the listener (0 to 1), and where between the ears (-1 left to 1 right). */
export type Heard = { gain: number; pan: number };
/** Every continuous level of one frame, each 0 to 1 before the buses (IslandAudio) scale them. */
export type SoundMix = Record<ZoneId, number> & { air: number; music: number; band: Heard };
export type Listener = {
  mode: SoundMode;
  /** Where the listener is, island-local: the courier while walking, the point the camera looks at otherwise. */
  x: number; z: number;
  /** The camera's right-hand direction on the ground (island-local), for placing sources between the ears. */
  rightX: number; rightZ: number;
  /** 1 at street level, 0 from high above the island. */
  closeness: number;
};

/** `value` carried from the range a..b to the range c..d, held at the ends. */
export function fit(value: number, a: number, b: number, c: number, d: number): number {
  if (a === b) return value >= b ? d : c;
  const t = Math.min(1, Math.max(0, (value - a) / (b - a)));
  return c + (d - c) * t;
}

/** Which landmark carries which bed (by district, as districts.ts orders them). */
const DISTRICT_ZONE: Readonly<Record<number, ZoneId>> = { 0: "garden", 1: "bells", 3: "works", 4: "bells", 5: "garden", 6: "market", 7: "garden" };
/** A landmark's bed is silent `radius` away from it and full `margin` nearer. */
export const LANDMARK_ZONE = { radius: 34, margin: 14 } as const;
/** The river is heard from `from` units off its centre line and is full at its bank. */
export const RIVER_ZONE = { from: 40, bank: 2 } as const;
/** The sea is silent in the middle of the island (inside `from` of its centre) and full at the shore. */
export const SEA_ZONE = { from: 105, shore: 185 } as const;
/** The bandstand's tune (Regent's Park, district 0): full within `ref`, gone by `max`, falling off in a straight line. */
export const BANDSTAND = { district: 0, ref: 12, max: 62 } as const;
/** Pets are heard this near. */
export const PET_EARSHOT = { ref: 5, max: 30 } as const;
/** The squares that are lawn underfoot. */
const LAWNS = new Set(["regents-park", "gordon-square", "kew-gardens"]);

/** How much of each place's bed is heard at (x, z). */
export function zoneLevels(x: number, z: number, plan: LondonPlan, out: Record<ZoneId, number> = { sea: 0, river: 0, garden: 0, market: 0, works: 0, bells: 0 }): Record<ZoneId, number> {
  out.garden = 0; out.market = 0; out.works = 0; out.bells = 0;
  for (const site of plan.sites) {
    const zone = DISTRICT_ZONE[site.district];
    if (!zone) continue;
    const level = fit(Math.hypot(x - site.x, z - site.z), LANDMARK_ZONE.radius, LANDMARK_ZONE.radius - LANDMARK_ZONE.margin, 0, 1);
    if (level > out[zone]) out[zone] = level;
  }
  out.river = fit(riverAt(x, z, plan).distance, RIVER_ZONE.from, plan.river.halfWidth + RIVER_ZONE.bank, 0, 1);
  out.sea = fit(Math.hypot(x, z), SEA_ZONE.from, SEA_ZONE.shore, 0, 1);
  return out;
}

/** What is underfoot at (x, z): a bridge's deck, a garden's lawn, or the town's stone. */
export function groundAt(x: number, z: number, plan: LondonPlan): GroundKind {
  for (const bridge of plan.bridges) {
    const dx = x - bridge.x, dz = z - bridge.z;
    const cos = Math.cos(bridge.rotation), sin = Math.sin(bridge.rotation);
    // The bridge's long axis is its local X (londonPlan.ts bridgeEnd).
    if (Math.abs(dx * cos - dz * sin) <= bridge.length / 2 && Math.abs(dx * sin + dz * cos) <= bridge.width / 2 + 1) return "deck";
  }
  for (const square of plan.squares) {
    if (!LAWNS.has(square.id)) continue;
    const dx = x - square.x, dz = z - square.z;
    const cos = Math.cos(square.rotation), sin = Math.sin(square.rotation);
    if (Math.abs(dx * cos - dz * sin) <= square.width / 2 && Math.abs(dx * sin + dz * cos) <= square.depth / 2) return "grass";
  }
  return "stone";
}

/**
 * How many feet came down between two readings of the stride (the left leg's cycle in [0, 1); a foot lands at 0 and
 * at 0.5). A reading that went backwards or leapt half a cycle is a reset or a teleport, not a step.
 */
export function footfalls(previous: number, phase: number): number {
  if (!Number.isFinite(previous) || !Number.isFinite(phase)) return 0;
  const advance = (((phase - previous) % 1) + 1) % 1;
  if (advance === 0 || advance > 0.5) return 0;
  return Math.floor((previous + advance) * 2) - Math.floor(previous * 2);
}

/** A source at (sx, sz) as the listener hears it: full within `ref`, silent from `max`, panned by which side it is on. */
export function hear(listener: Pick<Listener, "x" | "z" | "rightX" | "rightZ">, sx: number, sz: number, ref: number, max: number, out: Heard = { gain: 0, pan: 0 }): Heard {
  const dx = sx - listener.x, dz = sz - listener.z;
  const distance = Math.hypot(dx, dz);
  out.gain = fit(distance, ref, max, 1, 0);
  // Straight ahead and right on top of the listener are both the middle; never hard to one side.
  out.pan = distance < 1e-6 ? 0 : Math.max(-1, Math.min(1, (dx * listener.rightX + dz * listener.rightZ) / Math.max(distance, ref))) * 0.8;
  return out;
}

/** Music sits further back while walking, where the streets have their own sound. */
const MUSIC_LEVEL: Readonly<Record<SoundMode, number>> = { title: 1, explore: 0.8, play: 0.55 };
/** From high above, a place's bed thins to this much of itself. */
const ZONE_FROM_ABOVE = 0.3;
/** From high above, the sea is heard at least this much wherever the camera looks, and the air this much more. */
const SEA_FROM_ABOVE = 0.55;
const AIR = { street: 0.7, above: 1 } as const;

/** One frame's levels for a listener on the island with this plan. */
export function mixFor(listener: Listener, plan: LondonPlan, out: SoundMix = { sea: 0, river: 0, garden: 0, market: 0, works: 0, bells: 0, air: 0, music: 0, band: { gain: 0, pan: 0 } }): SoundMix {
  const closeness = Math.min(1, Math.max(0, listener.closeness));
  zoneLevels(listener.x, listener.z, plan, out);
  const near = ZONE_FROM_ABOVE + (1 - ZONE_FROM_ABOVE) * closeness;
  out.river *= near; out.garden *= near; out.market *= near; out.works *= near; out.bells *= near;
  out.sea = Math.max(out.sea * near, (1 - closeness) * SEA_FROM_ABOVE);
  out.air = AIR.street + (AIR.above - AIR.street) * (1 - closeness);
  out.music = MUSIC_LEVEL[listener.mode];
  const site = plan.sites.find((item) => item.district === BANDSTAND.district);
  if (site) {
    hear(listener, site.x, site.z, BANDSTAND.ref, BANDSTAND.max, out.band);
    out.band.gain *= closeness;
  } else { out.band.gain = 0; out.band.pan = 0; }
  return out;
}
