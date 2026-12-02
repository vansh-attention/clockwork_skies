import * as THREE from "three";
import { FOG_NEAR, GROUND_LIGHT, londonGrade, SKY_LIGHT } from "./atmosphere";
import { SKY_COLORS, type SkyColors } from "./sky";

/**
 * The day's light, as data: the three times of day the island can be shown in.
 *
 * The errands take one day, and the light moves on with the chapters. Nothing here touches the scene. Each time of
 * day is a plain set of values the scene copies into things it already has (the shared sun direction, the fog and
 * fill-light uniforms, the sky's colours, a colour table baked from `grade`), so a change of light needs no new
 * shader and is made only while a chapter card covers the whole screen.
 *
 * - Morning is today's look, and is made of today's own exports (the same objects, the same grade function), so the
 *   default island cannot drift from what the calibration tests pin (atmosphere.test.ts).
 * - Afternoon: the sun has come round to the south-west and stands higher. Shorter shadows, a slightly deeper sky,
 *   paler cloud and a faint warmth in the lights.
 * - Golden hour: a low sun from the west-south-west, cream and peach cloud over a pale gold horizon. The lights go
 *   warm and the shade keeps its teal, which is what lets the warmth be seen.
 *
 * Axes are the island's: +Y up, north -Z, east +X.
 */

export const DAY_PARTS = ["morning", "afternoon", "golden"] as const;
export type DayPart = typeof DAY_PARTS[number];

/** Toward the sun, in world space. It need not be unit length: the shader and the shadow fit both normalise it. */
export type SunDirection = Readonly<{ x: number; y: number; z: number }>;

/** A finishing grade on display (sRGB, 0..1) colours, as londonGrade is: what createGradeLut bakes into a table. */
export type Grade = (r: number, g: number, b: number) => [number, number, number];

export type TimeOfDay = Readonly<{
  sun: SunDirection;
  /**
   * The sky's colours (see Sky.setColors). `horizon` is also the far fog's colour, as it is today, so that distant
   * islands melt into the sky whatever the hour.
   */
  sky: SkyColors;
  /** The near haze (as atmosphere.ts FOG_NEAR). */
  fogNear: string;
  /** Fill light from the open sky and from the ground, in linear RGB (as atmosphere.ts SKY_LIGHT and GROUND_LIGHT). */
  skyLight: THREE.Color;
  groundLight: THREE.Color;
  grade: Grade;
}>;

/** The mid-morning sun the island has always had: from the south-east, 37° up, for long graphic shadows. */
export const SUN_MORNING: SunDirection = Object.freeze({ x: 0.52, y: 0.6, z: 0.6 });

/**
 * No sun stands lower than this many degrees above the horizon. Lower, and the shadow map is seen so nearly edge-on
 * that its bias lifts shadows off the walker's feet.
 */
export const LOWEST_SUN = 28;

/** How high a sun stands above the horizon, in degrees. */
export function sunElevation(sun: SunDirection): number {
  return THREE.MathUtils.radToDeg(Math.atan2(sun.y, Math.hypot(sun.x, sun.z)));
}

const smooth = (edge0: number, edge1: number, x: number) => {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * The London grade with the lights warmed, for later in the day.
 *
 * A grade sees a colour, not whether the sun is on it, so light and shade are told apart by luminance, measured on
 * the London grade's own result (the look underneath is untouched):
 * - `lights` is added in full from a luminance of 0.9 (white stucco in the sun) and fades smoothly to nothing at 0.6,
 *   where the London grade's own shade tint ends. The palest walls in shade sit near 0.65 and sunlit paving near 0.84,
 *   so the sunlit side of a pale wall goes warm while its shaded side, and everything darker, is the London grade
 *   exactly: the shade stays teal, which is what lets the warmth be seen.
 * - `reds` is added to the red of red things (the hues the London grade keeps the punch of: pillar boxes, buses,
 *   brick a little) where they stand in the light, so they glow as the sun goes down. Strong reds are dark by
 *   luminance (pillar-box red sits near 0.35 in the sun and 0.2 in shade), so this has a ramp of its own between a
 *   quarter and 0.36; it also fades out toward grey, where a hue means nothing.
 * Every weight is a smooth ramp, so the table has no steps in it; the result is clamped to 0..1.
 */
function warmed(lights: readonly [number, number, number], reds = 0): Grade {
  return (r, g, b) => {
    const [R, G, B] = londonGrade(r, g, b);
    const luma = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    const light = smooth(0.6, 0.9, luma);
    let lift = 0;
    const max = Math.max(R, G, B), min = Math.min(R, G, B);
    const delta = max - min;
    if (reds !== 0 && delta > 1e-6) {
      let hue: number;
      if (max === R) hue = ((G - B) / delta + 6) % 6;
      else if (max === G) hue = (B - R) / delta + 2;
      else hue = (R - G) / delta + 4;
      hue /= 6;
      const red = Math.max(smooth(0.06, 0.0, hue), smooth(0.92, 1, hue));
      lift = reds * red * smooth(0.04, 0.3, delta) * smooth(0.25, 0.36, luma);
    }
    const clamp = (v: number) => THREE.MathUtils.clamp(v, 0, 1);
    return [clamp(R + light * lights[0] + lift), clamp(G + light * lights[1]), clamp(B + light * lights[2])];
  };
}

export const TIMES_OF_DAY: Record<DayPart, TimeOfDay> = {
  morning: {
    sun: SUN_MORNING,
    sky: SKY_COLORS,
    fogNear: FOG_NEAR,
    skyLight: SKY_LIGHT,
    groundLight: GROUND_LIGHT,
    grade: londonGrade,
  },
  afternoon: {
    // From the south-west, 46° up: the day's shortest shadows.
    sun: Object.freeze({ x: -0.42, y: 0.72, z: 0.55 }),
    sky: {
      zenith: "#5fb7b9",
      horizon: "#a6dccb",
      below: "#8cc3c2",
      cloudLight: "#c9ead8",
      cloudShade: "#b4dfd0",
      // The dust catches a little more of the sun's yellow than in the morning.
      speck: "#f8f0d9",
    },
    fogNear: "#a9bfb3",
    // A step from the morning's toward the evening's: the sky's fill a shade less blue, the ground's a shade warmer.
    skyLight: new THREE.Color(0.0031, 0.0098, 0.0185),
    groundLight: new THREE.Color(0.0041, 0.0035, 0.0029),
    grade: warmed([0.012, 0, -0.01]),
  },
  golden: {
    // From the west-south-west, 28° up: as low as the shadows allow (LOWEST_SUN).
    sun: Object.freeze({ x: -0.74, y: 0.47, z: 0.48 }),
    sky: {
      zenith: "#6fb9ae",
      horizon: "#d9dcc0",
      below: "#a9cdbb",
      cloudLight: "#f3e2c0",
      cloudShade: "#e6c3a2",
      // Gold motes in the low light.
      speck: "#fbe7c0",
    },
    fogNear: "#b5bfa9",
    // The sky has gone greener, so its fill leans from blue toward teal (and the shade with it); the sunlit ground
    // throws a warmer light back up. Both are kept near the morning's strength, so the shade is no deeper or flatter.
    skyLight: new THREE.Color(0.0032, 0.0104, 0.0175),
    groundLight: new THREE.Color(0.0048, 0.0037, 0.0026),
    grade: warmed([0.035, 0.012, -0.03], 0.04),
  },
};

/** The light each chapter of the day is played in: the evening and the flight out are both golden hour. */
export function dayPartFor(chapter: "morning" | "afternoon" | "evening" | "finale"): DayPart {
  if (chapter === "morning") return "morning";
  if (chapter === "afternoon") return "afternoon";
  return "golden";
}
