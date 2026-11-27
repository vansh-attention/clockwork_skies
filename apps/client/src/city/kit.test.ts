import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { createDepthPrepassMaterial, DEPTH_PREPASS_LAYER } from "@clockwork/render";
import {
  Batch, DETAIL_RADIUS, PREPASS_REACH, Palette, batchPlacements, disposeMesh, enableShadows, placeBatch, setDetailReach, setPlacementVisible,
  type MaterialKey, type MaterialSource,
} from "./kit";

const idOf = <E extends string>(palette: MaterialSource<E>, key: MaterialKey<E>) => palette.get(key).uniforms.uSurfaceId!.value as number;

it("gives an extended swatch a surface id no existing material uses", () => {
  const palette = new Palette();
  const ids = [palette.get("ground"), palette.get("ink"), palette.get("brass")].map((material) => material.uniforms.uSurfaceId!.value as number);
  const extended = palette.extend({ lantern: { color: "#f0c060", shadow: "#8a5a20" } });
  const lantern = extended.get("lantern").uniforms.uSurfaceId!.value as number;
  expect(ids).not.toContain(lantern);
  expect(lantern).toBeCloseTo(0.05 + 3 * 0.027);
  expect(idOf(extended, "ground")).toBe(ids[0]);
});

it("creates no materials until a key is asked for", () => {
  const palette = new Palette().extend({ lantern: { color: "#f0c060" } });
  expect(idOf(palette, "ground")).toBeCloseTo(0.05);
});

it("resolves accents through the supplied lookup, with a fallback", () => {
  const palette = new Palette((index) => (index === 0 ? "#102030" : undefined));
  expect(palette.get("accent0").uniforms.uColor!.value.getHexString()).toBe("102030");
  expect(palette.get("accent9").uniforms.uColor!.value.getHexString()).toBe("c45f45");
});

it("rejects duplicate and accent-prefixed keys, and unknown lookups", () => {
  const palette = new Palette();
  expect(() => palette.extend({ brass: { color: "#fff" } })).toThrow();
  expect(() => palette.extend({ accentX: { color: "#fff" } })).toThrow();
  expect(() => palette.get("nope" as never)).toThrow();
  expect(() => palette.get("toString" as never)).toThrow();
});

it("accepts re-registering an identical swatch but not a different one under the same key", () => {
  const palette = new Palette().extend({ lantern: { color: "#f0c060" } });
  expect(() => palette.extend({ lantern: { color: "#f0c060" } })).not.toThrow();
  expect(() => palette.extend({ lantern: { color: "#000000" } })).toThrow();
});

it("refuses at compile time to build a batch whose extra keys the palette lacks", () => {
  const batch = new Batch<"stripe">();
  const plain = new Palette(); // Palette<never>: declared on its own so nothing infers "stripe" for it.
  // @ts-expect-error: a plain palette was never extended with "stripe".
  const build = () => batch.build(plain, new THREE.Group());
  expect(typeof build).toBe("function");
  const extended = new Palette().extend({ stripe: { color: "#ffffff" } });
  expect(batch.build(extended, new THREE.Group())).toEqual([]);
});

describe("enableShadows", () => {
  it("lets flat and hidden surfaces only receive, and everything else cast too", () => {
    const root = new THREE.Group();
    for (const name of ["ground", "rock", "cloud", "wall0", "trunk", "boiler"]) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry());
      mesh.name = name;
      root.add(mesh);
    }
    enableShadows(root);
    const byName = (name: string) => root.getObjectByName(name) as THREE.Mesh;
    for (const name of ["ground", "rock", "cloud"]) expect([byName(name).castShadow, byName(name).receiveShadow]).toEqual([false, true]);
    for (const name of ["wall0", "trunk", "boiler"]) expect([byName(name).castShadow, byName(name).receiveShadow]).toEqual([true, true]);
  });
});

describe("Batch chunks", () => {
  const place = (x: number, z: number) => new THREE.Matrix4().makeTranslation(x, 1, z);
  /** Three boxes far apart (three chunks) and a long strip of paving running past all of them (the wide chunk). */
  function town() {
    const batch = new Batch();
    for (const x of [-150, 0, 150]) batch.add("stone", new THREE.BoxGeometry(2, 2, 2), place(x, 0));
    batch.add("stone", new THREE.PlaneGeometry(400, 4).rotateX(-Math.PI / 2));
    batch.add("brass", new THREE.BoxGeometry(1, 1, 1), place(3, 3));
    const group = new THREE.Group();
    const meshes = batch.build(new Palette(), group);
    return { group, stone: meshes.find((mesh) => mesh.name === "stone")!, brass: meshes.find((mesh) => mesh.name === "brass")! };
  }
  /** One pass of the renderer's "about to draw you" call, with the camera's matrices brought up to date as it does. */
  function drawPass(mesh: THREE.Mesh, camera: THREE.Camera, material = mesh.material as THREE.Material): void {
    camera.updateMatrixWorld(true);
    mesh.onBeforeRender(null as never, new THREE.Scene(), camera, mesh.geometry, material, null as never);
  }
  type DrawLists = { _multiDrawCount: number; _multiDrawStarts: Int32Array; _multiDrawCounts: Int32Array; _indirectTexture: THREE.DataTexture };
  /** The last pass's draws: each an index range (whole chunks of one placement) and the instance it is drawn as. */
  const drawsOf = (mesh: THREE.BatchedMesh) => {
    const lists = mesh as unknown as DrawLists;
    const bytes = mesh.geometry.index!.array.BYTES_PER_ELEMENT;
    const ids = lists._indirectTexture.image.data as unknown as Uint32Array;
    return Array.from({ length: lists._multiDrawCount }, (_, i) => ({ start: lists._multiDrawStarts[i]! / bytes, count: lists._multiDrawCounts[i]!, instance: ids[i]! }));
  };
  /** Chunks the last pass drew, by placement (each draw may cover a run of them). */
  const chunksPer = (mesh: THREE.BatchedMesh) => {
    const { chunks } = batchPlacements(mesh);
    const ranges = Array.from({ length: chunks }, (_, id) => mesh.getGeometryRangeAt(id)!);
    const drawn = new Map<number, number>();
    for (const draw of drawsOf(mesh)) {
      const covered = ranges.filter((range) => range.start >= draw.start && range.start + range.count <= draw.start + draw.count).length;
      const placement = Math.floor(draw.instance / chunks);
      drawn.set(placement, (drawn.get(placement) ?? 0) + covered);
    }
    return drawn;
  };
  /** One pass, and how many chunks it drew in all. */
  function drawnChunks(mesh: THREE.Mesh, camera: THREE.Camera, material = mesh.material as THREE.Material): number {
    drawPass(mesh, camera, material);
    return [...chunksPer(mesh as THREE.BatchedMesh).values()].reduce((sum, count) => sum + count, 0);
  }
  /** The instance (placed chunk) each of the last pass's draws belongs to, as the shaders will look it up. */
  const drawnInstances = (mesh: THREE.BatchedMesh) => {
    const lists = mesh as unknown as { _multiDrawCount: number; _indirectTexture: THREE.DataTexture };
    return Array.from((lists._indirectTexture.image.data as unknown as Uint32Array).slice(0, lists._multiDrawCount));
  };
  const lookingAt = (x: number, z: number, fromZ: number) => {
    const camera = new THREE.PerspectiveCamera(30, 1, 0.5, 60);
    camera.position.set(x, 2, fromZ);
    camera.lookAt(x, 1, z);
    return camera;
  };

  it("builds every material as one batched mesh, whether it sits in one place or is spread over the town", () => {
    const { group, stone, brass } = town();
    expect(group.children).toHaveLength(2);
    expect(brass).toBeInstanceOf(THREE.BatchedMesh);
    expect(stone).toBeInstanceOf(THREE.BatchedMesh);
    expect(batchPlacements(stone)).toEqual({ placements: 1, chunks: 4 });
    expect(batchPlacements(brass)).toEqual({ placements: 1, chunks: 1 });
    // Every vertex is there, shared between a face's triangles (24 a box, not 36), with an index throughout.
    expect(stone.geometry.getAttribute("position").count).toBe(3 * 24 + 4);
    expect(stone.geometry.index!.count).toBe(3 * 36 + 6);
    expect(brass.geometry.index).not.toBeNull();
  });

  it("culls each chunk on its own: only what the camera can see is drawn", () => {
    const { stone } = town();
    // The first pass is three's own (it readies the batch); the passes after it are the light ones.
    drawnChunks(stone, lookingAt(150, 0, 20));
    // The box at x = 150 and the long strip passing under the camera.
    expect(drawnChunks(stone, lookingAt(150, 0, 20))).toBe(2);
    // Looking away from the town: no box, only the strip (it is long enough that its bounds reach round the camera).
    expect(drawnChunks(stone, lookingAt(150, 100, 20))).toBe(1);
    // Standing well beyond its end and looking further out: nothing at all.
    expect(drawnChunks(stone, lookingAt(400, 100, 20))).toBe(0);
    // From far above with a long reach: all three boxes and the strip.
    const above = new THREE.PerspectiveCamera(60, 2, 1, 2000);
    above.position.set(0, 400, 0);
    above.lookAt(0, 0, 0);
    expect(drawnChunks(stone, above)).toBe(4);
  });

  it("places the same chunks again elsewhere with no new geometry, and draws the copy with its own placement", () => {
    const { stone } = town();
    const vertices = stone.geometry.getAttribute("position").count;
    const copy = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(2000, 0, 0);
    expect(placeBatch(stone, copy)).toBe(1);
    expect(batchPlacements(stone)).toEqual({ placements: 2, chunks: 4 });
    // The same buffers on the graphics card: the copy is four more instances, not more vertices.
    expect(stone.geometry.getAttribute("position").count).toBe(vertices);
    expect(stone.boundingSphere!.containsPoint(new THREE.Vector3(2000, 0, 0))).toBe(true);
    // Looking down on the copy draws its four chunks and nothing of the original, each placed by the copy's matrix.
    const above = new THREE.PerspectiveCamera(60, 2, 1, 2000);
    above.position.set(2000, 400, 0);
    above.lookAt(2000, 0, 0);
    expect(drawnChunks(stone, above)).toBe(4);
    // (Matrices are kept in a float texture: compare to float precision.)
    for (const instance of drawnInstances(stone)) {
      const placed = stone.getMatrixAt(instance, new THREE.Matrix4()).elements;
      copy.elements.forEach((value, i) => expect(placed[i]).toBeCloseTo(value, 5));
    }
    // Turned a quarter: the box built at x = 150 now stands at z = -150 of the copy.
    const ray = new THREE.Raycaster(new THREE.Vector3(2000, 50, -150), new THREE.Vector3(0, -1, 0));
    expect(ray.intersectObject(stone, false)[0]?.point.y).toBeCloseTo(2, 5);
  });

  it("draws chunks lying side by side with one call, but never one call across two placements", () => {
    const { stone } = town();
    const above = new THREE.PerspectiveCamera(60, 2, 1, 2000);
    above.position.set(0, 400, 0);
    above.lookAt(0, 0, 0);
    // The whole town in view: four chunks, packed side by side, drawn at once.
    expect(drawnChunks(stone, above)).toBe(4);
    expect(drawsOf(stone)).toHaveLength(1);
    // The strip and the box at x = 150 only: not neighbours in the buffer, so two draws.
    expect(drawnChunks(stone, lookingAt(150, 0, 20))).toBe(2);
    expect(drawsOf(stone)).toHaveLength(2);
    // A copy in view too: a draw of its own, drawn with its own matrix.
    placeBatch(stone, new THREE.Matrix4().makeTranslation(300, 0, 0));
    const both = new THREE.PerspectiveCamera(60, 2, 1, 4000);
    both.position.set(150, 900, 0);
    both.lookAt(150, 0, 0);
    drawPass(stone, both);
    expect([...chunksPer(stone)]).toEqual([[0, 4], [1, 4]]);
    expect(drawsOf(stone)).toHaveLength(2);
  });

  it("hides a placement until it is shown, at the cost of one test", () => {
    const { stone } = town();
    placeBatch(stone, new THREE.Matrix4().makeTranslation(2000, 0, 0));
    setPlacementVisible(stone, 1, false);
    const above = new THREE.PerspectiveCamera(60, 2, 1, 2000);
    above.position.set(2000, 400, 0);
    above.lookAt(2000, 0, 0);
    expect(drawnChunks(stone, above)).toBe(0);
    setPlacementVisible(stone, 1, true);
    expect(drawnChunks(stone, above)).toBe(4);
  });

  it("leaves far placements out of the depth prepass, but never out of the painted pass", () => {
    const { stone } = town();
    placeBatch(stone, new THREE.Matrix4().makeTranslation(PREPASS_REACH + 800, 0, 0));
    const prepass = createDepthPrepassMaterial();
    // Over the original, both in view: both islands painted, only the near one laid down first.
    const camera = new THREE.PerspectiveCamera(80, 3, 1, 5000);
    camera.position.set(400, 300, 0);
    camera.lookAt(400, 0, 0);
    drawPass(stone, camera);
    const painted = chunksPer(stone);
    expect(painted.get(1)).toBeGreaterThan(0);
    expect(painted.get(0)).toBeGreaterThan(0);
    drawPass(stone, camera, prepass);
    const laid = chunksPer(stone);
    expect([...laid.keys()]).toEqual([0]);
    expect(laid.get(0)).toBe(painted.get(0));
    prepass.dispose();
  });

  it("draws an island the fog has all but hidden without its small parts, in the camera's view but not the sun's", () => {
    const batch = new Batch();
    // A wall (a big part) and a sash window on it (a small one), in the same place on the ground.
    batch.add("stone", new THREE.BoxGeometry(12, 9, 6), place(0, 0));
    batch.add("stone", new THREE.BoxGeometry(2.3, 2.9, 0.3), place(0, 3.2));
    const [stone] = batch.build(new Palette(), new THREE.Group());
    expect(batchPlacements(stone!)).toEqual({ placements: 1, chunks: 2 });
    placeBatch(stone!, new THREE.Matrix4().makeTranslation(1500, 0, 0));
    const camera = new THREE.PerspectiveCamera(70, 2, 1, 5000);
    camera.position.set(700, 300, 1400);
    camera.lookAt(700, 0, 0);
    try {
      setDetailReach(500);
      // Both islands are in view, some 1,600 units off: past the reach, so each keeps its wall and loses its window.
      expect(drawnChunks(stone!, camera)).toBe(2);
      setDetailReach(Infinity);
      expect(drawnChunks(stone!, camera)).toBe(4);
      // Close to the copy, its window is back; the original, far behind, stays bare.
      setDetailReach(500);
      camera.position.set(1500, 40, 60);
      camera.lookAt(1500, 0, 0);
      expect(drawnChunks(stone!, camera)).toBe(2);
      expect([...chunksPer(stone!)]).toEqual([[1, 2]]);
      // A shadow map's camera (orthographic, far up-sun) keeps every part: shadows near the walker need them.
      const sun = new THREE.OrthographicCamera(-2000, 2000, 2000, -2000, 1, 5000);
      sun.position.set(700, 2000, 0);
      sun.lookAt(700, 0, 0);
      expect(drawnChunks(stone!, sun)).toBe(4);
    } finally {
      setDetailReach(Infinity);
    }
    expect(DETAIL_RADIUS).toBeLessThan(Math.hypot(12, 9, 6) / 2);
  });

  it("can still be picked with a ray, chunk by chunk", () => {
    const { group, stone } = town();
    group.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(new THREE.Vector3(150, 50, 0), new THREE.Vector3(0, -1, 0));
    const hit = ray.intersectObject(stone, false)[0];
    expect(hit?.point.y).toBeCloseTo(2, 5);
    ray.set(new THREE.Vector3(75, 50, 0), new THREE.Vector3(0, -1, 0));
    expect(ray.intersectObject(stone, false)[0]?.point.y).toBeCloseTo(0, 5);
  });

  it("puts static scenery on the depth-prepass layer, and releases a batch only once", () => {
    const { stone, brass } = town();
    expect(stone.layers.isEnabled(DEPTH_PREPASS_LAYER)).toBe(true);
    expect(brass.layers.isEnabled(DEPTH_PREPASS_LAYER)).toBe(true);
    let released = 0;
    stone.geometry.addEventListener("dispose", () => { released += 1; });
    disposeMesh(stone);
    expect(() => disposeMesh(stone)).not.toThrow();
    expect(released).toBe(1);
    disposeMesh(brass);
  });
});
