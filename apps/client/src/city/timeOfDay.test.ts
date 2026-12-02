import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { createGradeLut } from "@clockwork/render";
import { CHAPTERS } from "../errands/types";
import { FOG_NEAR, GROUND_LIGHT, londonGrade, SKY_LIGHT } from "./atmosphere";
import { Palette, type SwatchKey } from "./kit";
import { SKY_COLORS, Sky } from "./sky";
import { DAY_PARTS, dayPartFor, LOWEST_SUN, SUN_MORNING, sunElevation, TIMES_OF_DAY, type DayPart, type TimeOfDay } from "./timeOfDay";

// The day's three lights. The morning must be today's look to the last value; the two later ones must warm the
// lights without touching the teal shade the calibration (atmosphere.test.ts) is built on.

const luminance = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Hue (degrees), saturation and value of a display colour. */
function hsv([r, g, b]: readonly [number, number, number]): { h: number; s: number; v: number } {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 1e-9) h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: max ? d / max : 0, v: max };
}

/** A colour given as hex, as display (sRGB) levels 0..1. */
const display = (hex: string): [number, number, number] => {
  const c = new THREE.Color(hex).convertLinearToSRGB();
  return [c.r, c.g, c.b];
};

/**
 * A swatch as the town's materials hand it to the grade at a time of day, lit or in shade, facing up (road, pavement)
 * or sideways (walls): its shading colour plus that hour's sky and ground fill, in display colour (distance haze aside).
 */
function surface(time: TimeOfDay, key: SwatchKey, shade: boolean, up: boolean): [number, number, number] {
  const material = new Palette().get(key);
  const linear = (shade ? material.uniforms.uShadow!.value : material.uniforms.uColor!.value).clone() as THREE.Color;
  material.dispose();
  linear.add(up ? time.skyLight : time.groundLight.clone().lerp(time.skyLight, 0.5)).convertLinearToSRGB();
  return [linear.r, linear.g, linear.b];
}

/** How that swatch shows on screen at that time of day: through that hour's grade. */
const shown = (time: TimeOfDay, key: SwatchKey, shade: boolean, up: boolean) => time.grade(...surface(time, key, shade, up));

const LATER = ["afternoon", "golden"] as const satisfies readonly DayPart[];
/** What each later grade adds to full light, and to the red of lit reds. */
const WARMTH = { afternoon: { lights: [0.012, 0, -0.01], reds: 0 }, golden: { lights: [0.035, 0.012, -0.03], reds: 0.04 } } as const;

describe("the times of day", () => {
  it("makes the morning out of today's own exports, so the default look cannot drift", () => {
    const morning = TIMES_OF_DAY.morning;
    expect(morning.sky).toBe(SKY_COLORS);
    expect(morning.fogNear).toBe(FOG_NEAR);
    expect(morning.skyLight).toBe(SKY_LIGHT);
    expect(morning.groundLight).toBe(GROUND_LIGHT);
    expect(morning.grade).toBe(londonGrade);
    expect(morning.sun).toBe(SUN_MORNING);
    // The direction CityScene has always given the shared sun uniform.
    expect(SUN_MORNING).toEqual({ x: 0.52, y: 0.6, z: 0.6 });
    expect(new THREE.Vector3().copy(SUN_MORNING).toArray()).toEqual(new THREE.Vector3(0.52, 0.6, 0.6).toArray());
    expect(Object.keys(TIMES_OF_DAY)).toEqual([...DAY_PARTS]);
  });

  it("holds the plan's afternoon and golden hour: sun, sky, cloud and both fogs", () => {
    const { afternoon, golden } = TIMES_OF_DAY;
    expect(afternoon.sun).toEqual({ x: -0.42, y: 0.72, z: 0.55 });
    expect(afternoon.sky).toMatchObject({ zenith: "#5fb7b9", below: "#8cc3c2", cloudLight: "#c9ead8", cloudShade: "#b4dfd0", horizon: "#a6dccb" });
    expect(afternoon.fogNear).toBe("#a9bfb3");
    expect(golden.sun).toEqual({ x: -0.74, y: 0.47, z: 0.48 });
    expect(golden.sky).toMatchObject({ zenith: "#6fb9ae", below: "#a9cdbb", cloudLight: "#f3e2c0", cloudShade: "#e6c3a2", horizon: "#d9dcc0" });
    expect(golden.fogNear).toBe("#b5bfa9");
    // Every hour has every colour the morning has, written as the morning's are.
    for (const part of DAY_PARTS) {
      const time = TIMES_OF_DAY[part];
      expect(Object.keys(time.sky).sort(), part).toEqual(Object.keys(SKY_COLORS).sort());
      for (const hex of [...Object.values(time.sky), time.fogNear]) expect(hex, part).toMatch(/^#[0-9a-f]{6}$/);
      expect(time.skyLight, part).toBeInstanceOf(THREE.Color);
      expect(time.groundLight, part).toBeInstanceOf(THREE.Color);
    }
  });

  it("stands the sun 46° up in the afternoon and 28° at golden hour, and never lower than the shadows allow", () => {
    expect(sunElevation(SUN_MORNING)).toBeCloseTo(37.1, 1);
    expect(Math.abs(sunElevation(TIMES_OF_DAY.afternoon.sun) - 46)).toBeLessThan(1);
    expect(Math.abs(sunElevation(TIMES_OF_DAY.golden.sun) - 28)).toBeLessThan(1);
    expect(LOWEST_SUN).toBe(28);
    for (const part of DAY_PARTS) expect(sunElevation(TIMES_OF_DAY[part].sun), part).toBeGreaterThanOrEqual(LOWEST_SUN);
    // The sun crosses from the south-east in the morning to the west-south-west by evening (east is +X, south +Z).
    expect(SUN_MORNING.x).toBeGreaterThan(0);
    expect(TIMES_OF_DAY.afternoon.sun.x).toBeLessThan(0);
    expect(TIMES_OF_DAY.golden.sun.x).toBeLessThan(TIMES_OF_DAY.afternoon.sun.x);
    for (const part of DAY_PARTS) expect(TIMES_OF_DAY[part].sun.z, part).toBeGreaterThan(0);
  });

  it("keeps the fill lights near the morning's strength, the sky's cool and the ground's warm", () => {
    const strength = (c: THREE.Color) => luminance(c.r, c.g, c.b);
    for (const part of LATER) {
      const { skyLight, groundLight } = TIMES_OF_DAY[part];
      expect(skyLight, part).not.toBe(SKY_LIGHT);
      expect(groundLight, part).not.toBe(GROUND_LIGHT);
      expect(Math.abs(strength(skyLight) / strength(SKY_LIGHT) - 1), part).toBeLessThan(0.1);
      expect(Math.abs(strength(groundLight) / strength(GROUND_LIGHT) - 1), part).toBeLessThan(0.15);
      expect(skyLight.b, part).toBeGreaterThan(skyLight.g);
      expect(skyLight.g, part).toBeGreaterThan(skyLight.r);
      expect(groundLight.r, part).toBeGreaterThan(groundLight.g);
      expect(groundLight.g, part).toBeGreaterThan(groundLight.b);
    }
    // Each step of the day is a step the same way: less blue from above, more red from below.
    expect(TIMES_OF_DAY.afternoon.skyLight.b).toBeLessThan(SKY_LIGHT.b);
    expect(TIMES_OF_DAY.golden.skyLight.b).toBeLessThan(TIMES_OF_DAY.afternoon.skyLight.b);
    expect(TIMES_OF_DAY.afternoon.groundLight.r).toBeGreaterThan(GROUND_LIGHT.r);
    expect(TIMES_OF_DAY.golden.groundLight.r).toBeGreaterThan(TIMES_OF_DAY.afternoon.groundLight.r);
  });

  it("answers each chapter with its light: the evening and the finale are both golden hour", () => {
    expect(dayPartFor("morning")).toBe("morning");
    expect(dayPartFor("afternoon")).toBe("afternoon");
    expect(dayPartFor("evening")).toBe("golden");
    expect(dayPartFor("finale")).toBe("golden");
    // Every chapter the errands have is answered.
    for (const chapter of CHAPTERS) expect(TIMES_OF_DAY[dayPartFor(chapter)], chapter).toBeDefined();
  });
});

describe("the later grades", () => {
  const GRID = 20;
  const grid: [number, number, number][] = [];
  for (let r = 0; r <= GRID; r += 1) for (let g = 0; g <= GRID; g += 1) for (let b = 0; b <= GRID; b += 1) grid.push([r / GRID, g / GRID, b / GRID]);

  it("keep every colour inside 0..1", () => {
    for (const part of LATER) {
      const grade = TIMES_OF_DAY[part].grade;
      for (const [r, g, b] of grid) {
        for (const value of grade(r, g, b)) {
          expect(Number.isFinite(value) && value >= 0 && value <= 1, `${part} ${r} ${g} ${b} -> ${value}`).toBe(true);
        }
      }
    }
  });

  it("leave the shade to the London grade: darker than a quarter luminance, nothing moves by more than 0.01", () => {
    for (const part of LATER) {
      const grade = TIMES_OF_DAY[part].grade;
      let dark = 0;
      let worst = 0;
      for (const [r, g, b] of grid) {
        const london = londonGrade(r, g, b);
        // Dark going in, or dark as London leaves it: either way it is shade.
        if (luminance(r, g, b) >= 0.25 && luminance(...london) >= 0.25) continue;
        dark += 1;
        const out = grade(r, g, b);
        for (let c = 0; c < 3; c += 1) worst = Math.max(worst, Math.abs(out[c]! - london[c]!));
      }
      expect(dark, part).toBeGreaterThan(1000);
      expect(worst, part).toBeLessThan(0.01);
    }
  });

  it("add nothing at all below London's own edge of the shade (0.6), but the glow of lit reds", () => {
    for (const part of LATER) {
      const grade = TIMES_OF_DAY[part].grade;
      const { reds } = WARMTH[part];
      let shade = 0;
      let glow = 0;
      for (const [r, g, b] of grid) {
        const london = londonGrade(r, g, b);
        if (luminance(...london) >= 0.6) continue;
        shade += 1;
        const out = grade(r, g, b);
        // Green and blue are London's to the last bit; red only ever rises, and by no more than the reds' lift.
        expect(out[1], `${part} ${r} ${g} ${b}`).toBe(london[1]);
        expect(out[2], `${part} ${r} ${g} ${b}`).toBe(london[2]);
        expect(out[0] - london[0], `${part} ${r} ${g} ${b}`).toBeGreaterThanOrEqual(0);
        glow = Math.max(glow, out[0] - london[0]);
      }
      expect(shade, part).toBeGreaterThan(3000);
      expect(glow, part).toBeLessThanOrEqual(reds + 1e-12);
      if (reds === 0) expect(glow, part).toBe(0);
      else expect(glow, part).toBeGreaterThan(reds * 0.5);
    }
  });

  it("warm white, and everything in full light, by the stated amounts", () => {
    for (const part of LATER) {
      const grade = TIMES_OF_DAY[part].grade;
      const { lights } = WARMTH[part];
      // A pale wall in the sun takes the whole of it.
      const pale = grade(0.92, 0.92, 0.92), paleLondon = londonGrade(0.92, 0.92, 0.92);
      for (let c = 0; c < 3; c += 1) expect(pale[c]! - paleLondon[c]!, `${part} pale ${c}`).toBeCloseTo(lights[c]!, 6);
      // White too, up to where red runs out of room at 1.
      const white = grade(1, 1, 1), whiteLondon = londonGrade(1, 1, 1);
      for (let c = 0; c < 3; c += 1) expect(Math.abs(white[c]! - whiteLondon[c]! - lights[c]!), `${part} white ${c}`).toBeLessThan(0.004);
      expect(white[0] - white[2], part).toBeGreaterThan(whiteLondon[0] - whiteLondon[2] + 0.02);
    }
    // Golden hour is the warmer of the two, on every pale grey in the light.
    for (const v of [0.7, 0.8, 0.9, 1]) {
      const afternoon = TIMES_OF_DAY.afternoon.grade(v, v, v), golden = TIMES_OF_DAY.golden.grade(v, v, v);
      expect(golden[0] - golden[2], `grey ${v}`).toBeGreaterThan(afternoon[0] - afternoon[2]);
    }
  });

  it("lift pillar-box red where the low sun is on it, and only there", () => {
    // The side of a pillar box ("copper" is the town's pillar-box red) in the evening's light, and in its shade.
    const lit = surface(TIMES_OF_DAY.golden, "copper", false, false);
    const shaded = surface(TIMES_OF_DAY.golden, "copper", true, false);
    const london = londonGrade(...lit);
    const golden = TIMES_OF_DAY.golden.grade(...lit);
    expect(golden[0] - london[0]).toBeGreaterThan(0.028);
    expect(golden[0] - london[0]).toBeLessThan(0.05);
    expect(Math.abs(golden[1] - london[1])).toBeLessThan(0.004);
    expect(Math.abs(golden[2] - london[2])).toBeLessThan(0.006);
    const inShade = TIMES_OF_DAY.golden.grade(...shaded), inShadeLondon = londonGrade(...shaded);
    for (let c = 0; c < 3; c += 1) expect(Math.abs(inShade[c]! - inShadeLondon[c]!), `shade ${c}`).toBeLessThan(0.004);
    // The afternoon has no lift for reds, and a grey as light as the red gets none at golden hour either.
    const afternoon = TIMES_OF_DAY.afternoon.grade(...lit);
    for (let c = 0; c < 3; c += 1) expect(Math.abs(afternoon[c]! - london[c]!), `afternoon ${c}`).toBeLessThan(0.004);
    const grey = luminance(...lit);
    expect(TIMES_OF_DAY.golden.grade(grey, grey, grey)[0] - londonGrade(grey, grey, grey)[0]).toBeLessThan(0.006);
  });

  it("are smooth: what they add to the London grade never jumps between neighbouring colours", () => {
    const LINES = 8;
    for (const part of LATER) {
      const grade = TIMES_OF_DAY[part].grade;
      let worst = 0;
      // Along each colour axis in 255 steps, for a spread of the other two channels.
      for (let axis = 0; axis < 3; axis += 1) for (let i = 0; i <= LINES; i += 1) for (let j = 0; j <= LINES; j += 1) {
        let previous: number[] | null = null;
        for (let step = 0; step <= 255; step += 1) {
          const colour = [i / LINES, j / LINES];
          colour.splice(axis, 0, step / 255);
          const [r, g, b] = colour as [number, number, number];
          const london = londonGrade(r, g, b);
          const added = grade(r, g, b).map((value, c) => value - london[c]!);
          if (previous) for (let c = 0; c < 3; c += 1) worst = Math.max(worst, Math.abs(added[c]! - previous[c]!));
          previous = added;
        }
      }
      // The whole of what golden hour adds is 0.075 at most; a step in the table would show as most of that at once.
      expect(worst, part).toBeLessThan(0.006);
    }
  });

  it("bake into colour tables of their own", () => {
    const morning = createGradeLut(TIMES_OF_DAY.morning.grade, 9);
    const today = createGradeLut(londonGrade, 9);
    expect(Array.from(morning.image.data as Uint8Array)).toEqual(Array.from(today.image.data as Uint8Array));
    for (const part of LATER) {
      const table = createGradeLut(TIMES_OF_DAY[part].grade, 9);
      expect(table.image.width, part).toBe(9);
      expect(Array.from(table.image.data as Uint8Array), part).not.toEqual(Array.from(today.image.data as Uint8Array));
      table.dispose();
    }
    morning.dispose();
    today.dispose();
  });
});

describe("the town through the day", () => {
  it("keeps the road teal at every hour, in the sun and in shade, as the morning has it", () => {
    for (const shade of [false, true]) {
      const morning = shown(TIMES_OF_DAY.morning, "road", shade, true);
      for (const part of DAY_PARTS) {
        const road = shown(TIMES_OF_DAY[part], "road", shade, true);
        const { h } = hsv(road);
        expect(h, `${part} shade ${shade}`).toBeGreaterThan(160);
        expect(h, `${part} shade ${shade}`).toBeLessThan(180);
        // Within two levels of 255 of the morning's road, fill lights and grade together.
        for (let c = 0; c < 3; c += 1) expect(Math.abs(road[c]! - morning[c]!), `${part} shade ${shade} ${c}`).toBeLessThan(2 / 255);
      }
    }
  });

  it("warms the pale things the sun is on, a little after noon and plainly by evening", () => {
    const warmth = (part: DayPart, key: SwatchKey, shade: boolean, up: boolean) => {
      const [r, , b] = shown(TIMES_OF_DAY[part], key, shade, up);
      return r - b;
    };
    for (const [key, up] of [["paving", true], ["wall0", false], ["stone", false], ["face", false]] as const) {
      const lit = DAY_PARTS.map((part) => warmth(part, key, false, up));
      expect(lit[1]! - lit[0]!, key).toBeGreaterThan(0.015);
      expect(lit[1]! - lit[0]!, key).toBeLessThan(0.03);
      expect(lit[2]! - lit[0]!, key).toBeGreaterThan(0.05);
      expect(lit[2]! - lit[0]!, key).toBeLessThan(0.075);
      // Their shaded sides stay cool: the warmth is in the light, and that contrast is the golden hour. (Only the
      // palest of them, "face", is light enough in shade to take any of it: about a quarter.)
      const shaded = DAY_PARTS.map((part) => warmth(part, key, true, up));
      expect(shaded[1]! - shaded[0]!, key).toBeLessThan(0.01);
      expect(shaded[2]! - shaded[0]!, key).toBeLessThan(0.025);
      expect(lit[2]! - shaded[2]!, key).toBeGreaterThan(0.04);
    }
    // White stucco in the evening sun has crossed from a green-grey toward cream; in shade it has not.
    expect(hsv(shown(TIMES_OF_DAY.morning, "wall0", false, false)).h).toBeGreaterThan(95);
    expect(hsv(shown(TIMES_OF_DAY.golden, "wall0", false, false)).h).toBeLessThan(80);
    expect(hsv(shown(TIMES_OF_DAY.golden, "wall0", true, false)).h).toBeGreaterThan(90);
  });

  it("keeps the sky turquoise overhead at every hour, and turns the evening's cloud and horizon to cream and gold", () => {
    for (const part of DAY_PARTS) {
      const time = TIMES_OF_DAY[part];
      const zenith = hsv(time.grade(...display(time.sky.zenith)));
      expect(zenith.h, part).toBeGreaterThan(160);
      expect(zenith.h, part).toBeLessThan(186);
      expect(zenith.s, part).toBeGreaterThan(0.3);
    }
    const golden = TIMES_OF_DAY.golden;
    for (const hex of [golden.sky.cloudLight, golden.sky.cloudShade, golden.sky.horizon]) {
      const { h } = hsv(golden.grade(...display(hex)));
      expect(h, hex).toBeGreaterThan(25);
      expect(h, hex).toBeLessThan(65);
    }
    // The afternoon's are still on the green side, only paler than the morning's.
    for (const key of ["cloudLight", "cloudShade", "horizon"] as const) {
      const afternoon = hsv(TIMES_OF_DAY.afternoon.grade(...display(TIMES_OF_DAY.afternoon.sky[key])));
      const morning = hsv(londonGrade(...display(SKY_COLORS[key])));
      expect(afternoon.h, key).toBeGreaterThan(130);
      expect(afternoon.h, key).toBeLessThan(175);
      expect(afternoon.s, key).toBeLessThan(morning.s);
    }
    // The dust is drawn over the finished picture, ungraded: it warms with the day and stays a pale mote.
    const dust = DAY_PARTS.map((part) => display(TIMES_OF_DAY[part].sky.speck));
    expect(dust[1]![0] - dust[1]![2]).toBeGreaterThan(dust[0]![0] - dust[0]![2]);
    expect(dust[2]![0] - dust[2]![2]).toBeGreaterThan(dust[1]![0] - dust[1]![2]);
    for (const speck of dust) expect(luminance(...speck)).toBeGreaterThan(0.8);
  });
});

describe("Sky.setColors", () => {
  const materialsOf = (sky: Sky) => ({
    dome: sky.dome.material as THREE.ShaderMaterial,
    specks: (sky.overlay.children[0] as THREE.Points).material as THREE.ShaderMaterial,
  });
  /** Every uniform of the dome and the dust, as plain values. */
  const uniformsOf = (sky: Sky) => {
    const plain = (material: THREE.ShaderMaterial) => Object.fromEntries(Object.entries(material.uniforms).map(([name, uniform]) => {
      const value: unknown = uniform.value;
      return [name, value instanceof THREE.Color || value instanceof THREE.Vector3 ? value.toArray() : value];
    }));
    const { dome, specks } = materialsOf(sky);
    return { dome: plain(dome), specks: plain(specks) };
  };
  const linear = (hex: string) => new THREE.Color(hex).toArray();

  it("given the morning's colours, leaves every uniform as a fresh sky has it", () => {
    const fresh = new Sky();
    const painted = new Sky();
    painted.setColors(SKY_COLORS);
    expect(uniformsOf(painted)).toEqual(uniformsOf(fresh));
    expect(Object.keys(uniformsOf(fresh).dome)).toEqual(["uZenith", "uBelow", "uCloudLight", "uCloudShade", "uTime"]);
    fresh.dispose();
    painted.dispose();
  });

  it("repaints the dome's four colours and the dust's in place, and can be put back", () => {
    const fresh = new Sky();
    const sky = new Sky();
    const { dome, specks } = materialsOf(sky);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(3, 4, 5);
    fresh.update(camera, 12, 1.25);
    sky.update(camera, 12, 1.25);
    const painted = () => [dome.uniforms.uZenith!, dome.uniforms.uBelow!, dome.uniforms.uCloudLight!, dome.uniforms.uCloudShade!, specks.uniforms.uColor!].map((uniform) => uniform.value as THREE.Color);
    const colours = painted();
    const versions = [dome.version, specks.version];
    const shaders = [dome.vertexShader, dome.fragmentShader, specks.vertexShader, specks.fragmentShader];

    const golden = TIMES_OF_DAY.golden.sky;
    sky.setColors(golden);
    const after = uniformsOf(sky);
    expect(after.dome).toEqual({
      uZenith: linear(golden.zenith), uBelow: linear(golden.below), uCloudLight: linear(golden.cloudLight), uCloudShade: linear(golden.cloudShade), uTime: 12,
    });
    expect(after.specks).toEqual({ ...uniformsOf(fresh).specks, uColor: linear(golden.speck) });
    // The same colour objects, the same uniforms, the same programs: nothing is rebuilt.
    painted().forEach((colour, i) => expect(colour, `colour ${i}`).toBe(colours[i]));
    expect([dome.version, specks.version]).toEqual(versions);
    expect([dome.vertexShader, dome.fragmentShader, specks.vertexShader, specks.fragmentShader]).toEqual(shaders);
    expect(Object.keys(dome.uniforms)).toEqual(Object.keys(materialsOf(fresh).dome.uniforms));
    expect(Object.keys(specks.uniforms)).toEqual(Object.keys(materialsOf(fresh).specks.uniforms));

    sky.setColors(TIMES_OF_DAY.afternoon.sky);
    expect(uniformsOf(sky).dome.uZenith).toEqual(linear("#5fb7b9"));
    sky.setColors(TIMES_OF_DAY.morning.sky);
    expect(uniformsOf(sky)).toEqual(uniformsOf(fresh));
    fresh.dispose();
    sky.dispose();
  });
});
