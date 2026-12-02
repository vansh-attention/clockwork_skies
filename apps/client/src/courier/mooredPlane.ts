import * as THREE from "three";
import { merge, type MaterialSource } from "../city/kit";
import { createPlaneModel } from "../planeModel";

/**
 * The little mail plane as she lies at Tower Wharf, and as she is flown out to sea.
 *
 * - The shared plane model (planeModel.ts) is eight meshes. Here its geometry is baked into three, one for each
 *   material and moving part (body, trim, propeller blades), so the plane costs three draw calls at most, not eight.
 * - A fourth mesh, the tarpaulin, is the only one shown in the morning.
 * - Nothing here makes a shader. The body and trim wear the plane model's own two materials, which are the town's
 *   shader with the town's settings, drawn on plain meshes as the town's square pennants are (city/ambient.ts); the
 *   tarpaulin wears the town palette's `glass`. None of it joins the depth prepass.
 * - The walking controller moves `group` and spins `propeller`, and shows or hides the group as a whole. The stages
 *   below therefore switch the meshes inside it, never the group.
 */

/**
 * - covered: the morning. The plane is hidden and a tarpaulin lies over her shape.
 * - open: the afternoon onward. Body and trim, without the copper nose cap (it is still at the yard), propeller off.
 * - ready: the finale, and whenever she flies. Body, trim with the cap, and the propeller.
 */
export type PlaneStage = "covered" | "open" | "ready";

export type MooredPlane = {
  /** Named "Mail plane". The nose points -Z, as the plane model's does. */
  group: THREE.Group;
  /** At z = -7 on the nose, holding the blades: the controller spins it about its local Z. */
  propeller: THREE.Group;
  readonly stage: PlaneStage;
  setStage(stage: PlaneStage): void;
  /** Frees the geometries and the plane's own two materials. The palette's material is left alone. */
  dispose(): void;
};

/**
 * A geometry of flat triangles from their corners: nine numbers a triangle, counter-clockwise seen from the side that
 * is drawn (the town's materials are one-sided). Each triangle gets its own normal, and the geometry carries the three
 * attributes every illustrated surface in the town does (position, normal, uv), so it is drawn by the shader the town
 * already has. `sway`, one weight a corner, lets the wind move it as it moves the grass and the pennants.
 */
export function facetedGeometry(corners: readonly number[], sway?: readonly number[]): THREE.BufferGeometry {
  if (corners.length % 9 !== 0) throw new RangeError("facetedGeometry: corners come nine numbers to a triangle");
  const position = new Float32Array(corners);
  const normal = new Float32Array(corners.length);
  for (let i = 0; i < position.length; i += 9) {
    const ux = position[i + 3]! - position[i]!, uy = position[i + 4]! - position[i + 1]!, uz = position[i + 5]! - position[i + 2]!;
    const vx = position[i + 6]! - position[i]!, vy = position[i + 7]! - position[i + 1]!, vz = position[i + 8]! - position[i + 2]!;
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz) || 1;
    nx /= length; ny /= length; nz /= length;
    for (let corner = 0; corner < 9; corner += 3) normal.set([nx, ny, nz], i + corner);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array((position.length / 3) * 2), 2));
  if (sway) {
    if (sway.length !== position.length / 3) throw new RangeError("facetedGeometry: one sway weight to a corner");
    geometry.setAttribute("sway", new THREE.BufferAttribute(new Float32Array(sway), 1));
  }
  return geometry;
}

/**
 * The tarpaulin: a sheet thrown over the plane as she lies in the morning (no nose cap yet, no propeller), in her own
 * frame (nose -Z). Each row is a section across her, front to back:
 * - how far out the cloth is held (the fuselage's side, the wing tips, the tailplane) and how high it lies there;
 * - its shoulder, where it comes off the fuselage's round back (or, over the tail, off the fin, which holds it up like
 *   a tent pole): how far out and how high;
 * - how high it lies along the ridge.
 * From each edge it hangs to the hem, just under her belly. The first and last rows gather it down in front of the
 * fuselage and behind the tail, so no side of it is open. The body and the capless trim lie wholly under it.
 */
const TARPAULIN_ROWS: readonly (readonly [z: number, halfWidth: number, edge: number, shoulder: number, shoulderHeight: number, ridge: number])[] = [
  [-5.0, 0.5, -1.3, 0.3, -1.1, -1.0],
  [-4.3, 1.95, 0.0, 1.5, 1.5, 1.95],
  [-1.3, 1.95, 0.05, 1.45, 1.45, 1.9],
  [-1.05, 5.25, 0.3, 1.8, 1.25, 1.85],
  [2.05, 5.25, 0.3, 1.8, 1.25, 1.75],
  [2.15, 2.25, 0.25, 0.4, 2.7, 3.1],
  [4.3, 2.25, 0.25, 0.4, 2.7, 3.05],
  [4.7, 2.25, 0.2, 1.0, 1.0, 1.5],
  [5.4, 0.5, -1.3, 0.3, -1.1, -1.0],
];
const TARPAULIN_HEM = -1.75;
/** The cloth hangs this far outside whatever holds it up. */
const TARPAULIN_SKIRT = 0.3;

function tarpaulinGeometry(): THREE.BufferGeometry {
  type Corner = readonly [number, number, number];
  const corners: number[] = [];
  const triangle = (a: Corner, b: Corner, c: Corner) => { corners.push(...a, ...b, ...c); };
  const sections = TARPAULIN_ROWS.map(([z, halfWidth, edge, shoulder, shoulderHeight, ridge]): Corner[] => [
    [-(halfWidth + TARPAULIN_SKIRT), TARPAULIN_HEM, z], [-halfWidth, edge, z], [-shoulder, shoulderHeight, z], [0, ridge, z],
    [shoulder, shoulderHeight, z], [halfWidth, edge, z], [halfWidth + TARPAULIN_SKIRT, TARPAULIN_HEM, z],
  ]);
  // The sheet itself: seen from above, +X to the right and +Z toward the eye, this order winds counter-clockwise.
  for (let row = 0; row + 1 < sections.length; row += 1) {
    const near = sections[row]!, far = sections[row + 1]!;
    for (let across = 0; across + 1 < near.length; across += 1) {
      triangle(near[across]!, far[across]!, far[across + 1]!);
      triangle(near[across]!, far[across + 1]!, near[across + 1]!);
    }
  }
  // The two gathered ends, closed down to the hem: the front one faces -Z, the back one +Z.
  const front = sections[0]!, back = sections[sections.length - 1]!;
  const frontHem: Corner = [0, TARPAULIN_HEM, front[0]![2]], backHem: Corner = [0, TARPAULIN_HEM, back[0]![2]];
  for (let across = 0; across + 1 < front.length; across += 1) {
    triangle(frontHem, front[across]!, front[across + 1]!);
    triangle(backHem, back[across + 1]!, back[across]!);
  }
  return facetedGeometry(corners);
}

/** A mesh's geometry moved into its parent's frame (the mesh's own position, turn and scale baked in). */
function baked(mesh: THREE.Mesh): THREE.BufferGeometry {
  mesh.updateMatrix();
  return mesh.geometry.clone().applyMatrix4(mesh.matrix);
}

const meshesIn = (parent: THREE.Object3D) => parent.children.filter((child): child is THREE.Mesh => child instanceof THREE.Mesh);

/**
 * The mail plane, built once for the day. `palette` must be the town's own, with `glass` already made (the town's
 * windows are): the tarpaulin takes that very material and no new one is created.
 *
 * Shadows are set by hand: body, trim and tarpaulin cast and receive; the propeller only receives.
 */
export function createMooredPlane(palette: MaterialSource): MooredPlane {
  const model = createPlaneModel("cream-copper", "world");
  const parts = meshesIn(model.group);
  const blades = meshesIn(model.propeller);
  // The blades are painted in the trim colour; the nose cap is the trim's one cone.
  const trimMaterial = blades[0]?.material;
  const cap = parts.find((mesh) => mesh.material === trimMaterial && mesh.geometry instanceof THREE.ConeGeometry);
  const bodyParts = parts.filter((mesh) => mesh.material !== trimMaterial);
  const trimParts = parts.filter((mesh) => mesh.material === trimMaterial && mesh !== cap);
  const bodyMaterial = bodyParts[0]?.material;
  if (
    !cap || !bodyMaterial || !trimMaterial || Array.isArray(bodyMaterial) || Array.isArray(trimMaterial)
    || trimParts.length === 0 || bodyParts.some((mesh) => mesh.material !== bodyMaterial)
  ) {
    throw new Error("createMooredPlane: the plane model is no longer two materials with a cone for a nose (planeModel.ts)");
  }

  const bodyGeometry = merge(bodyParts.map(baked));
  const bareGeometry = merge(trimParts.map(baked));
  const cappedGeometry = merge([...trimParts, cap].map(baked));
  const bladesGeometry = merge(blades.map(baked));
  // The model's own eight geometries have been copied out of it; only its two materials are kept.
  for (const mesh of [...parts, ...blades]) mesh.geometry.dispose();

  const group = new THREE.Group();
  group.name = "Mail plane";
  // Heading first, then pitch, then bank: the order the controller poses a plane in.
  group.rotation.order = "YXZ";
  const propeller = new THREE.Group();
  propeller.name = "propeller";
  propeller.position.copy(model.propeller.position);
  group.userData.propeller = propeller;

  const body = new THREE.Mesh(bodyGeometry, bodyMaterial);
  body.name = "body";
  const trim = new THREE.Mesh(bareGeometry, trimMaterial);
  trim.name = "trim";
  const blade = new THREE.Mesh(bladesGeometry, trimMaterial);
  blade.name = "blades";
  const tarpaulin = new THREE.Mesh(tarpaulinGeometry(), palette.get("glass"));
  tarpaulin.name = "tarpaulin";
  for (const mesh of [body, trim, tarpaulin]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }
  // A spinning propeller's shadow would be three more bars to redraw for nothing anyone would miss.
  blade.castShadow = false;
  blade.receiveShadow = true;
  propeller.add(blade);
  group.add(body, trim, propeller, tarpaulin);

  let stage: PlaneStage = "covered";
  let disposed = false;
  const dress = () => {
    const covered = stage === "covered";
    body.visible = !covered;
    trim.visible = !covered;
    blade.visible = stage === "ready";
    tarpaulin.visible = covered;
    // The cap goes on by swapping the trim's geometry for the one that has it: the same mesh, the same draw call.
    trim.geometry = stage === "ready" ? cappedGeometry : bareGeometry;
  };
  dress();

  return {
    group,
    propeller,
    get stage() { return stage; },
    setStage(next) {
      if (next === stage) return;
      stage = next;
      dress();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const geometry of [bodyGeometry, bareGeometry, cappedGeometry, bladesGeometry, tarpaulin.geometry]) geometry.dispose();
      // Her two materials were made for her alone (planeModel.ts); the tarpaulin's is the town's and stays.
      bodyMaterial.dispose();
      trimMaterial.dispose();
    },
  };
}
