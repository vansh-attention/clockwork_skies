import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { DEPTH_PREPASS_LAYER } from "@clockwork/render";
import { buildAmbient } from "../city/ambient";
import { buildCity } from "../city/buildCity";
import { at, type MaterialSource } from "../city/kit";
import { createCityLayout } from "../city/layout";
import { nearestOnPolyline } from "../city/londonPlan";
import { createDust } from "../courier/dust";
import { createBeacon } from "../courier/models";
import { createMooredPlane, type PlaneStage } from "../courier/mooredPlane";
import { createHillTownWalkWorld } from "../courier/walkWorld";
import { createErrandProps, type ErrandProps, type PropView } from "./props";
import type { AnchorId, AnchorLookup, ErrandAnchor } from "./types";

// The island as it is really built, in the order the scene builds it: the town, its ambient life, then her dust. The
// props must add nothing to its palette and ask three for no shader it has not already made for one of these.
const layout = createCityLayout();
const city = buildCity(layout);
const plan = layout.plan!;
const paletteMaterials = (city.palette as unknown as { materials: Map<string, THREE.ShaderMaterial> }).materials;
/** The keys the town's own build made, before anything else asked the palette for one. */
const townKeys = new Set(paletteMaterials.keys());
const ambient = buildAmbient(city.palette, createHillTownWalkWorld(layout), layout);
const dust = createDust(city.palette);
/** Draws the game already makes with the town's shader: a plain mesh (city/ambient.ts buildPennants) and two instanced. */
const squarePennants = ambient.pennants;
const grass = ambient.grass;

// --- the river, the mooring and the places, read from the plan as the errands' own anchors read them ----------------

const WATER = -3;
const HALF_WIDTH = plan.river.halfWidth;
const line = plan.river.points;
const starts = [0];
for (let i = 1; i < line.length; i += 1) starts.push(starts[i - 1]! + Math.hypot(line[i]!.x - line[i - 1]!.x, line[i]!.z - line[i - 1]!.z));
const RIVER_LENGTH = starts[starts.length - 1]!;

/** The centre line `s` along the river from its western end, and the stream's direction there. */
function riverAt(s: number): { x: number; z: number; tx: number; tz: number } {
  let i = 1;
  while (i < line.length - 1 && starts[i]! < s) i += 1;
  const a = line[i - 1]!, b = line[i]!;
  const length = starts[i]! - starts[i - 1]!;
  const tx = (b.x - a.x) / length, tz = (b.z - a.z) / length;
  return { x: a.x + tx * (s - starts[i - 1]!), z: a.z + tz * (s - starts[i - 1]!), tx, tz };
}
/** How far along the river the centre line's nearest point to (x, z) lies, and how far from it (x, z) is. */
function onRiver(x: number, z: number): { arc: number; off: number } {
  const foot = nearestOnPolyline({ x, z }, line);
  return { arc: starts[foot.segment]! + foot.t * (starts[foot.segment + 1]! - starts[foot.segment]!), off: foot.distance };
}

const bridgeOf = (id: string) => plan.bridges.find((bridge) => bridge.id === id)!;
const BRIDGES = [bridgeOf("battersea-bridge"), bridgeOf("westminster-bridge"), bridgeOf("tower-bridge")];
/** The plane rides 18 down-river of Tower Bridge, nose to the sea (a flight yaw: 0 north, a quarter turn east). */
const moor = riverAt(onRiver(BRIDGES[2]!.x, BRIDGES[2]!.z).arc + 18);
const mooring = { x: moor.x, y: WATER + 1, z: moor.z, yaw: Math.atan2(moor.tx, -moor.tz) };
const forward = { x: Math.sin(mooring.yaw), z: -Math.cos(mooring.yaw) };
/** World to the plane's own frame at the water: nose -Z, starboard +X, heights above the water. */
const toPlane = at(mooring.x, WATER, mooring.z, -mooring.yaw).invert();
const inPlaneFrame = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(toPlane);

const PAGES: readonly { x: number; y: number; z: number }[] = [
  { x: -66.7, y: 0, z: -124.7 }, { x: -53.3, y: 0, z: -124.7 }, { x: -53.3, y: 0, z: -111.3 }, { x: -66.7, y: 0, z: -111.3 }, { x: -57.5, y: 0, z: -109 },
];
/** Eight 2.2-unit squares in a row from west to east across Little London Square, on its paving. */
const SQUARES = Array.from({ length: 8 }, (_, i) => ({ x: -7.7 + i * 2.2, y: 0.065, z: -4 }));

/** The places the props ask for. `quaySide`: the bank she boards from, 1 to the right of the stream (south), -1 north. */
function anchorsFor(quaySide: 1 | -1): AnchorLookup {
  const places = new Map<AnchorId, { x: number; y: number; z: number; stand?: { x: number; z: number } }>();
  PAGES.forEach((page, i) => places.set(`page-${i + 1}` as AnchorId, page));
  SQUARES.forEach((square, i) => places.set(`square-${i + 1}` as AnchorId, square));
  (["bridge-battersea", "bridge-westminster", "bridge-tower"] as const).forEach((id, i) => places.set(id, { x: BRIDGES[i]!.x, y: 0.2, z: BRIDGES[i]!.z }));
  const ashore = (beyond: number) => ({ x: moor.x - moor.tz * quaySide * (HALF_WIDTH + beyond), z: moor.z + moor.tx * quaySide * (HALF_WIDTH + beyond) });
  places.set("mooring", { ...ashore(0.6), y: 0.045, stand: ashore(1.3) });
  return (id) => {
    const place = places.get(id);
    if (!place) throw new RangeError(`the props asked for "${id}"`);
    const anchor: ErrandAnchor = { id, x: place.x, y: place.y, z: place.z, radius: 4, stand: place.stand ?? { x: place.x, z: place.z } };
    return anchor;
  };
}

const NOTHING: PropView = { marker: null, pages: null, chalk: null, boats: [null, null, null], pennants: 0, rings: false };
const ALL_PAGES = [true, true, true, true, true];
const NO_TICKS = [false, false, false, false, false, false, false, false];
const EVERYTHING: PropView = { marker: { x: 10, y: 6, z: -20 }, pages: ALL_PAGES, chalk: NO_TICKS, boats: [0, 0, 0], pennants: 9, rings: true };

function build(quaySide: 1 | -1 = -1, palette: MaterialSource = city.palette): ErrandProps {
  return createErrandProps({ palette, anchors: anchorsFor(quaySide), mooring, river: { line, water: WATER } });
}

const NAMES = ["Errand marker", "Waltz pages", "Hopscotch", "Paper boats", "Mooring pontoon", "Mooring pennants", "Wind rings"] as const;
type Name = typeof NAMES[number];
const named = (props: ErrandProps, name: Name) => props.group.getObjectByName(name) as THREE.Mesh;
const instanced = (props: ErrandProps, name: "Waltz pages" | "Paper boats" | "Wind rings") => props.group.getObjectByName(name) as THREE.InstancedMesh;
const meshesOf = (props: ErrandProps) => props.objects() as THREE.Mesh[];
const shown = (props: ErrandProps) => meshesOf(props).filter((mesh) => mesh.visible).map((mesh) => mesh.name).sort();
const trianglesIn = (geometry: THREE.BufferGeometry) => (geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3;

/** A geometry's corners, three to a triangle, whether or not it is indexed. */
function cornersOf(geometry: THREE.BufferGeometry): THREE.Vector3[] {
  const position = geometry.getAttribute("position");
  const count = geometry.index ? geometry.index.count : position.count;
  return Array.from({ length: count }, (_, i) => new THREE.Vector3().fromBufferAttribute(position, geometry.index ? geometry.index.getX(i) : i));
}

type Placed = { hidden: boolean; matrix: THREE.Matrix4; position: THREE.Vector3; yaw: number };
/** Where instance `index` is drawn. A hidden instance is scaled to nothing, as her dust's spent puffs are. */
function placed(mesh: THREE.InstancedMesh, index: number): Placed {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(index, matrix);
  const e = matrix.elements;
  const hidden = [0, 1, 2, 4, 5, 6, 8, 9, 10].every((i) => e[i] === 0);
  const position = new THREE.Vector3(), rotation = new THREE.Quaternion(), scale = new THREE.Vector3();
  if (!hidden) matrix.decompose(position, rotation, scale);
  return { hidden, matrix, position, yaw: hidden ? 0 : new THREE.Euler().setFromQuaternion(rotation, "YXZ").y };
}

function textHash(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return `${text.length}:${(hash >>> 0).toString(16)}`;
}

/**
 * What three's program cache keys a draw on, as far as a mesh, its geometry or its material can change it (three
 * 0.186 WebGLPrograms.js, getParameters and getProgramCacheKey): the shader's text and defines, the material's
 * switches, the kind of object, and which optional attributes the geometry carries. Which material object asks is not
 * part of the key: two draws with the same signature, under the same lights and renderer, share one compiled program.
 */
function programSignature(mesh: THREE.Mesh): Record<string, unknown> {
  const material = mesh.material as THREE.ShaderMaterial;
  const attributes = mesh.geometry.attributes;
  return {
    type: material.type, vertexShader: textHash(material.vertexShader), fragmentShader: textHash(material.fragmentShader),
    defines: { ...material.defines }, glslVersion: material.glslVersion, cacheKey: textHash(material.customProgramCacheKey()),
    side: material.side, transparent: material.transparent, blending: material.blending, alphaTest: material.alphaTest,
    alphaHash: material.alphaHash, alphaToCoverage: material.alphaToCoverage, premultipliedAlpha: material.premultipliedAlpha,
    vertexColors: material.vertexColors, fog: material.fog, lights: material.lights, clipping: material.clipping,
    toneMapped: material.toneMapped, dithering: material.dithering, flatShading: (material as { flatShading?: boolean }).flatShading === true,
    extensions: { ...material.extensions }, index0AttributeName: material.index0AttributeName,
    instanced: mesh instanceof THREE.InstancedMesh, batched: mesh instanceof THREE.BatchedMesh, skinned: mesh instanceof THREE.SkinnedMesh,
    instanceColor: mesh instanceof THREE.InstancedMesh && mesh.instanceColor !== null,
    instanceMorph: mesh instanceof THREE.InstancedMesh && mesh.morphTexture !== null,
    position: !!attributes.position, normal: !!attributes.normal, tangent: !!attributes.tangent, color: !!attributes.color,
    uv1: !!attributes.uv1, uv2: !!attributes.uv2, uv3: !!attributes.uv3, morphs: Object.keys(mesh.geometry.morphAttributes).length,
  };
}

/** A palette that hands out the town's own materials and remembers what it was asked for. */
function recordingPalette() {
  const asked: string[] = [];
  const handed = new Set<THREE.Material>();
  const palette: MaterialSource = {
    get: (key) => {
      asked.push(key);
      const material = city.palette.get(key);
      handed.add(material);
      return material;
    },
  };
  return { palette, asked, handed };
}

/** Put the props through everything they can show, rebuild and move. */
function exercise(props: ErrandProps): void {
  props.sync(EVERYTHING);
  props.update(1.3, false);
  props.sync({ ...EVERYTHING, chalk: [true, false, true, false, false, false, false, true], pennants: 4, pages: [true, false, true, false, true], boats: [0, null, 1] });
  props.update(2.9, false);
  props.update(3.1, true);
  props.sync(NOTHING);
  props.sync(EVERYTHING);
  props.update(40, false);
}

/** How the town left one of its materials: anything three would recompile it for, or draw it differently by. */
const stateOf = (material: THREE.ShaderMaterial) => JSON.stringify({
  defines: material.defines, side: material.side, transparent: material.transparent, vertexColors: material.vertexColors, blending: material.blending,
  depthWrite: material.depthWrite, depthTest: material.depthTest, version: material.version, uniforms: Object.keys(material.uniforms).length,
});

describe("what the game already draws", () => {
  it("draws the town's shader on a plain mesh (the square pennants, casting) and on instanced ones (grass, dust), which cast nothing", () => {
    expect(squarePennants).toBeInstanceOf(THREE.Mesh);
    expect(squarePennants).not.toBeInstanceOf(THREE.InstancedMesh);
    expect(squarePennants.material).toBe(city.palette.get("copper"));
    expect(squarePennants.castShadow).toBe(true);
    expect(grass).toBeInstanceOf(THREE.InstancedMesh);
    expect(grass.castShadow).toBe(false);
    expect(dust.mesh).toBeInstanceOf(THREE.InstancedMesh);
    expect(dust.mesh.castShadow).toBe(false);
    // One program serves both instanced draws though their materials differ: the key has no material in it.
    expect(grass.material).not.toBe(dust.mesh.material);
    expect(programSignature(grass)).toEqual(programSignature(dust.mesh));
    expect(programSignature(grass)).not.toEqual(programSignature(squarePennants));
    // The old task beacon is brass on plain meshes (courier/models.ts createBeacon).
    const beacon = createBeacon(city.palette);
    beacon.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      expect(object.material).toBe(city.palette.get("brass"));
      expect(programSignature(object)).toEqual(programSignature(squarePennants));
      object.geometry.dispose();
    });
  });
});

describe("the errands' props", () => {
  it("is a group named Errands holding seven meshes, only the pontoon showing until a view asks", () => {
    const props = build();
    expect(props.group.name).toBe("Errands");
    expect(meshesOf(props).map((mesh) => mesh.name)).toEqual([...NAMES]);
    for (const mesh of meshesOf(props)) {
      expect(mesh).toBeInstanceOf(THREE.Mesh);
      expect(mesh.parent).toBe(props.group);
    }
    expect(props.group.children).toHaveLength(NAMES.length);
    expect(shown(props)).toEqual(["Mooring pontoon"]);
    // The list is the caller's to keep: a fresh one each time.
    expect(props.objects()).not.toBe(props.objects());
    props.objects().length = 0;
    expect(props.objects()).toHaveLength(NAMES.length);
    props.dispose();
  });

  it("shows exactly what a view asks for, and hides it again", () => {
    const props = build();
    props.sync(EVERYTHING);
    expect(shown(props)).toEqual([...NAMES].sort());
    props.sync(NOTHING);
    expect(shown(props)).toEqual(["Mooring pontoon"]);
    const one: Record<string, PropView> = {
      "Errand marker": { ...NOTHING, marker: { x: 1, y: 2, z: 3 } },
      "Waltz pages": { ...NOTHING, pages: [false, false, true, false, false] },
      "Hopscotch": { ...NOTHING, chalk: NO_TICKS },
      "Paper boats": { ...NOTHING, boats: [null, 5, null] },
      "Mooring pennants": { ...NOTHING, pennants: 1 },
      "Wind rings": { ...NOTHING, rings: true },
    };
    for (const [name, view] of Object.entries(one)) {
      props.sync(view);
      expect(shown(props), name).toEqual(["Mooring pontoon", name].sort());
    }
    // Pages all gathered, or a short list, are as good as none.
    props.sync({ ...NOTHING, pages: [false, false, false, false, false], boats: [] });
    expect(shown(props)).toEqual(["Mooring pontoon"]);
    props.dispose();
  });

  it("wears only materials the town's own build had made, and adds none to the palette", () => {
    const before = paletteMaterials.size;
    const { palette, asked, handed } = recordingPalette();
    const props = build(-1, palette);
    exercise(props);
    expect([...new Set(asked)].sort()).toEqual(["brass", "copper", "face", "leather", "paint"]);
    for (const key of asked) expect(townKeys.has(key), key).toBe(true);
    const worn: Record<Name, string> = {
      "Errand marker": "brass", "Waltz pages": "face", "Hopscotch": "paint", "Paper boats": "face",
      "Mooring pontoon": "leather", "Mooring pennants": "copper", "Wind rings": "brass",
    };
    for (const mesh of meshesOf(props)) {
      expect(Array.isArray(mesh.material)).toBe(false);
      expect(mesh.material, mesh.name).toBe(city.palette.get(worn[mesh.name as Name] as "brass"));
      expect(handed.has(mesh.material as THREE.Material)).toBe(true);
    }
    props.dispose();
    expect(paletteMaterials.size).toBe(before);
  });

  it("leaves the town's materials as the town made them: one-sided, opaque, no vertex colours, nothing to recompile", () => {
    const before = new Map([...paletteMaterials].map(([key, material]) => [key, stateOf(material)]));
    const props = build();
    exercise(props);
    for (const mesh of meshesOf(props)) {
      const material = mesh.material as THREE.ShaderMaterial;
      expect(material.side).toBe(THREE.FrontSide);
      expect(material.transparent).toBe(false);
      expect(material.vertexColors).toBe(false);
    }
    for (const [key, material] of paletteMaterials) expect(stateOf(material), key).toBe(before.get(key));
    props.dispose();
    for (const [key, material] of paletteMaterials) expect(stateOf(material), key).toBe(before.get(key));
  });

  it("asks three for no new program: plain meshes are drawn as the square pennants are, instanced ones as the grass and her dust", () => {
    const props = build();
    const plain = programSignature(squarePennants);
    const many = programSignature(grass);
    const check = (when: string) => {
      for (const mesh of meshesOf(props)) {
        const isInstanced = mesh instanceof THREE.InstancedMesh;
        expect(programSignature(mesh), `${mesh.name} ${when}`).toEqual(isInstanced ? many : plain);
        // Position, normal and uv, as every illustrated surface carries; only the pennants add the wind's sway.
        expect(Object.keys(mesh.geometry.attributes).sort(), mesh.name).toEqual(mesh.name === "Mooring pennants" ? ["normal", "position", "sway", "uv"] : ["normal", "position", "uv"]);
        if (isInstanced) {
          // An instance colour would be a program of its own.
          expect(mesh.instanceColor, mesh.name).toBeNull();
          expect(mesh.morphTexture, mesh.name).toBeNull();
        }
      }
    };
    check("when made");
    props.sync(EVERYTHING);
    props.update(2, false);
    check("when all is shown");
    props.sync({ ...EVERYTHING, chalk: [true, true, false, false, false, false, false, true], pennants: 3, pages: [true, false, false, false, true], boats: [0, null, 1.5] });
    props.update(7, true);
    check("after its rebuilds");
    expect(meshesOf(props).filter((mesh) => mesh instanceof THREE.InstancedMesh).map((mesh) => mesh.name)).toEqual(["Waltz pages", "Paper boats", "Wind rings"]);
    props.dispose();
  });

  it("keeps out of the depth prepass, casts no shadow, and leaves culling on, with bounds set by hand on the instanced meshes", () => {
    const props = build();
    exercise(props);
    props.group.traverse((object) => {
      expect(object.layers.isEnabled(DEPTH_PREPASS_LAYER), object.name).toBe(false);
      expect(object.layers.mask).toBe(1);
      expect(object.frustumCulled).toBe(true);
      expect(object.castShadow, object.name).toBe(false);
    });
    // The two guides (marker, rings) take no shadow, so they keep their brass in any alley; the rest lie in the world.
    expect(Object.fromEntries(meshesOf(props).map((mesh) => [mesh.name, mesh.receiveShadow]))).toEqual({
      "Errand marker": false, "Waltz pages": true, "Hopscotch": true, "Paper boats": true, "Mooring pontoon": true, "Mooring pennants": true, "Wind rings": false,
    });
    for (const name of ["Waltz pages", "Paper boats", "Wind rings"] as const) {
      const mesh = instanced(props, name);
      // three would otherwise work the bounds out once from whatever the instances were then, hidden ones and all.
      expect(mesh.boundingSphere, name).toBeInstanceOf(THREE.Sphere);
      for (let i = 0; i < mesh.count; i += 1) {
        const instance = placed(mesh, i);
        if (!instance.hidden) expect(mesh.boundingSphere!.distanceToPoint(instance.position), `${name} ${i}`).toBeLessThanOrEqual(0);
      }
    }
    props.dispose();
  });

  it("does nothing a second time for a view that has not changed", () => {
    const props = build();
    const view: PropView = { ...EVERYTHING, chalk: [true, false, false, true, false, false, false, false], pennants: 6, pages: [true, true, false, true, true], boats: [3, null, 4] };
    props.sync(view);
    props.update(5, false);
    const geometries = meshesOf(props).map((mesh) => mesh.geometry);
    let freed = 0;
    for (const geometry of geometries) geometry.addEventListener("dispose", () => { freed += 1; });
    const versions = () => (["Waltz pages", "Paper boats", "Wind rings"] as const).map((name) => instanced(props, name).instanceMatrix.version);
    const written = versions();
    const markerAt = named(props, "Errand marker").position.clone();
    // The very same view, and one that only says the same.
    props.sync(view);
    props.sync({ ...view, marker: { ...view.marker! }, pages: [...view.pages!], chalk: [...view.chalk!], boats: [...view.boats] });
    expect(meshesOf(props).map((mesh) => mesh.geometry)).toEqual(geometries);
    meshesOf(props).forEach((mesh, i) => expect(mesh.geometry, mesh.name).toBe(geometries[i]));
    expect(freed).toBe(0);
    expect(versions()).toEqual(written);
    expect(named(props, "Errand marker").position.equals(markerAt)).toBe(true);
    // A change in one thing rebuilds that thing alone.
    props.sync({ ...view, pennants: 7 });
    expect(named(props, "Mooring pennants").geometry).not.toBe(geometries[5]);
    expect(named(props, "Hopscotch").geometry).toBe(geometries[2]);
    expect(freed).toBe(1);
    props.sync({ ...view, pennants: 7, chalk: [true, true, false, true, false, false, false, false] });
    expect(named(props, "Hopscotch").geometry).not.toBe(geometries[2]);
    expect(freed).toBe(2);
    // Hiding and showing again rebuilds nothing either.
    const now = meshesOf(props).map((mesh) => mesh.geometry);
    props.sync(NOTHING);
    props.sync({ ...view, pennants: 7, chalk: [true, true, false, true, false, false, false, false] });
    meshesOf(props).forEach((mesh, i) => expect(mesh.geometry, mesh.name).toBe(now[i]));
    expect(freed).toBe(2);
    props.dispose();
  });

  it("frees its geometries and never the palette's materials", () => {
    const props = build();
    exercise(props);
    const group = props.group;
    const meshes = meshesOf(props);
    const freed = new Set<unknown>();
    for (const mesh of meshes) {
      mesh.geometry.addEventListener("dispose", () => { freed.add(mesh.geometry); });
      // An instanced mesh also owns the buffer its placements live in.
      if (mesh instanceof THREE.InstancedMesh) (mesh as THREE.InstancedMesh).addEventListener("dispose", () => { freed.add(mesh); });
    }
    const townFreed: string[] = [];
    const listeners = [...paletteMaterials].map(([key, material]) => {
      const listener = () => { townFreed.push(key); };
      material.addEventListener("dispose", listener);
      return () => material.removeEventListener("dispose", listener);
    });
    props.dispose();
    for (const mesh of meshes) {
      expect(freed.has(mesh.geometry), mesh.name).toBe(true);
      if (mesh instanceof THREE.InstancedMesh) expect(freed.has(mesh), mesh.name).toBe(true);
    }
    expect(townFreed).toEqual([]);
    expect(group.children).toHaveLength(0);
    // Afterwards every call is harmless, and touches nothing.
    const left = () => JSON.stringify(meshes.map((mesh) => [mesh.visible, mesh.geometry.uuid, mesh.position.toArray(), mesh instanceof THREE.InstancedMesh ? mesh.instanceMatrix.version : 0]));
    const before = left();
    expect(() => { props.dispose(); props.sync(NOTHING); props.sync({ ...EVERYTHING, pennants: 2, chalk: [true] }); props.update(3, false); }).not.toThrow();
    expect(left()).toBe(before);
    expect(group.children).toHaveLength(0);
    expect(townFreed).toEqual([]);
    listeners.forEach((remove) => remove());
  });

  it("refuses a river with no length", () => {
    expect(() => createErrandProps({ palette: city.palette, anchors: anchorsFor(-1), mooring, river: { line: [{ x: 0, z: 0 }], water: WATER } })).toThrow(RangeError);
  });
});

describe("the marker", () => {
  it("is one mesh, a level ring with a small diamond over its middle, about a third the size of the old beacon", () => {
    const props = build();
    const marker = named(props, "Errand marker");
    const bounds = new THREE.Box3().setFromBufferAttribute(marker.geometry.getAttribute("position") as THREE.BufferAttribute);
    const beacon = new THREE.Box3().setFromObject(createBeacon(city.palette));
    const ratio = (bounds.max.x - bounds.min.x) / (beacon.max.x - beacon.min.x);
    expect(ratio).toBeGreaterThan(0.28);
    expect(ratio).toBeLessThan(0.4);
    // The diamond is eight faces over the middle, its long point aimed down at the place; the ring lies level round it.
    const corners = cornersOf(marker.geometry);
    const diamond = corners.filter((corner) => Math.hypot(corner.x, corner.z) < 0.5);
    const ring = corners.filter((corner) => Math.hypot(corner.x, corner.z) >= 0.5);
    expect(diamond.length).toBe(8 * 3);
    const heights = diamond.map((corner) => corner.y);
    expect(Math.min(...heights)).toBeGreaterThan(0);
    expect(Math.max(...heights)).toBeLessThan(1.2);
    for (const corner of ring) {
      expect(Math.hypot(corner.x, corner.z)).toBeGreaterThan(2);
      expect(Math.abs(corner.y)).toBeLessThan(0.2);
    }
    expect(bounds.min.y).toBeGreaterThan(-0.2);
    props.dispose();
  });

  it("hovers where the view says, bobbing and turning slowly, and is still with reduced motion", () => {
    const props = build();
    const marker = named(props, "Errand marker");
    props.sync({ ...NOTHING, marker: { x: 12, y: 7, z: -30 } });
    const heights = new Set<number>();
    let turned = 0;
    for (let time = 0; time < 8; time += 0.25) {
      props.update(time, false);
      expect(marker.position.x).toBe(12);
      expect(marker.position.z).toBe(-30);
      expect(Math.abs(marker.position.y - 7)).toBeLessThanOrEqual(0.2);
      heights.add(Math.round(marker.position.y * 1000));
      // Slowly: under a quarter of a turn a second.
      expect(marker.rotation.y - turned).toBeLessThan(Math.PI / 2 * 0.25 + 1e-9);
      expect(marker.rotation.y).toBeGreaterThanOrEqual(turned);
      turned = marker.rotation.y;
    }
    expect(heights.size).toBeGreaterThan(8);
    expect(turned).toBeGreaterThan(1);
    for (const time of [0, 1.7, 33]) {
      props.update(time, true);
      expect(marker.position.toArray()).toEqual([12, 7, -30]);
      expect(marker.rotation.y).toBe(0);
    }
    // It follows the view at once, between frames.
    props.sync({ ...NOTHING, marker: { x: -40, y: 9, z: 55 } });
    expect(marker.position.toArray()).toEqual([-40, 9, 55]);
    props.sync(NOTHING);
    expect(marker.visible).toBe(false);
    props.dispose();
  });
});

describe("the waltz pages", () => {
  it("is five sheets of two faces back to back", () => {
    const props = build();
    const pages = instanced(props, "Waltz pages");
    expect(pages.count).toBe(5);
    const corners = cornersOf(pages.geometry);
    const normal = pages.geometry.getAttribute("normal");
    const faces = { up: [] as string[], down: [] as string[] };
    for (let i = 0; i < corners.length; i += 3) {
      const key = [corners[i]!, corners[i + 1]!, corners[i + 2]!].map((corner) => corner.toArray().map((n) => n.toFixed(3)).join(",")).sort().join(" ");
      (normal.getY(i) > 0 ? faces.up : faces.down).push(key);
    }
    expect(faces.up).toHaveLength(4);
    // Every upper face has an under face on the same three corners.
    expect([...faces.down].sort()).toEqual([...faces.up].sort());
    props.dispose();
  });

  it("lays each page still to be gathered on its spot, its near edge on the grass, and hides the rest", () => {
    const props = build();
    const pages = instanced(props, "Waltz pages");
    const lying = [true, false, true, true, false];
    props.sync({ ...NOTHING, pages: lying });
    const sheet = cornersOf(pages.geometry);
    for (const time of [0, 0.7, 3.1]) {
      props.update(time, false);
      lying.forEach((there, i) => {
        const instance = placed(pages, i);
        expect(instance.hidden, `page ${i + 1}`).toBe(!there);
        if (!there) return;
        const spot = PAGES[i]!;
        expect(instance.position.x).toBeCloseTo(spot.x, 5);
        expect(instance.position.z).toBeCloseTo(spot.z, 5);
        const heights = sheet.map((corner) => corner.clone().applyMatrix4(instance.matrix).y - spot.y);
        // Never into the lawn, its lowest edge just clear of it, and never standing up off it.
        expect(Math.min(...heights)).toBeCloseTo(0.05, 2);
        expect(Math.max(...heights)).toBeLessThan(0.5);
        expect(pages.boundingSphere!.distanceToPoint(instance.position)).toBeLessThan(-1);
      });
    }
    // No two lie at the same angle.
    const turns = [0, 2, 3].map((i) => placed(pages, i).yaw.toFixed(1));
    expect(new Set(turns).size).toBe(3);
    props.dispose();
  });

  it("flutters a little, and lies still with reduced motion without being written again", () => {
    const props = build();
    const pages = instanced(props, "Waltz pages");
    props.sync({ ...NOTHING, pages: ALL_PAGES });
    props.update(0, false);
    const first = placed(pages, 0).matrix.clone();
    props.update(0.6, false);
    const later = placed(pages, 0).matrix.clone();
    expect(later.equals(first)).toBe(false);
    // A little: the far edge moves a few hundredths.
    const far = new THREE.Vector3(0, 0, 0.7);
    expect(far.clone().applyMatrix4(first).distanceTo(far.clone().applyMatrix4(later))).toBeLessThan(0.15);
    props.update(1, true);
    const still = placed(pages, 0).matrix.clone();
    const version = pages.instanceMatrix.version;
    for (const time of [1.5, 2, 9]) props.update(time, true);
    expect(placed(pages, 0).matrix.equals(still)).toBe(true);
    expect(pages.instanceMatrix.version).toBe(version);
    // A page gathered while all is still goes at once.
    props.sync({ ...NOTHING, pages: [false, true, true, true, true] });
    expect(placed(pages, 0).hidden).toBe(true);
    expect(placed(pages, 1).hidden).toBe(false);
    props.dispose();
  });
});

describe("the hopscotch", () => {
  /** Strokes to each numeral as a child chalks it: 1 to 8. */
  const NUMERAL_STROKES = [2, 6, 8, 3, 7, 9, 2, 12];
  /** Triangles in each square: by which square's middle a triangle's own middle is nearest along the row. */
  function perSquare(geometry: THREE.BufferGeometry): number[] {
    const counts = SQUARES.map(() => 0);
    const corners = cornersOf(geometry);
    for (let i = 0; i < corners.length; i += 3) {
      const x = (corners[i]!.x + corners[i + 1]!.x + corners[i + 2]!.x) / 3;
      counts[Math.round((x - SQUARES[0]!.x) / 2.2)]! += 1;
    }
    return counts;
  }

  it("is one flat mesh 0.05 above the paving: eight boxed squares, each with its numeral in thin strokes", () => {
    const props = build();
    const chalk = named(props, "Hopscotch");
    props.sync({ ...NOTHING, chalk: NO_TICKS });
    const corners = cornersOf(chalk.geometry);
    const normal = chalk.geometry.getAttribute("normal");
    for (const corner of corners) {
      expect(corner.y).toBeCloseTo(0.065 + 0.05, 5);
      // Inside the row: no chalk strays over a neighbour's line or off the ends.
      expect(corner.x).toBeGreaterThan(SQUARES[0]!.x - 1.2);
      expect(corner.x).toBeLessThan(SQUARES[7]!.x + 1.2);
      expect(Math.abs(corner.z - -4)).toBeLessThan(1.2);
    }
    // Facing straight up (a zero may be signed either way).
    for (let i = 0; i < normal.count; i += 1) expect([Math.abs(normal.getX(i)), normal.getY(i), Math.abs(normal.getZ(i))]).toEqual([0, 1, 0]);
    // Each stroke is two triangles: four for the box, and the numeral's own.
    expect(perSquare(chalk.geometry)).toEqual(NUMERAL_STROKES.map((strokes) => (4 + strokes) * 2));
    // Thin: every stroke is about a tenth of a unit wide, and all of them together leave most of the paving bare.
    let area = 0;
    for (let i = 0; i < corners.length; i += 3) area += new THREE.Triangle(corners[i]!, corners[i + 1]!, corners[i + 2]!).getArea();
    expect(area).toBeLessThan(2.2 * 2.2 * 8 * 0.3);
    for (let i = 0; i < corners.length; i += 6) {
      const width = corners[i + 1]!.distanceTo(corners[i + 2]!);
      expect(width).toBeGreaterThan(0.08);
      expect(width).toBeLessThan(0.13);
    }
    // The numerals stand with their tops to the north of a row chalked west to east: the 1's long stroke runs north-south.
    const one = corners.slice(4 * 2 * 3, (4 + 2) * 2 * 3);
    const box = new THREE.Box3().setFromPoints(one);
    expect(box.max.z - box.min.z).toBeGreaterThan((box.max.x - box.min.x) * 2);
    props.dispose();
  });

  it("ticks each square marked done, rebuilding only when the ticks change", () => {
    const props = build();
    const chalk = named(props, "Hopscotch");
    props.sync({ ...NOTHING, chalk: NO_TICKS });
    const bare = perSquare(chalk.geometry);
    const untouched = chalk.geometry;
    const ticked = [false, true, false, false, false, true, false, true];
    props.sync({ ...NOTHING, chalk: ticked });
    expect(chalk.geometry).not.toBe(untouched);
    // A tick is two strokes, in its own square.
    expect(perSquare(chalk.geometry)).toEqual(bare.map((count, i) => count + (ticked[i] ? 4 : 0)));
    const built = chalk.geometry;
    props.sync({ ...NOTHING, chalk: [...ticked] });
    expect(chalk.geometry).toBe(built);
    // Hidden, it keeps what it had; the ticks come back with it.
    props.sync(NOTHING);
    expect(chalk.visible).toBe(false);
    props.sync({ ...NOTHING, chalk: ticked });
    expect(chalk.visible).toBe(true);
    expect(chalk.geometry).toBe(built);
    props.sync({ ...NOTHING, chalk: [true, true, true, true, true, true, true, true] });
    expect(perSquare(chalk.geometry)).toEqual(bare.map((count) => count + 4));
    props.dispose();
  });
});

describe("the paper boats", () => {
  /** The narrowboats moored on the centre line (city/londonTerrain.ts buildLondonGround): 10 long, 2.7 in the beam. */
  const narrowboats = ([[1, 0.55], [3, 0.45]] as const).map(([segment, t]) => {
    const a = line[segment]!, b = line[segment + 1]!;
    return at(a.x + (b.x - a.x) * t, WATER, a.z + (b.z - a.z) * t, Math.atan2(-(b.z - a.z), b.x - a.x)).invert();
  });
  const HALF_LENGTH = 0.75, HALF_BEAM = 0.36;

  for (const quaySide of [-1, 1] as const) {
    const bank = quaySide < 0 ? "north" : "south";

    it(`sets each down just below its bridge, clear of the stone, with the quay to the ${bank}`, () => {
      const props = build(quaySide);
      const boats = instanced(props, "Paper boats");
      expect(boats.count).toBe(3);
      props.update(10, false);
      props.sync({ ...NOTHING, boats: [10, 10, 10] });
      // The bridges are solid stone down to a hand's breadth off the water (city/londonTerrain.ts). How far a point
      // lies from a bridge's middle line, measured square to the bridge: its stone reaches half its width.
      const fromBridge = BRIDGES.map((bridge) => {
        const toBridge = at(bridge.x, 0, bridge.z, bridge.rotation).invert();
        return (position: THREE.Vector3) => Math.abs(position.clone().applyMatrix4(toBridge).z);
      });
      for (let i = 0; i < 3; i += 1) {
        const boat = placed(boats, i);
        const bridge = BRIDGES[i]!;
        expect(boat.hidden).toBe(false);
        // On the water, by its own bridge, on the seaward side of it.
        expect(boat.position.y).toBeGreaterThan(WATER - 0.05);
        expect(boat.position.y).toBeLessThan(WATER + 0.1);
        expect(Math.hypot(boat.position.x - bridge.x, boat.position.z - bridge.z), `boat ${i + 1}`).toBeLessThan(9);
        expect(onRiver(boat.position.x, boat.position.z).arc).toBeGreaterThan(onRiver(bridge.x, bridge.z).arc);
        // The whole boat is outside the stone, however it is turned.
        expect(fromBridge[i]!(boat.position), `boat ${i + 1}`).toBeGreaterThan(bridge.width / 2 + HALF_LENGTH + 0.4);
      }
      // And stays outside it while it makes its turn and sets off.
      for (let time = 10; time <= 14; time += 0.2) {
        props.update(time, false);
        for (let i = 0; i < 3; i += 1) expect(fromBridge[i]!(placed(boats, i).position), `boat ${i + 1} at ${time}s`).toBeGreaterThan(BRIDGES[i]!.width / 2 + HALF_LENGTH + 0.4);
      }
      props.dispose();
    });

    it(`drifts each down the river to the sea, clear of the banks, the narrowboats and the plane, with the quay to the ${bank}`, () => {
      const props = build(quaySide);
      const boats = instanced(props, "Paper boats");
      props.sync({ ...NOTHING, boats: [0, 0, 0] });
      const last = [0, 1, 2].map(() => ({ arc: -Infinity, x: 0, z: 0 }));
      const step = 0.25;
      for (let time = 0; time <= 140; time += step) {
        props.update(time, false);
        for (let i = 0; i < 3; i += 1) {
          const { position } = placed(boats, i);
          const where = onRiver(position.x, position.z);
          const label = `boat ${i + 1} at ${time}s`;
          // Always toward the sea, never darting, and well inside the river walls (their faces are 0.3 in from the bank).
          expect(where.arc, label).toBeGreaterThanOrEqual(last[i]!.arc - 1e-6);
          if (time > 0) expect(Math.hypot(position.x - last[i]!.x, position.z - last[i]!.z) / step, label).toBeLessThan(4.5);
          expect(where.off, label).toBeLessThan(HALF_WIDTH - 0.3 - HALF_BEAM);
          last[i] = { arc: where.arc, x: position.x, z: position.z };
          for (const narrowboat of narrowboats) {
            const local = position.clone().applyMatrix4(narrowboat);
            if (Math.abs(local.x) < 5 + HALF_LENGTH) expect(Math.abs(local.z), label).toBeGreaterThan(1.35 + HALF_BEAM);
          }
          // Past the plane on the side away from the pontoon: outside her wing tips and the tarpaulin's skirt (5.55),
          // and never under her nose, her propeller or her tail.
          const beside = inPlaneFrame(position.x, position.y, position.z);
          if (beside.z > -8.5 && beside.z < 6.5) {
            expect(beside.x * quaySide, label).toBeLessThan(0);
            expect(Math.abs(beside.x), label).toBeGreaterThan(3.3);
            if (beside.z > -2 && beside.z < 3) expect(Math.abs(beside.x), label).toBeGreaterThan(5.55 + HALF_BEAM);
          }
          expect(boats.boundingSphere!.distanceToPoint(position), label).toBeLessThanOrEqual(0);
        }
      }
      props.dispose();
    });

    it(`gathers the three near the river's mouth and leaves them there, with the quay to the ${bank}`, () => {
      const props = build(quaySide);
      const boats = instanced(props, "Paper boats");
      // One set afloat long ago (a day resumed), two this evening.
      props.sync({ ...NOTHING, boats: [-1e6, 0, 30] });
      props.update(400, false);
      const rest = [0, 1, 2].map((i) => placed(boats, i).position.clone());
      for (const [i, position] of rest.entries()) {
        const where = onRiver(position.x, position.z);
        // On the river's last reach, inside the island's rim (the water ends there), and on the water.
        expect(RIVER_LENGTH - where.arc, `boat ${i + 1}`).toBeLessThan(16);
        expect(Math.hypot(position.x, position.z)).toBeLessThan(plan.radius - 3);
        expect(where.off).toBeLessThan(HALF_WIDTH - 0.3 - HALF_LENGTH);
        expect(Math.abs(position.y - WATER)).toBeLessThan(0.1);
        for (const element of placed(boats, i).matrix.elements) expect(Number.isFinite(element)).toBe(true);
      }
      // Together, and not through one another (a boat is 1.5 long).
      for (const [a, b] of [[0, 1], [0, 2], [1, 2]] as const) {
        const apart = Math.hypot(rest[a]!.x - rest[b]!.x, rest[a]!.z - rest[b]!.z);
        expect(apart).toBeGreaterThan(1.5);
        expect(apart).toBeLessThan(4);
      }
      // They only rock now.
      props.update(900, false);
      for (let i = 0; i < 3; i += 1) expect(Math.hypot(placed(boats, i).position.x - rest[i]!.x, placed(boats, i).position.z - rest[i]!.z)).toBeLessThan(0.02);
      // The bounds have closed in round them, so they are culled like anything else once she looks away.
      expect(boats.boundingSphere!.radius).toBeLessThan(5);
      props.dispose();
    });
  }

  it("turns each once as it finds the current", () => {
    const props = build();
    const boats = instanced(props, "Paper boats");
    props.sync({ ...NOTHING, boats: [null, 0, null] });
    props.update(0, false);
    let yaw = placed(boats, 1).yaw;
    let turned = 0;
    const start = placed(boats, 1).position.clone();
    for (let time = 0.05; time <= 2.6 + 1e-9; time += 0.05) {
      props.update(time, false);
      const next = placed(boats, 1).yaw;
      turned += Math.atan2(Math.sin(next - yaw), Math.cos(next - yaw));
      yaw = next;
    }
    expect(Math.abs(Math.abs(turned) - Math.PI * 2)).toBeLessThan(0.4);
    // It has barely set off by then, and is on its way after.
    expect(placed(boats, 1).position.distanceTo(start)).toBeLessThan(5);
    props.update(12, false);
    expect(placed(boats, 1).position.distanceTo(start)).toBeGreaterThan(20);
    props.dispose();
  });

  it("hides a boat not yet afloat, and starts each from its own bridge whenever it is set down", () => {
    const props = build();
    const boats = instanced(props, "Paper boats");
    props.update(50, false);
    props.sync({ ...NOTHING, boats: [null, 50, null] });
    expect([0, 1, 2].map((i) => placed(boats, i).hidden)).toEqual([true, false, true]);
    props.update(90, false);
    props.sync({ ...NOTHING, boats: [90, 50, null] });
    const first = placed(boats, 0).position, second = placed(boats, 1).position;
    expect(Math.hypot(first.x - BRIDGES[0]!.x, first.z - BRIDGES[0]!.z)).toBeLessThan(7);
    expect(Math.hypot(second.x - BRIDGES[1]!.x, second.z - BRIDGES[1]!.z)).toBeGreaterThan(60);
    expect(placed(boats, 2).hidden).toBe(true);
    // The day begun again: all three back in the tin.
    props.sync(NOTHING);
    expect(boats.visible).toBe(false);
    expect([0, 1, 2].map((i) => placed(boats, i).hidden)).toEqual([true, true, true]);
    // A time that is no time at all is no boat.
    props.sync({ ...NOTHING, boats: [Number.NaN, null, null] });
    expect(boats.visible).toBe(false);
    props.dispose();
  });

  it("does not glide with reduced motion: a boat lies where it was set down, then is at its rest", () => {
    const props = build();
    const boats = instanced(props, "Paper boats");
    props.sync({ ...NOTHING, boats: [null, null, 0] });
    props.update(0, true);
    const set = placed(boats, 2);
    props.update(400, false);
    const rest = placed(boats, 2).position.clone();
    const seen = new Set<string>();
    for (let time = 0; time < 30; time += 0.5) {
      props.update(time, true);
      const boat = placed(boats, 2);
      seen.add(`${boat.position.x.toFixed(2)},${boat.position.z.toFixed(2)}`);
      // No bob and no rocking either.
      expect(boat.position.y).toBeCloseTo(WATER + 0.02, 5);
      if (time < 3.9) expect(boat.matrix.equals(set.matrix)).toBe(true);
      if (time > 4.1) expect(Math.hypot(boat.position.x - rest.x, boat.position.z - rest.z)).toBeLessThan(0.02);
    }
    expect(seen.size).toBe(2);
    props.dispose();
  });
});

describe("the mooring", () => {
  for (const quaySide of [-1, 1] as const) {
    it(`stands a pontoon and mast against the quay to the ${quaySide < 0 ? "north" : "south"}, beside the plane and never under her`, () => {
      const props = build(quaySide);
      const pontoon = named(props, "Mooring pontoon");
      expect(pontoon.visible).toBe(true);
      // Her nose points down-river, so the bank to the right of the stream (the south) is to starboard (+X).
      const hand = quaySide;
      const quay = anchorsFor(quaySide)("mooring");
      expect(Math.sign(inPlaneFrame(quay.x, 0, quay.z).x)).toBe(hand);
      const corners = cornersOf(pontoon.geometry).map((corner) => inPlaneFrame(corner.x, corner.y, corner.z));
      for (const corner of corners) {
        const out = corner.x * hand;
        // On the quay's side of her, in the river, short of the bank's own line.
        expect(out).toBeGreaterThan(2.4);
        expect(out).toBeLessThan(HALF_WIDTH);
        // Beside her wing it keeps outside the tip (5) and the tarpaulin's skirt (5.55).
        if (corner.z > -1.3 && corner.z < 2.3) expect(out).toBeGreaterThan(5.55);
        // Abaft Tower Bridge's stone by a long way (the plane rides 18 below its middle, the bridge is 8 wide).
        expect(corner.z).toBeLessThan(18 - 4 - 4);
      }
      const heights = corners.map((corner) => corner.y);
      // Piles in the water, a deck a step above it, a ladder up to the quay (3 above the water), a mast to y = 5.
      expect(Math.min(...heights)).toBeLessThan(0);
      const deck = corners.filter((corner) => Math.abs(corner.y - 0.45) < 1e-4);
      expect(deck.length).toBeGreaterThanOrEqual(12);
      const top = Math.max(...corners.map((corner) => corner.y)) + WATER;
      expect(top).toBeGreaterThan(5);
      expect(top).toBeLessThan(5.5);
      // It stays whatever the view asks.
      props.sync(NOTHING);
      expect(pontoon.visible).toBe(true);
      props.sync(EVERYTHING);
      expect(pontoon.visible).toBe(true);
      props.dispose();
    });
  }

  it("hangs as many pennants on the line as the view says, nine at most, the first nearest the mast", () => {
    const props = build();
    const pennants = named(props, "Mooring pennants");
    const pontoonTop = Math.max(...cornersOf(named(props, "Mooring pontoon").geometry).map((corner) => corner.y));
    const mast = cornersOf(named(props, "Mooring pontoon").geometry).find((corner) => corner.y === pontoonTop)!;
    for (const [asked, hung] of [[1, 1], [2, 2], [5, 5], [9, 9], [12, 9], [3.9, 3], [0, 0], [-2, 0], [Number.NaN, 0]] as const) {
      props.sync({ ...NOTHING, pennants: asked });
      expect(pennants.visible, `${asked}`).toBe(hung > 0);
      // Each pennant is a triangle and its back.
      if (hung > 0) expect(trianglesIn(pennants.geometry), `${asked}`).toBe(hung * 2);
    }
    props.sync({ ...NOTHING, pennants: 1 });
    const first = new THREE.Box3().setFromPoints(cornersOf(pennants.geometry)).getCenter(new THREE.Vector3());
    expect(first.distanceTo(mast)).toBeLessThan(2);
    props.sync({ ...NOTHING, pennants: 9 });
    const corners = cornersOf(pennants.geometry);
    const sway = pennants.geometry.getAttribute("sway");
    const normal = pennants.geometry.getAttribute("normal");
    for (let i = 0; i < corners.length; i += 6) {
      const face = [0, 1, 2].map((corner) => ({ at: corners[i + corner]!, sway: sway.getX(i + corner) }));
      const tip = face.filter((corner) => corner.sway > 0), base = face.filter((corner) => corner.sway === 0);
      // Small and triangular: a base on the line and a point hanging a unit below it, which alone takes the wind.
      expect(tip).toHaveLength(1);
      expect(base[0]!.at.distanceTo(base[1]!.at)).toBeCloseTo(0.66, 2);
      expect((base[0]!.at.y + base[1]!.at.y) / 2 - tip[0]!.at.y).toBeCloseTo(1, 5);
      expect(tip[0]!.sway).toBeGreaterThan(0.1);
      expect(tip[0]!.sway).toBeLessThan(0.5);
      // Its back: the same three corners, facing the other way.
      const back = [3, 4, 5].map((corner) => corners[i + corner]!.toArray().join());
      expect([...back].sort()).toEqual(face.map((corner) => corner.at.toArray().join()).sort());
      expect(normal.getX(i) * normal.getX(i + 3) + normal.getY(i) * normal.getY(i + 3) + normal.getZ(i) * normal.getZ(i + 3)).toBeCloseTo(-1, 5);
      // Above the deck, below the mast's top.
      expect(tip[0]!.at.y).toBeGreaterThan(WATER + 0.45 + 1);
      expect(base[0]!.at.y).toBeLessThan(pontoonTop);
    }
    // The bounds leave room for the wind (it moves the points after they are taken).
    const sphere = pennants.geometry.boundingSphere!;
    expect(sphere).toBeInstanceOf(THREE.Sphere);
    for (const corner of corners) expect(sphere.distanceToPoint(corner)).toBeLessThan(-0.29);
    props.dispose();
  });
});

describe("the wind rings", () => {
  const along = (ring: { x: number; z: number }) => (ring.x - mooring.x) * forward.x + (ring.z - mooring.z) * forward.z;
  const aside = (ring: { x: number; z: number }) => (ring.x - mooring.x) * -forward.z + (ring.z - mooring.z) * forward.x;

  it("is three brass rings 14 across on the take-off's line, beyond the river's mouth, rising out to sea", () => {
    const props = build();
    const rings = instanced(props, "Wind rings");
    expect(props.rings).toHaveLength(3);
    expect(props.rings).toBe(props.rings);
    expect(rings.count).toBe(3);
    expect(rings.material).toBe(city.palette.get("brass"));
    const bounds = new THREE.Box3().setFromBufferAttribute(rings.geometry.getAttribute("position") as THREE.BufferAttribute);
    expect(bounds.max.x - bounds.min.x).toBeGreaterThan(14);
    expect(bounds.max.x - bounds.min.x).toBeLessThan(15);
    const mouth = Math.max(...[line[0]!, line[line.length - 1]!].map(along));
    let before = { along: mouth, y: -Infinity };
    props.rings.forEach((ring, i) => {
      expect(ring.radius).toBe(7);
      // Dead ahead of her nose, each farther and higher than the last, and all of each clear of the water.
      expect(Math.abs(aside(ring))).toBeLessThan(1e-6);
      expect(along(ring)).toBeGreaterThan(before.along + 20);
      expect(ring.y).toBeGreaterThan(before.y + 5);
      expect(ring.y - ring.radius).toBeGreaterThan(WATER + 3);
      // Over open sea, past the island's rim.
      expect(Math.hypot(ring.x, ring.z)).toBeGreaterThan(plan.radius + ring.radius);
      before = { along: along(ring), y: ring.y };
      // The instance hangs where the list says, its hoop square to her course.
      const instance = placed(rings, i);
      expect(instance.position.distanceTo(new THREE.Vector3(ring.x, ring.y, ring.z))).toBeLessThan(1e-4);
      const axis = new THREE.Vector3(0, 0, 1).transformDirection(instance.matrix);
      expect(Math.abs(axis.x * forward.x + axis.z * forward.z)).toBeCloseTo(1, 5);
      expect(Math.abs(axis.y)).toBeLessThan(1e-6);
      // The bounds hold the whole hoop.
      expect(rings.boundingSphere!.distanceToPoint(instance.position)).toBeLessThanOrEqual(-7.3);
    });
    // Shown only when asked.
    expect(rings.visible).toBe(false);
    props.sync({ ...NOTHING, rings: true });
    expect(rings.visible).toBe(true);
    props.sync(NOTHING);
    expect(rings.visible).toBe(false);
    props.dispose();
  });

  it("hangs the first where a given take-off hands her over, the rest beyond and above", () => {
    const takeoff = { run: 150, rise: 36 };
    const props = createErrandProps({ palette: city.palette, anchors: anchorsFor(-1), mooring, river: { line, water: WATER }, takeoff });
    const [first, second, third] = props.rings;
    expect(along(first!)).toBeCloseTo(150, 5);
    expect(first!.y).toBeCloseTo(mooring.y + 36, 5);
    expect(Math.abs(aside(first!))).toBeLessThan(1e-6);
    expect(along(second!)).toBeGreaterThan(along(first!) + 20);
    expect(along(third!)).toBeGreaterThan(along(second!) + 20);
    expect(third!.y).toBeGreaterThan(second!.y);
    expect(second!.y).toBeGreaterThan(first!.y);
    // A short take-off still leaves the first ring beyond the river's mouth.
    const short = createErrandProps({ palette: city.palette, anchors: anchorsFor(-1), mooring, river: { line, water: WATER }, takeoff: { run: 10, rise: 2 } });
    expect(Math.hypot(short.rings[0]!.x, short.rings[0]!.z)).toBeGreaterThan(plan.radius + 7);
    expect(short.rings[0]!.y - 7).toBeGreaterThan(WATER + 3);
    props.dispose();
    short.dispose();
  });
});

describe("the drawing budget", () => {
  const STAGES: readonly PlaneStage[] = ["covered", "open", "ready"];
  const quay = anchorsFor(-1)("mooring");
  /** The worst view on foot: at the wharf, the marker over the mooring, every pennant up. */
  const wharf: PropView = { ...NOTHING, marker: { x: quay.x, y: 6.5, z: quay.z }, pennants: 9 };

  it("counts what a view really shows, and nothing of it in the shadow pass", () => {
    const props = build();
    const views: PropView[] = [
      NOTHING, EVERYTHING, wharf,
      { ...NOTHING, pages: [false, false, false, false, false] },
      { ...NOTHING, pages: [false, true, false, false, false], chalk: NO_TICKS },
      { ...NOTHING, boats: [null, 4, null], pennants: 12 },
      { ...NOTHING, rings: true, pennants: 0.5 },
    ];
    for (const view of views) {
      props.sync(view);
      const visible = meshesOf(props).filter((mesh) => mesh.visible);
      expect(props.cost(view)).toEqual({ painted: visible.length, shadow: visible.filter((mesh) => mesh.castShadow).length });
      expect(props.cost(view).shadow).toBe(0);
    }
    expect(props.cost(NOTHING)).toEqual({ painted: 1, shadow: 0 });
    expect(props.cost(EVERYTHING)).toEqual({ painted: 7, shadow: 0 });
    props.dispose();
  });

  it("adds at most 8 draw calls at the wharf in every stage of the plane, shadow pass included", () => {
    const props = build();
    const plane = createMooredPlane(city.palette);
    const total: Record<string, number> = {};
    for (const stage of STAGES) {
      plane.setStage(stage);
      const drawn: THREE.Mesh[] = [];
      plane.group.traverseVisible((object) => { if (object instanceof THREE.Mesh) drawn.push(object); });
      const cost = props.cost(wharf);
      total[stage] = cost.painted + cost.shadow + drawn.length + drawn.filter((mesh) => mesh.castShadow).length;
      expect(total[stage], stage).toBeLessThanOrEqual(8);
    }
    // Marker, pontoon and pennants, with the plane's 1 + 1 under her tarpaulin, 2 + 2 open, 3 + 2 ready.
    expect(total).toEqual({ covered: 5, open: 7, ready: 8 });
    // The paper boats are one more wherever they are in sight. In the evening (the plane open) that is still 8.
    expect(props.cost({ ...wharf, boats: [0, 0, 0] })).toEqual({ painted: 4, shadow: 0 });
    plane.dispose();
    props.dispose();
  });

  it("adds at most 3 for a typical errand: the marker and the pages", () => {
    const props = build();
    const cost = props.cost({ ...NOTHING, marker: { x: -60, y: 6.5, z: -118 }, pages: ALL_PAGES });
    expect(cost.painted + cost.shadow).toBeLessThanOrEqual(3);
    // The marker alone, between errands.
    expect(props.cost({ ...NOTHING, marker: { x: 0, y: 6.5, z: 0 } })).toEqual({ painted: 2, shadow: 0 });
    props.dispose();
  });
});
