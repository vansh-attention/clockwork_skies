import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { DEPTH_PREPASS_LAYER } from "@clockwork/render";
import { buildAmbient } from "../city/ambient";
import { buildCity } from "../city/buildCity";
import type { MaterialSource } from "../city/kit";
import { createCityLayout } from "../city/layout";
import { createPlaneModel } from "../planeModel";
import { createMooredPlane, facetedGeometry, type PlaneStage } from "./mooredPlane";
import { createHillTownWalkWorld } from "./walkWorld";

// The island as it is really built: the plane must add nothing to its palette and ask three for no new shader.
const layout = createCityLayout();
const city = buildCity(layout);
const paletteMaterials = (city.palette as unknown as { materials: Map<string, THREE.ShaderMaterial> }).materials;
/** The keys the town's own build made, before anything else asked the palette for one. */
const townKeys = new Set(paletteMaterials.keys());
const ambient = buildAmbient(city.palette, createHillTownWalkWorld(layout), layout);
/** A plain mesh the town already draws with a palette material (city/ambient.ts buildPennants). */
const squarePennants = ambient.group.getObjectByName("London square pennants") as THREE.Mesh;

const STAGES: readonly PlaneStage[] = ["covered", "open", "ready"];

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

function meshesOf(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((object) => { if (object instanceof THREE.Mesh) meshes.push(object); });
  return meshes;
}

function shownIn(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverseVisible((object) => { if (object instanceof THREE.Mesh) meshes.push(object); });
  return meshes;
}

const named = (root: THREE.Object3D, name: string) => root.getObjectByName(name) as THREE.Mesh;
const boundsOf = (geometry: THREE.BufferGeometry) => new THREE.Box3().setFromBufferAttribute(geometry.getAttribute("position") as THREE.BufferAttribute);
const trianglesIn = (geometry: THREE.BufferGeometry) => (geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3;

function textHash(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return `${text.length}:${(hash >>> 0).toString(16)}`;
}

/**
 * What three's program cache keys a draw on, as far as a mesh, its geometry or its material can change it (three's
 * WebGLPrograms.js, getParameters and getProgramCacheKey): the shader's text and defines, the material's switches,
 * the kind of object, and which optional attributes the geometry carries. Two draws with the same signature, under
 * the same lights and renderer, are drawn by one compiled program whichever material object asks for it.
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

/**
 * The nearest triangle of a geometry that a ray meets, from either side: how far along the ray, and whether the side
 * that is drawn (the town's materials are one-sided) is the side the ray comes from.
 */
function firstMet(geometry: THREE.BufferGeometry, origin: THREE.Vector3, direction: THREE.Vector3): { distance: number; front: boolean } | null {
  const position = geometry.getAttribute("position");
  const index = geometry.index;
  const ray = new THREE.Ray(origin, direction.clone().normalize());
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), hit = new THREE.Vector3(), normal = new THREE.Vector3();
  let nearest: { distance: number; front: boolean } | null = null;
  const count = index ? index.count : position.count;
  for (let i = 0; i < count; i += 3) {
    a.fromBufferAttribute(position, index ? index.getX(i) : i);
    b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1);
    c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2);
    if (!ray.intersectTriangle(a, b, c, false, hit)) continue;
    const distance = hit.distanceTo(origin);
    if (nearest && nearest.distance <= distance) continue;
    normal.copy(b).sub(a).cross(c.clone().sub(a));
    nearest = { distance, front: normal.dot(ray.direction) < 0 };
  }
  return nearest;
}

/** Rays at the plane from above, from both sides, from ahead and from astern, on a grid that misses her seams. */
function raysAtPlane(): { origin: THREE.Vector3; direction: THREE.Vector3 }[] {
  const rays: { origin: THREE.Vector3; direction: THREE.Vector3 }[] = [];
  for (let x = -5.487; x < 5.6; x += 0.37) for (let z = -5.513; z < 5.7; z += 0.41) rays.push({ origin: new THREE.Vector3(x, 40, z), direction: new THREE.Vector3(0, -1, 0) });
  for (let y = -1.613; y < 3.2; y += 0.29) for (let z = -5.513; z < 5.7; z += 0.41) {
    rays.push({ origin: new THREE.Vector3(-40, y, z), direction: new THREE.Vector3(1, 0, 0) });
    rays.push({ origin: new THREE.Vector3(40, y, z), direction: new THREE.Vector3(-1, 0, 0) });
  }
  for (let y = -1.613; y < 3.2; y += 0.29) for (let x = -5.487; x < 5.6; x += 0.37) {
    rays.push({ origin: new THREE.Vector3(x, y, -40), direction: new THREE.Vector3(0, 0, 1) });
    rays.push({ origin: new THREE.Vector3(x, y, 40), direction: new THREE.Vector3(0, 0, -1) });
  }
  return rays;
}

describe("facetedGeometry", () => {
  it("gives each triangle its own normal, toward the side it is wound counter-clockwise from", () => {
    const geometry = facetedGeometry([0, 0, 0, 0, 0, 1, 1, 0, 0, /* and its back */ 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const normal = geometry.getAttribute("normal");
    for (let i = 0; i < 3; i += 1) expect([normal.getX(i), normal.getY(i), normal.getZ(i)]).toEqual([0, 1, 0]);
    for (let i = 3; i < 6; i += 1) expect([normal.getX(i), normal.getY(i), normal.getZ(i)]).toEqual([0, -1, 0]);
  });

  it("carries position, normal and uv as the town's surfaces do, and sway only when asked", () => {
    const plain = facetedGeometry([0, 0, 0, 0, 0, 1, 1, 0, 0]);
    expect(Object.keys(plain.attributes).sort()).toEqual(["normal", "position", "uv"]);
    expect(plain.index).toBeNull();
    const swaying = facetedGeometry([0, 0, 0, 0, 0, 1, 1, 0, 0], [0, 0.5, 1]);
    expect(Object.keys(swaying.attributes).sort()).toEqual(["normal", "position", "sway", "uv"]);
    expect(Array.from(swaying.getAttribute("sway").array)).toEqual([0, 0.5, 1]);
  });

  it("refuses corners that do not make whole triangles, and sway that does not match them", () => {
    expect(() => facetedGeometry([0, 0, 0, 1, 0, 0])).toThrow(RangeError);
    expect(() => facetedGeometry([0, 0, 0, 0, 0, 1, 1, 0, 0], [0, 1])).toThrow(RangeError);
  });
});

describe("the moored mail plane", () => {
  it("is a group named for her, nose to -Z, with the propeller's group on the nose holding the blades", () => {
    const plane = createMooredPlane(city.palette);
    expect(plane.group.name).toBe("Mail plane");
    expect(plane.propeller.parent).toBe(plane.group);
    expect(plane.propeller.position.toArray()).toEqual([0, 0, -7]);
    expect(meshesOf(plane.propeller).map((mesh) => mesh.name)).toEqual(["blades"]);
    expect(meshesOf(plane.group).map((mesh) => mesh.name).sort()).toEqual(["blades", "body", "tarpaulin", "trim"]);
    // The controller turns the plane heading first, and looks the propeller up on the group.
    expect(plane.group.rotation.order).toBe("YXZ");
    expect(plane.group.userData.propeller).toBe(plane.propeller);
    plane.setStage("ready");
    // The cap's point is the foremost thing on her but the blades.
    expect(boundsOf(named(plane.group, "trim").geometry).min.z).toBeCloseTo(-7, 5);
    expect(boundsOf(named(plane.group, "body").geometry).min.z).toBeCloseTo(-4, 5);
    plane.dispose();
  });

  it("starts the day covered, and shows each stage's meshes and no others", () => {
    const plane = createMooredPlane(city.palette);
    expect(plane.stage).toBe("covered");
    const shown: Record<string, string[]> = {};
    for (const stage of STAGES) {
      plane.setStage(stage);
      expect(plane.stage).toBe(stage);
      shown[stage] = shownIn(plane.group).map((mesh) => mesh.name).sort();
      // The controller shows and hides the group as a whole: the stages never touch it.
      expect(plane.group.visible).toBe(true);
    }
    expect(shown).toEqual({ covered: ["tarpaulin"], open: ["body", "trim"], ready: ["blades", "body", "trim"] });
    plane.dispose();
  });

  it("is at most three draw calls in the picture and two in the shadow pass, whatever the stage", () => {
    const plane = createMooredPlane(city.palette);
    const cost: Record<string, { painted: number; shadow: number }> = {};
    for (const stage of STAGES) {
      plane.setStage(stage);
      const shown = shownIn(plane.group);
      cost[stage] = { painted: shown.length, shadow: shown.filter((mesh) => mesh.castShadow).length };
      expect(shown.length).toBeLessThanOrEqual(3);
    }
    expect(cost).toEqual({ covered: { painted: 1, shadow: 1 }, open: { painted: 2, shadow: 2 }, ready: { painted: 3, shadow: 2 } });
    plane.dispose();
  });

  it("wears the nose cap only when ready, by swapping the trim's geometry between two prepared ones", () => {
    const plane = createMooredPlane(city.palette);
    const trim = named(plane.group, "trim");
    plane.setStage("open");
    const bare = trim.geometry;
    // Without the cap the trim is the tail alone: nothing of it ahead of the fin.
    expect(boundsOf(bare).min.z).toBeGreaterThan(2);
    plane.setStage("ready");
    const capped = trim.geometry;
    expect(capped).not.toBe(bare);
    expect(boundsOf(capped).min.z).toBeCloseTo(-7, 5);
    expect(boundsOf(capped).max.z).toBeCloseTo(boundsOf(bare).max.z, 5);
    // The cap is the model's own cone: a ConeGeometry of 8 sides is 8 triangles of side and 8 of base.
    expect(trianglesIn(capped) - trianglesIn(bare)).toBe(trianglesIn(new THREE.ConeGeometry(1.2, 3, 8)));
    // Back and forth: the same mesh and the same two geometries, nothing built or freed.
    let freed = 0;
    bare.addEventListener("dispose", () => { freed += 1; });
    capped.addEventListener("dispose", () => { freed += 1; });
    for (const stage of ["open", "ready", "covered", "ready", "open"] as const) {
      plane.setStage(stage);
      expect(named(plane.group, "trim")).toBe(trim);
      expect(trim.geometry).toBe(stage === "ready" ? capped : bare);
    }
    expect(freed).toBe(0);
    plane.dispose();
  });

  it("is the shared plane model, baked: the same shape in three meshes instead of eight", () => {
    const model = createPlaneModel("cream-copper", "world");
    model.group.updateMatrixWorld(true);
    const expected = new THREE.Box3();
    let triangles = 0;
    for (const mesh of meshesOf(model.group)) {
      expected.union(boundsOf(mesh.geometry).applyMatrix4(mesh.matrixWorld));
      triangles += trianglesIn(mesh.geometry);
    }
    expect(meshesOf(model.group)).toHaveLength(8);

    const plane = createMooredPlane(city.palette);
    plane.setStage("ready");
    plane.group.updateMatrixWorld(true);
    const shown = shownIn(plane.group);
    expect(shown).toHaveLength(3);
    const baked = new THREE.Box3();
    for (const mesh of shown) baked.union(boundsOf(mesh.geometry).applyMatrix4(mesh.matrixWorld));
    for (const axis of ["x", "y", "z"] as const) {
      expect(baked.min[axis]).toBeCloseTo(expected.min[axis], 4);
      expect(baked.max[axis]).toBeCloseTo(expected.max[axis], 4);
    }
    expect(shown.reduce((total, mesh) => total + trianglesIn(mesh.geometry), 0)).toBe(triangles);
    // The blades turn about the propeller's own axis: their geometry is centred on it.
    const blades = boundsOf(named(plane.group, "blades").geometry);
    expect(blades.getCenter(new THREE.Vector3()).length()).toBeLessThan(1e-4);
    for (const mesh of meshesOf(model.group)) mesh.geometry.dispose();
    for (const material of new Set(meshesOf(model.group).map((mesh) => mesh.material as THREE.Material))) material.dispose();
    plane.dispose();
  });

  it("makes no material: her own two from the plane model, and the town's glass for the tarpaulin", () => {
    const before = paletteMaterials.size;
    const { palette, asked, handed } = recordingPalette();
    const plane = createMooredPlane(palette);
    for (const stage of STAGES) plane.setStage(stage);
    // Only keys the town had already made, and no more materials in the palette than before.
    expect(asked).toEqual(["glass"]);
    for (const key of asked) expect(townKeys.has(key)).toBe(true);
    expect(paletteMaterials.size).toBe(before);

    const tarpaulin = named(plane.group, "tarpaulin");
    expect(tarpaulin.material).toBe(city.palette.get("glass"));
    expect(handed.has(tarpaulin.material as THREE.Material)).toBe(true);
    const own = new Set([named(plane.group, "body").material, named(plane.group, "trim").material, named(plane.group, "blades").material]);
    // Body, and trim shared by the tail, the cap and the blades: two materials, neither of them the palette's.
    expect(own.size).toBe(2);
    expect(named(plane.group, "blades").material).toBe(named(plane.group, "trim").material);
    for (const material of own) expect([...paletteMaterials.values()]).not.toContain(material);
    plane.dispose();
  });

  it("leaves every material one-sided, opaque and without vertex colours", () => {
    const glass = city.palette.get("glass");
    const before = JSON.stringify({ defines: glass.defines, side: glass.side, transparent: glass.transparent, vertexColors: glass.vertexColors, version: glass.version });
    const plane = createMooredPlane(city.palette);
    for (const stage of STAGES) {
      plane.setStage(stage);
      for (const mesh of meshesOf(plane.group)) {
        const material = mesh.material as THREE.ShaderMaterial;
        expect(Array.isArray(mesh.material)).toBe(false);
        expect(material.side).toBe(THREE.FrontSide);
        expect(material.transparent).toBe(false);
        expect(material.vertexColors).toBe(false);
      }
    }
    // The town's glass is exactly as the town made it: nothing was set on it, so three recompiles nothing.
    expect(JSON.stringify({ defines: glass.defines, side: glass.side, transparent: glass.transparent, vertexColors: glass.vertexColors, version: glass.version })).toBe(before);
    plane.dispose();
  });

  it("asks three for no new program: each mesh is drawn as the town's square pennants already are", () => {
    expect(squarePennants).toBeInstanceOf(THREE.Mesh);
    expect(squarePennants.material).toBe(city.palette.get("copper"));
    const plane = createMooredPlane(city.palette);
    const expected = programSignature(squarePennants);
    const trim = named(plane.group, "trim");
    for (const stage of STAGES) {
      plane.setStage(stage);
      for (const mesh of meshesOf(plane.group)) expect(programSignature(mesh), `${mesh.name} when ${stage}`).toEqual(expected);
      // Both of the trim's geometries, like every illustrated surface, carry position, normal and uv and nothing else.
      expect(Object.keys(trim.geometry.attributes).sort()).toEqual(["normal", "position", "uv"]);
    }
    for (const mesh of meshesOf(plane.group)) {
      expect(mesh).not.toBeInstanceOf(THREE.InstancedMesh);
      expect(Object.keys(mesh.geometry.attributes).sort()).toEqual(["normal", "position", "uv"]);
    }
    plane.dispose();
  });

  it("sets its shadows by hand: body, trim and tarpaulin cast and receive, the propeller only receives", () => {
    const plane = createMooredPlane(city.palette);
    const flags = Object.fromEntries(meshesOf(plane.group).map((mesh) => [mesh.name, [mesh.castShadow, mesh.receiveShadow]]));
    expect(flags).toEqual({ body: [true, true], trim: [true, true], tarpaulin: [true, true], blades: [false, true] });
    plane.dispose();
  });

  it("keeps out of the depth prepass and leaves culling on", () => {
    const plane = createMooredPlane(city.palette);
    plane.group.traverse((object) => {
      expect(object.layers.isEnabled(DEPTH_PREPASS_LAYER)).toBe(false);
      expect(object.layers.mask).toBe(1);
      expect(object.frustumCulled).toBe(true);
    });
    plane.dispose();
  });

  it("throws the tarpaulin right over her as she lies in the morning, drawn side out", () => {
    const plane = createMooredPlane(city.palette);
    plane.setStage("open");
    const cloth = named(plane.group, "tarpaulin").geometry;
    const hull = [named(plane.group, "body").geometry, named(plane.group, "trim").geometry];
    let seen = 0, covered = 0;
    for (const { origin, direction } of raysAtPlane()) {
      const sheet = firstMet(cloth, origin, direction);
      // From outside, the first of the cloth a ray meets is always its drawn side: no way to see through its back.
      if (sheet) {
        seen += 1;
        expect(sheet.front, `the cloth from ${origin.toArray()}`).toBe(true);
      }
      for (const part of hull) {
        const metal = firstMet(part, origin, direction);
        if (!metal) continue;
        covered += 1;
        // Whatever of her a ray would reach, it reaches the cloth first.
        expect(sheet, `nothing between ${origin.toArray()} and her`).not.toBeNull();
        expect(sheet!.distance).toBeLessThan(metal.distance);
      }
    }
    expect(seen).toBeGreaterThan(400);
    expect(covered).toBeGreaterThan(300);
    // Its hem hangs below her belly (the fuselage is 1.7 round at the nose), so the water closes it underneath.
    expect(boundsOf(cloth).min.y).toBeLessThan(-1.7);
    plane.dispose();
  });

  it("frees its geometries and her two materials, and never the palette's", () => {
    const plane = createMooredPlane(city.palette);
    const trim = named(plane.group, "trim");
    plane.setStage("ready");
    const capped = trim.geometry;
    plane.setStage("open");
    const geometries = [named(plane.group, "body").geometry, trim.geometry, capped, named(plane.group, "blades").geometry, named(plane.group, "tarpaulin").geometry];
    expect(new Set(geometries).size).toBe(5);
    const freed = new Set<unknown>();
    for (const geometry of geometries) geometry.addEventListener("dispose", () => { freed.add(geometry); });
    const own = [named(plane.group, "body").material as THREE.Material, trim.material as THREE.Material];
    for (const material of own) material.addEventListener("dispose", () => { freed.add(material); });
    const townFreed: string[] = [];
    for (const [key, material] of paletteMaterials) material.addEventListener("dispose", () => { townFreed.push(key); });

    plane.dispose();
    for (const geometry of geometries) expect(freed.has(geometry)).toBe(true);
    for (const material of own) expect(freed.has(material)).toBe(true);
    expect(townFreed).toEqual([]);
    // A second call is harmless.
    expect(() => plane.dispose()).not.toThrow();
    expect(townFreed).toEqual([]);
  });
});
