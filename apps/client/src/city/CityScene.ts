import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { createGradeLut, IllustratedComposer, illustratedEnvironment, resetIllustratedEnvironment, type DebugView } from "@clockwork/render";
import { buildCity, handsGeometry, type BuiltCity } from "./buildCity";
import { anchorSwing, cycleMs, handAngles, tickValue } from "./clockwork";
import { createCityLayout, districtAt } from "./layout";
import { CourierController, type CourierHud, type CourierMotion } from "../courier/CourierController";
import { buildLanternfall, buildLaunchersAndGates } from "../courier/outpost";
import type { Spinner } from "./buildCity";
import { disposeMesh, enableShadows, fineReachFor, setDetailReach, setFineReach } from "./kit";
import { Sun } from "./sun";
import { SKY_COLORS, Sky } from "./sky";
import { ATMOSPHERE_RATE, blendLook, FOG_NEAR, fogOutDistance, GROUND_LIGHT, INK, londonGrade, SKY_LIGHT } from "./atmosphere";
import { buildAmbient, type BuiltAmbient } from "./ambient";
import { createHillTownWalkWorld } from "../courier/walkWorld";
import { buildResidents, type BuiltResidents } from "./residents";
import { buildAnimals, type BuiltAnimals } from "./animals";
import { GpuTimer, type GpuPass } from "./gpuTimer";
import { MotionProbe, withoutCourier, type MotionHandle } from "./motionProbe";
import { ResolutionGovernor } from "./resolution";
import { Archipelago, archipelagoPlacements, archipelagoReach, islandsAskedFor, type ArchipelagoStats, type IslandPlacement } from "./archipelago";
import type { LondonPlan } from "./londonPlan";
import type { IslandAudio, PetVoice, SoundFrame } from "./IslandAudio";
import { fit, footfalls, groundAt, hear, mixFor, PET_EARSHOT, type Listener } from "./soundscape";

export type CityMode = "title" | "explore" | "play";
export type Nudge = "left" | "right" | "up" | "down" | "in" | "out";
/** `routing`: she is walking a clicked route by herself (courier/walkTo.ts). */
export type CourierDiagnostics = { mode: "walk" | "fly"; position: number[]; taskId: string | null; stepIndex: number; done: boolean; prompt: string | null; motion: CourierMotion; routing?: boolean };
export type CityDiagnostics = {
  mode: CityMode; focused: number | null; calls: number; triangles: number; camera: number[]; target: number[]; courier: CourierDiagnostics | null;
  population: number;
  animals?: number;
  /** The islands: how many are asked for, placed, peopled and still loading (see archipelago.ts). */
  islands?: ArchipelagoStats;
  /** GPU time of the latest measured frame in milliseconds, where the browser can report it. */
  gpuMs?: number | null;
  /** Debug only: that frame's GPU milliseconds for each composer pass (they add up to gpuMs); null without them. */
  gpuPasses?: Record<GpuPass, number> | null;
  /** The drawing resolution, as a ratio of the window's own pixels. */
  pixelRatio?: number;
  /** Names of the scene's top-level parts (town, Lanternfall, launchers and gates, courier...), so tests can see what is drawn. */
  parts: string[];
};
export type CitySceneOptions = {
  onPick: (district: number | null) => void; onError: (message: string) => void; onCourierHud?: (hud: CourierHud) => void;
  /** Called once, when the town has drawn its first frame. */
  onReady?: () => void;
  /** Islands in the sea, the home island included (default: what the page's `?islands=` asks for, else one). */
  islands?: number;
  /** The island's sound, if it has one: the scene tells it each frame where the listener is, and of steps and camera moves. */
  audio?: IslandAudio;
};
/** `walkTo`: walk her to island-local (x, z) as a click would; `refuseAt`: show the refused-click × there. */
type CourierDebug = {
  teleportToObjective(): void; teleportTo(x: number, z: number): void; lookAlong(yaw: number): void;
  walkTo(x: number, z: number): boolean; refuseAt(x: number, z: number): void;
};
/**
 * Debug hooks for the islands (`?debug=1`): fly the overview to island `index` (0 is home); set how far from the camera
 * islands keep their small parts (a distance, Infinity for everywhere, or null for the default, where fog hides them).
 */
type IslandsDebug = { focus(index: number): void; farDetail(reach: number | null): void };
type CityWindow = Window & {
  __CLOCKWORK_CITY__?: () => CityDiagnostics; __CLOCKWORK_COURIER__?: CourierDebug; __CLOCKWORK_ISLANDS__?: IslandsDebug;
  __CLOCKWORK_MOTION__?: MotionHandle;
  render_game_to_text?: () => string;
};
/** The OrbitControls settings the courier camera changes; they are put back when play ends. */
type ControlsSettings = Pick<OrbitControls, "enablePan" | "minDistance" | "maxDistance" | "maxPolarAngle" | "autoRotate" | "enabled">;
type Pose = { position: THREE.Vector3; target: THREE.Vector3 };
/** Flights run on wall-clock time, so a slow frame rate never stretches them out. */
type Flight = { from: THREE.Spherical; to: THREE.Spherical; fromTarget: THREE.Vector3; toTarget: THREE.Vector3; startedAt: number; durationMs: number };

// The title view sits low enough to show the rock the town floats on.
const TITLE_TARGET = new THREE.Vector3(0, 0, 0);
const TITLE_RADIUS = 600;
const TITLE_POLAR = 1.14;
const OVERVIEW_TARGET = new THREE.Vector3(0, 20, 0);
const OVERVIEW_RADIUS = 520;
const OVERVIEW_POLAR = 1.08;
/** Camera flights swing around this point, so they never pass through the tower. */
const FLIGHT_PIVOT = new THREE.Vector3(0, 40, 0);
/**
 * The title view drops the town to the centre-bottom of the screen, under the wordmark: a fraction of the screen
 * height, on wide and on narrow screens. The loading page's sketch sits at the same spot (--island-y in boot.css).
 */
const TITLE_DROP = { wide: -0.13, narrow: -0.2 } as const;
/** The courier HUD is republished at most this often (seconds of frame time). */
const HUD_INTERVAL = 0.1;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
/** Half-size of the sun's shadow square: tight and crisp around the courier, wider in flight, the whole island otherwise. */
const SHADOW_REACH = { walk: 55, fly: 100, town: 210 } as const;
/** Seconds between shadow redraws when nothing but the clockwork moves. */
const SHADOW_REFRESH = 0.1;
/**
 * The ink: drawn lines (see @clockwork/render LineStyle) graded through the London look-up table, boiling about a
 * pixel on eights over the town. Fades, tint, weight and haze follow the camera between town and street (atmosphere.ts).
 */
const LINE_STYLE = { lines: "drawn", grade: 0, lut: 1, boil: 0.9 } as const;
/** How far the camera stands from what it looks at when the town's own sounds are gone (`far`) and when they are full (`near`). */
const SOUND_HEIGHT = { far: 420, near: 110 } as const;
/** She makes footsteps only when moving at least this fast (units a second). */
const FOOTSTEP_SPEED = 0.8;
/** Toward the sun: a mid-morning sun from the south-east-ish, low enough for long, graphic shadows. */
const SUN_DIRECTION = new THREE.Vector3(0.52, 0.6, 0.6);

export class CityScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: IllustratedComposer;
  private readonly world = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(34, 1, 2, 7000);
  private readonly controls: OrbitControls;
  private readonly city: BuiltCity;
  private readonly layout = createCityLayout();
  /** Every part that turns one tick per second: the town's gears plus Lanternfall's rim gear and lamp. */
  private readonly spinners: Spinner[];
  private readonly spinBase: number[];
  private readonly anchorBase: number;
  private readonly clock = new THREE.Clock();
  /** The last frame's requestAnimationFrame timestamp (ms); null before the first and after a hidden spell. */
  private lastFrameTime: number | null = null;
  /** The pending idle callback (or timeout) that readies the walk; see schedulePrewarm. */
  private prewarmHandle: number | null = null;
  private prewarmIdle = false;
  private disposed = false;
  /** `?frameclock=script`: step motion by the script's clock reading, as before (A/B only). */
  private readonly scriptFrameClock = new URLSearchParams(window.location.search).get("frameclock") === "script";
  private readonly sun = new Sun();
  private readonly sky = new Sky();
  private readonly ambient: BuiltAmbient;
  private readonly residents: BuiltResidents;
  private readonly animals: BuiltAnimals;
  /** Copies of the island round the home island, loaded a slice at a time (archipelago.ts). */
  private readonly archipelago: Archipelago;
  /** How far from the centre the overview may look: the home island, or every island when there are more. */
  private targetReach = 430;
  private readonly focus = new THREE.Vector3();
  private elapsed = 0;
  private shadowAge = 0;
  private shadowDrawn = false;
  private readonly raycaster = new THREE.Raycaster();
  private readonly debug: (() => CityDiagnostics) | null;
  private readonly textState = () => JSON.stringify({
    coordinates: "island-local; origin at the central square; +Y up, north -Z, east +X",
    ...this.diagnostics(),
    objective: null,
  });
  private mode: CityMode = "title";
  private focused: number | null = null;
  private flight: Flight | null = null;
  private reducedMotion = false;
  private frame = 0;
  private pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
  /** Lowers the drawing resolution when the graphics card is over its budget, and raises it again (resolution.ts). */
  private readonly governor = new ResolutionGovernor(this.pixelRatio, { floor: Math.min(0.65, this.pixelRatio), ceiling: this.pixelRatio });
  private minuteShown = -1;
  /** View offset as a fraction of the screen; eased toward its target. */
  private shift = { x: 0, y: 0 };
  private shiftTarget = { x: 0, y: 0 };
  private ready = false;
  private size = { width: 1, height: 1 };
  private courier: CourierController | null = null;
  private savedControls: ControlsSettings | null = null;
  private hudElapsed = 0;
  private courierDebug: CourierDebug | null = null;
  private islandsDebug: IslandsDebug | null = null;
  /** With `?debug=1&resolution=fixed` the resolution control stays off, so measurements compare like with like. */
  private fixedResolution = false;
  /** Debug only: how far islands keep their small parts, overriding the fog's own reach (see IslandsDebug). */
  private farDetailReach: number | null = null;
  private pointerStart: { x: number; y: number } | null = null;
  private stats = { calls: 0, triangles: 0 };
  /** The finished look's colour grade, owned here (the composer only borrows it). */
  private readonly gradeLut = createGradeLut(londonGrade);
  /** 0 = the town look, 1 = the street look; eased toward the camera's situation (see atmosphere.ts). */
  private streetLook = 0;
  private readonly gpuTimer: GpuTimer;
  /** Debug only: a row of numbers per frame for finding hitches, and the on-screen strip of frame intervals (motionProbe.ts). */
  private motion: MotionProbe | null = null;
  /** Where the sound is heard from, and what it hears, reused from frame to frame (see updateSound). */
  private readonly listener: Listener = { mode: "title", x: 0, z: 0, rightX: 1, rightZ: 0, closeness: 0 };
  private readonly soundFrame: { mix: SoundFrame["mix"]; pets: PetVoice[] } = {
    mix: { sea: 0, river: 0, garden: 0, market: 0, works: 0, bells: 0, air: 0, music: 0, band: { gain: 0, pan: 0 } }, pets: [],
  };
  /** The stride as last read (NaN while she is not walking on the ground), and how many feet have come down. */
  private stridePhase = NaN;
  private feet = 0;

  constructor(private readonly container: HTMLElement, private readonly options: CitySceneOptions) {
    const debug = new URLSearchParams(window.location.search).get("debug") === "1";
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
    const canvas = this.renderer.domElement;
    try {
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.setPixelRatio(this.pixelRatio);
      this.renderer.setClearColor(0x75bdc3, 1);
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
      // Redrawn when something worth shadowing moves (see fitSun), not blindly every frame.
      this.renderer.shadowMap.autoUpdate = false;
      // The composer renders twice per frame; reset by hand so the totals cover the whole frame.
      this.renderer.info.autoReset = false;
      canvas.setAttribute("aria-label", "Little Islands. Drag to look around; arrow keys circle the island.");
      canvas.tabIndex = 0;
      container.appendChild(canvas);
      this.composer = new IllustratedComposer(this.renderer);
      // One GPU query around each frame; under ?debug=1 one per composer pass instead, which add up to the same frame.
      this.gpuTimer = new GpuTimer(this.renderer.getContext() as WebGL2RenderingContext, debug);
      if (debug && this.gpuTimer.supported) this.composer.setPassHook((pass) => this.gpuTimer.pass(pass));
      // Drawn lines in a dark slate ink, and the whole image regraded through the London table.
      this.composer.setStyle(LINE_STYLE);
      this.composer.setInk(new THREE.Color(INK));
      this.composer.setGradeLut(this.gradeLut);
      // Buildings stand behind buildings: lay the scenery's depth down first, so each pixel is painted once.
      this.composer.setDepthPrepass(true);
      // And smooth the stair-steps off slanted lines and roof edges as the last step.
      this.composer.setSmoothing(true);
      this.applyLook();
      // The painted dome is the sky; the far fog matches its horizon so distant islands melt into it.
      this.world.add(this.sky.dome);
      illustratedEnvironment.uFogFar.value.set(SKY_COLORS.horizon);
      illustratedEnvironment.uFogNear.value.set(FOG_NEAR);
      illustratedEnvironment.uSkyLight.value.copy(SKY_LIGHT);
      illustratedEnvironment.uGroundLight.value.copy(GROUND_LIGHT);
      this.city = buildCity(this.layout);
      this.world.add(this.city.group);
      // Lanternfall, the home launcher and both landing gates share the town's palette, so they cost no new surface ids.
      const outposts = this.layout.plan ? [] : [buildLanternfall(this.city.palette), buildLaunchersAndGates(this.city.palette)];
      for (const outpost of outposts) this.world.add(outpost.group);
      for (const root of [this.city.group, ...outposts.map((outpost) => outpost.group)]) enableShadows(root);
      // Grass, pennants, birds and chimney smoke (their own shadow settings: only the pennants cast).
      this.ambient = buildAmbient(this.city.palette, createHillTownWalkWorld(this.layout), this.layout);
      this.world.add(this.ambient.group);
      this.residents = buildResidents(this.city.palette, this.layout);
      this.world.add(this.residents.group);
      this.animals = buildAnimals(this.city.palette, this.layout);
      this.world.add(this.animals.group);
      const placements = archipelagoPlacements(options.islands ?? islandsAskedFor(window.location.search));
      this.archipelago = new Archipelago({
        world: this.world, city: this.city, ambient: this.ambient, residents: this.residents, animals: this.animals, placements,
      });
      if (placements.length > 1) this.targetReach = archipelagoReach(placements);
      this.world.add(...this.sun.objects);
      illustratedEnvironment.uSunDirection.value.copy(SUN_DIRECTION);
      this.spinners = [...this.city.spinners, ...outposts.flatMap((outpost) => outpost.spinners)];
      this.spinBase = this.spinners.map((spinner) => spinner.object.rotation[spinner.axis]);
      this.anchorBase = this.city.anchor?.rotation.z ?? 0;
      this.camera.position.setFromSphericalCoords(TITLE_RADIUS * this.reach(), TITLE_POLAR, -0.8).add(TITLE_TARGET);
      this.controls = new OrbitControls(this.camera, canvas);
      Object.assign(this.controls, {
        enableDamping: true, dampingFactor: 0.08, minDistance: 35, maxDistance: 800, minPolarAngle: 0.3, maxPolarAngle: 1.36,
        screenSpacePanning: false, rotateSpeed: 0.6, zoomSpeed: 0.8, panSpeed: 0.6, autoRotateSpeed: 0.35,
      });
      this.controls.target.copy(TITLE_TARGET);
    } catch (error) {
      this.renderer.dispose();
      canvas.remove();
      throw error;
    }
    this.controls.addEventListener("start", this.cancelFlight);
    canvas.addEventListener("pointerdown", this.onPointerDown);
    canvas.addEventListener("pointerup", this.onPointerUp);
    canvas.addEventListener("webglcontextlost", this.onContextLost);
    window.addEventListener("resize", this.resize);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.debug = debug ? () => this.diagnostics() : null;
    (window as CityWindow).render_game_to_text = this.textState;
    if (this.debug) {
      this.courierDebug = this.createCourierDebug();
      (window as CityWindow).__CLOCKWORK_CITY__ = this.debug;
      (window as CityWindow).__CLOCKWORK_COURIER__ = this.courierDebug;
      this.fixedResolution = new URLSearchParams(window.location.search).get("resolution") === "fixed";
      this.islandsDebug = {
        focus: (index) => this.focusIsland(index),
        farDetail: (reach) => { this.farDetailReach = reach; this.applyLook(); },
      };
      (window as CityWindow).__CLOCKWORK_ISLANDS__ = this.islandsDebug;
      // The strip of frame intervals shows unless `?strip=0`; each frame's GPU times per pass land on its row.
      const strip = new URLSearchParams(window.location.search).get("strip") !== "0";
      const motion = new MotionProbe({ passes: this.gpuTimer.supported, strip: strip ? document : null });
      this.gpuTimer.onFrame = (frame, ms) => motion.resolvePasses(frame, ms);
      this.motion = motion;
      (window as CityWindow).__CLOCKWORK_MOTION__ = motion.handle;
    }
    this.applyMode();
    this.resize();
    this.shift = { ...this.shiftTarget };
    this.applyShift();
    this.animate();
  }

  get canvas() { return this.renderer.domElement; }

  /** What the map draws: the town's plan, where every island sits, and where the walker is (in play only). */
  chart(): { plan: LondonPlan | null; islands: readonly IslandPlacement[]; walker: { x: number; z: number } | null } {
    const at = this.mode === "play" ? this.courier?.position() ?? null : null;
    return { plan: this.layout.plan ?? null, islands: this.archipelago.placements, walker: at ? { x: at.x, z: at.z } : null };
  }

  setMode(mode: CityMode) {
    if (mode === this.mode) return;
    const previous = this.mode;
    const previousFocus = this.focused;
    const leavingPlay = previous === "play";
    this.mode = mode;
    // A new view loads and compiles new things: the resolution control starts measuring afresh.
    this.governor?.reset();
    this.focused = null;
    // Every change of view is a sweep of the camera; setting out on foot also rings in.
    this.options.audio?.play("whoosh");
    if (mode === "play") this.options.audio?.play("arrive");
    if (mode === "play") {
      try {
        this.enterPlay();
      } catch (error) {
        this.abandonPlay(previous, previousFocus, error);
        return;
      }
      this.applyMode();
      // The courier camera is not offset, so there is no slide from the title's dropped view.
      this.shift = { ...this.shiftTarget };
      this.applyShift();
      return;
    }
    if (leavingPlay) this.leavePlay();
    this.applyMode();
    this.flyTo(mode === "title"
      ? this.orbitPose(TITLE_RADIUS * this.reach(), TITLE_POLAR, TITLE_TARGET)
      : this.orbitPose(OVERVIEW_RADIUS * this.reach(), OVERVIEW_POLAR, OVERVIEW_TARGET));
  }

  /** Restart the round; only meaningful while playing. */
  restartRound() {
    if (this.mode !== "play" || !this.courier) return;
    this.courier.start();
    this.hudElapsed = 0;
    this.options.onCourierHud?.(this.courier.hud());
  }

  /** Starting play threw: put the scene back as it was and tell the player. */
  private abandonPlay(previous: CityMode, previousFocus: number | null, error: unknown) {
    try { this.courier?.dispose(); } catch { /* the controller is being discarded */ }
    this.courier = null;
    if (this.savedControls) Object.assign(this.controls, this.savedControls);
    this.savedControls = null;
    this.mode = previous;
    this.focused = previousFocus;
    this.applyMode();
    this.options.onError(`Could not start the round: ${error instanceof Error ? error.message : String(error)}`);
  }

  private createCourierDebug(): CourierDebug {
    return {
      teleportToObjective: () => { if (this.mode === "play") this.courier?.teleportToObjective(); },
      teleportTo: (x, z) => { if (this.mode === "play") this.courier?.teleportTo(x, z); },
      lookAlong: (yaw) => { if (this.mode === "play") this.courier?.setCameraYaw(yaw); },
      walkTo: (x, z) => this.mode === "play" && (this.courier?.walkTo(x, z) ?? false),
      refuseAt: (x, z) => { if (this.mode === "play") this.courier?.refuseAt(x, z); },
    };
  }

  /** Fly the overview to island `index` (0 is the home island), the whole island in view as the overview shows home. */
  focusIsland(index: number) {
    if (this.mode !== "explore") return;
    const placement = this.archipelago.placements[index];
    if (!placement) return;
    this.focused = null;
    this.updateShiftTarget();
    this.options.audio?.play("whoosh");
    const target = new THREE.Vector3(placement.x, OVERVIEW_TARGET.y, placement.z);
    this.flyTo(this.orbitPose(OVERVIEW_RADIUS * this.reach(), OVERVIEW_POLAR, target));
  }

  /** Pause or resume courier input (guide open, round complete). A no-op without a controller. */
  setCourierSuspended(suspended: boolean): void {
    this.courier?.setSuspended(suspended);
  }

  private enterPlay() {
    const controls = this.controls;
    this.flight = null;
    this.savedControls = {
      enablePan: controls.enablePan, minDistance: controls.minDistance, maxDistance: controls.maxDistance,
      maxPolarAngle: controls.maxPolarAngle, autoRotate: controls.autoRotate, enabled: controls.enabled,
    };
    this.courier ??= this.createCourier();
    this.hudElapsed = 0;
    this.courier.start();
  }

  private createCourier(): CourierController {
    return new CourierController({
      layout: this.layout,
      freeRoam: !!this.layout.plan,
      world: this.world, camera: this.camera, controls: this.controls, palette: this.city.palette, canvas: this.canvas, reducedMotion: () => this.reducedMotion,
      people: (x, z, radius) => this.residents.blocks(x, z, radius) || (this.animals?.blocks?.(x, z, radius) ?? false)
        || (this.archipelago?.blocks(x, z, radius) ?? false),
      onJump: () => this.options.audio?.play("jump"),
      onLand: () => this.options.audio?.play("land"),
    });
  }

  /**
   * Ready the walk before it is asked for: once the title is up and the page is idle, build the courier and have her
   * shaders compiled in the background. Setting out then neither builds her inside the click nor stalls the first
   * frames while the driver compiles (measured: about 0.2 s and 3.9 s). `?prewarm=0` leaves it all to the click (A/B).
   */
  private schedulePrewarm() {
    if (new URLSearchParams(window.location.search).get("prewarm") === "0") return;
    const run = () => { this.prewarmHandle = null; this.prewarmWalk(); };
    const idle = (window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number }).requestIdleCallback;
    this.prewarmHandle = idle ? idle(run, { timeout: 2500 }) : Number(setTimeout(run, 1000));
    this.prewarmIdle = !!idle;
  }

  private prewarmWalk() {
    if (this.disposed || this.courier || this.mode === "play") return;
    try {
      this.courier = this.createCourier();
    } catch {
      // Setting out will try again, and say what went wrong.
      this.courier = null;
      return;
    }
    // Her figure and dust, and everything already in the world that the title view has not drawn yet: the townsfolk
    // and pets (one shared skinned material, first drawn when she walks near them).
    for (const object of [...this.courier.walkObjects(), this.world]) {
      this.composer.compileAsync(object, this.camera, this.world).catch(() => { /* the first frame compiles it instead */ });
    }
    this.prewarmShadowDepth([...this.courier.walkObjects(), this.world]);
    this.warmRoutes();
  }

  /** Ready the click-a-spot route search in idle time, 3 ms a slice, so the first click is as quick as the rest. */
  private warmRoutes() {
    const idle = (window as Window & { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number }).requestIdleCallback;
    const slice = () => {
      this.prewarmHandle = null;
      if (this.disposed || !this.courier) return;
      if (this.courier.warmRoutes(3)) return;
      this.prewarmHandle = idle ? idle(slice, { timeout: 1000 }) : Number(setTimeout(slice, 50));
      this.prewarmIdle = !!idle;
    };
    slice();
  }

  /**
   * The sun's shadow pass draws skinned figures with a skinned variant of three's depth material, compiled the first
   * time she (or anyone skinned) casts a shadow: another second and more on the click. Compile it now, the same way the
   * shadow pass will ask for it: a stand-in sharing each skinned mesh's geometry and skeleton, wearing a depth
   * material on the face the shadow pass picks (WebGLShadowMap: the opposite of a one-sided material's), with the
   * sun's shadow map bound. Programs are shared by everything with the same settings, so one per distinct setting is
   * enough; the stand-in materials are kept, as disposing them would throw the program away again.
   */
  private prewarmShadowDepth(roots: readonly THREE.Object3D[]) {
    let sun: THREE.DirectionalLight | null = null;
    this.world.traverse((object) => {
      const light = object as THREE.DirectionalLight;
      if (!sun && light.isDirectionalLight && light.castShadow && light.shadow.map) sun = light;
    });
    // Under the WebGL renderer a light's shadow map is a WebGLRenderTarget.
    const map = (sun as THREE.DirectionalLight | null)?.shadow.map as THREE.WebGLRenderTarget | null | undefined;
    if (!map) return;
    const opposite: Record<number, THREE.Side> = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };
    const done = new Set<THREE.Side>();
    for (const root of roots) root.traverse((object) => {
      const mesh = object as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh || !mesh.castShadow || Array.isArray(mesh.material)) return;
      const material = mesh.material as THREE.Material;
      const side = material.shadowSide ?? opposite[material.side] ?? THREE.BackSide;
      if (done.has(side)) return;
      done.add(side);
      const depth = new THREE.MeshDepthMaterial();
      depth.side = side;
      this.shadowPrewarm.push(depth);
      const stand = new THREE.SkinnedMesh(mesh.geometry, depth);
      stand.bind(mesh.skeleton, mesh.bindMatrix);
      const previous = this.renderer.getRenderTarget();
      this.renderer.setRenderTarget(map);
      try {
        this.renderer.compileAsync(stand, this.camera, this.world).catch(() => { /* the shadow pass compiles it instead */ });
      } finally {
        this.renderer.setRenderTarget(previous);
      }
    });
  }
  /** Depth materials compiled ahead for the shadow pass (see prewarmShadowDepth); kept so their programs stay. */
  private readonly shadowPrewarm: THREE.Material[] = [];

  private leavePlay() {
    this.courier?.stop();
    if (this.savedControls) Object.assign(this.controls, this.savedControls);
    this.savedControls = null;
  }

  /** One frame of play: the courier moves and the camera follows; the HUD is published at most ten times a second. */
  private stepPlay(dt: number) {
    // The courier controller owns the camera in play (its follow camera while walking, the chase camera in flight)
    // and switches the orbit controls off. Updating them here would fight it, and the town clamp (r 430) would drag
    // the view off a courier standing at the launcher (r 444).
    this.courier?.update(dt);
    this.hudElapsed += dt;
    if (this.hudElapsed >= HUD_INTERVAL) {
      this.hudElapsed -= HUD_INTERVAL;
      // A long frame must not queue a burst of publishes.
      if (this.hudElapsed >= HUD_INTERVAL) this.hudElapsed = 0;
      if (this.courier) this.options.onCourierHud?.(this.courier.hud());
    }
  }

  /** Fly to a district, or back to the whole town with null. */
  focusDistrict(index: number | null) {
    if (this.mode !== "explore") return;
    if (index !== this.focused) {
      this.options.audio?.play(index === null ? "zoomOut" : "zoomIn");
      if (index !== null) this.options.audio?.play("select");
    }
    this.focused = index;
    this.updateShiftTarget();
    this.flyTo(index === null ? this.orbitPose(OVERVIEW_RADIUS * this.reach(), OVERVIEW_POLAR, OVERVIEW_TARGET) : this.districtPose(index));
  }

  /** Portrait screens see less sideways, so every preset view stands further back there. */
  private reach(): number {
    return this.container.clientWidth < this.container.clientHeight ? 1.5 : 1;
  }

  setReducedMotion(value: boolean) {
    this.reducedMotion = value;
    this.applyMode();
    if (value && this.flight) { this.flight.startedAt = -Infinity; this.stepFlight(performance.now()); }
  }

  setDebugView(view: DebugView) { this.composer.setDebugView(view); }

  nudge(direction: Nudge) {
    if (this.mode !== "explore") return;
    this.flight = null;
    const spherical = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
    if (direction === "left") spherical.theta -= 0.12;
    if (direction === "right") spherical.theta += 0.12;
    if (direction === "up") spherical.phi -= 0.06;
    if (direction === "down") spherical.phi += 0.06;
    if (direction === "in") spherical.radius *= 0.88;
    if (direction === "out") spherical.radius /= 0.88;
    spherical.phi = THREE.MathUtils.clamp(spherical.phi, this.controls.minPolarAngle, this.controls.maxPolarAngle);
    spherical.radius = THREE.MathUtils.clamp(spherical.radius, this.controls.minDistance, this.controls.maxDistance);
    this.camera.position.setFromSpherical(spherical).add(this.controls.target);
    this.controls.update();
  }

  diagnostics(): CityDiagnostics {
    return { mode: this.mode, focused: this.focused, calls: this.stats.calls, triangles: this.stats.triangles,
      population: this.residents.agents.length,
      animals: this.animals?.agents.length ?? 0,
      islands: this.archipelago?.stats,
      gpuMs: this.gpuTimer?.latest ?? null,
      // Debug only, so render_game_to_text outside ?debug=1 reads as it did before the per-pass timers.
      ...(this.debug ? { gpuPasses: this.gpuTimer?.passes() ?? null } : {}),
      pixelRatio: this.pixelRatio,
      camera: this.camera.position.toArray(), target: this.controls.target.toArray(), courier: this.courierDiagnostics(),
      parts: this.world.children.map((child) => child.name).filter((name) => name.length > 0) };
  }

  private courierDiagnostics(): CourierDiagnostics | null {
    if (this.mode !== "play" || !this.courier) return null;
    const { mode, position, task, prompt } = this.courier.snapshot();
    return { mode, position: [position.x, position.y, position.z], taskId: this.layout.plan ? null : task.taskId, stepIndex: this.layout.plan ? 0 : task.stepIndex, done: this.layout.plan ? false : task.done, prompt: this.layout.plan ? null : prompt, motion: this.courier.motion(), routing: this.courier.routing };
  }

  private applyMode() {
    if (this.mode === "play") {
      // The courier controller owns the camera and the controls while playing.
      this.updateShiftTarget();
      this.applyShift();
      return;
    }
    this.controls.enabled = this.mode === "explore";
    this.controls.autoRotate = this.mode === "title" && !this.reducedMotion;
    // The title camera stands further back than anyone may zoom out while exploring.
    this.controls.maxDistance = this.layout.plan ? (this.mode === "title" ? 1000 : 800) : (this.mode === "title" ? 2600 : 1800);
    this.updateShiftTarget();
    this.applyShift();
  }

  private updateShiftTarget() {
    const { width } = this.size;
    const narrow = width < 700;
    this.shiftTarget = {
      x: 0,
      // Drop the title town under the wordmark; lift a focused landmark above its district card.
      y: this.mode === "title" ? (narrow ? TITLE_DROP.narrow : TITLE_DROP.wide) : this.focused !== null ? (narrow ? 0.2 : 0.12) : 0,
    };
    if (this.reducedMotion) this.shift = { ...this.shiftTarget };
  }

  private applyShift() {
    const { width, height } = this.size;
    if (Math.abs(this.shift.x) < 0.0005 && Math.abs(this.shift.y) < 0.0005) {
      this.shift = { x: 0, y: 0 };
      if (this.camera.view?.enabled) this.camera.clearViewOffset();
    } else {
      this.camera.setViewOffset(width, height, this.shift.x * width, this.shift.y * height, width, height);
    }
  }

  private orbitPose(radius: number, polar: number, target: THREE.Vector3): Pose {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const azimuth = Math.atan2(offset.x, offset.z);
    return { position: new THREE.Vector3().setFromSphericalCoords(radius, polar, azimuth).add(target), target: target.clone() };
  }

  /** Look at a district from just outside it, with the clock tower behind. */
  private districtPose(index: number): Pose {
    const point = this.city.focusPoints[index];
    if (!point) return this.orbitPose(OVERVIEW_RADIUS, OVERVIEW_POLAR, OVERVIEW_TARGET);
    const rotation = this.layout.landmarks[index]?.rotation;
    const outward = rotation === undefined ? new THREE.Vector3(point.x, 0, point.z).normalize()
      : new THREE.Vector3(Math.sin(rotation), 0, Math.cos(rotation));
    const reach = this.reach();
    const target = point.clone().addScaledVector(outward, -12).add(new THREE.Vector3(0, 6, 0));
    return { position: target.clone().addScaledVector(outward, 85 * reach).add(new THREE.Vector3(0, 55 * reach, 0)), target };
  }

  private flyTo(pose: Pose) {
    if (this.reducedMotion) {
      this.flight = null;
      this.camera.position.copy(pose.position);
      this.controls.target.copy(pose.target);
      this.controls.update();
      return;
    }
    const from = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(FLIGHT_PIVOT));
    const to = new THREE.Spherical().setFromVector3(pose.position.clone().sub(FLIGHT_PIVOT));
    to.theta = from.theta + THREE.MathUtils.euclideanModulo(to.theta - from.theta + Math.PI, Math.PI * 2) - Math.PI;
    this.flight = { from, to, fromTarget: this.controls.target.clone(), toTarget: pose.target.clone(), startedAt: performance.now(), durationMs: 1500 };
  }

  private stepFlight(now: number) {
    const flight = this.flight;
    if (!flight) return;
    const t = easeInOut(THREE.MathUtils.clamp((now - flight.startedAt) / flight.durationMs, 0, 1));
    const lerp = THREE.MathUtils.lerp;
    const spherical = new THREE.Spherical(lerp(flight.from.radius, flight.to.radius, t), lerp(flight.from.phi, flight.to.phi, t), lerp(flight.from.theta, flight.to.theta, t));
    this.camera.position.setFromSpherical(spherical).add(FLIGHT_PIVOT);
    this.controls.target.lerpVectors(flight.fromTarget, flight.toTarget, t);
    this.camera.lookAt(this.controls.target);
    if (t >= 1) { this.flight = null; this.controls.update(); }
  }

  private cancelFlight = () => { this.flight = null; };

  private keepTargetInTown() {
    const target = this.controls.target;
    const radius = Math.hypot(target.x, target.z);
    if (radius > this.targetReach) { target.x *= this.targetReach / radius; target.z *= this.targetReach / radius; }
    target.y = THREE.MathUtils.clamp(target.y, 0, 150);
  }

  private onPointerDown = (event: PointerEvent) => {
    this.pointerStart = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
  };

  private onPointerUp = (event: PointerEvent) => {
    const start = this.pointerStart;
    this.pointerStart = null;
    if (!start || this.mode !== "explore" || event.button !== 0) return;
    // A drag looks around; only a still click picks a district.
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) return;
    const rect = this.canvas.getBoundingClientRect();
    const pointer = new THREE.Vector2((event.clientX - rect.left) / rect.width * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.city.pickables, false)[0];
    // Districts are the home island's; a copy out on the sea is looked at, not picked.
    if (!hit || (this.archipelago && this.archipelago.islandAt(hit.point.x, hit.point.z) !== 0)) return;
    const district = districtAt(hit.point.x, hit.point.z);
    this.focusDistrict(district);
    this.options.onPick(district);
  };

  /** Hands move once a minute; every gear moves one tick per second. */
  private updateClockwork(now: number) {
    if (this.layout.plan) return;
    const minute = Math.floor(now / 60_000);
    if (minute !== this.minuteShown) {
      this.minuteShown = minute;
      const angles = handAngles(new Date(now));
      const previous = this.city.hands.geometry;
      this.city.hands.geometry = handsGeometry(this.city.faces, angles.hour, angles.minute);
      previous.dispose();
    }
    if (this.reducedMotion) return;
    const cycle = cycleMs(now);
    const ticks = tickValue(cycle);
    this.spinners.forEach((spinner, index) => {
      spinner.object.rotation[spinner.axis] = (this.spinBase[index] ?? 0) + ticks * spinner.step;
    });
    if (this.city.anchor) this.city.anchor.rotation.z = this.anchorBase + anchorSwing(cycle);
  }

  /** One frame; `time` is the requestAnimationFrame timestamp (absent on the very first, called directly). */
  private animate = (time?: number) => {
    // Debug only: the frame's script time is measured for the motion probe.
    const began = this.motion ? performance.now() : 0;
    this.frame = requestAnimationFrame(this.animate);
    // When the script got round to reading the clock: it wanders by a couple of milliseconds from frame to frame with
    // the work done before it. The resolution control judges load by it, as it always has.
    const scriptDt = this.clock.getDelta();
    // Motion steps by the gap between the frames' own timestamps instead, which is exactly how long each frame is on
    // screen: stepping by the script's reading moved her up to a tenth too far or too short on evenly paced frames
    // (measured with the motion probe), a judder no frame counter shows. `?frameclock=script` restores it for A/B.
    const presented = time !== undefined && this.lastFrameTime !== null && time > this.lastFrameTime ? (time - this.lastFrameTime) / 1000 : null;
    this.lastFrameTime = time ?? null;
    const rawDt = this.scriptFrameClock || presented === null ? scriptDt : presented;
    const dt = Math.min(rawDt, 0.2);
    if (this.mode === "play") this.stepPlay(dt);
    else if (this.flight) this.stepFlight(performance.now());
    else { this.controls.update(dt); if (this.mode === "explore") this.keepTargetInTown(); }
    if (this.shift.x !== this.shiftTarget.x || this.shift.y !== this.shiftTarget.y) {
      const ease = 1 - Math.exp(-5 * dt);
      for (const axis of ["x", "y"] as const) {
        this.shift[axis] += (this.shiftTarget[axis] - this.shift[axis]) * ease;
        if (Math.abs(this.shift[axis] - this.shiftTarget[axis]) < 0.0005) this.shift[axis] = this.shiftTarget[axis];
      }
      this.applyShift();
    }
    this.updateClockwork(Date.now());
    if (!this.reducedMotion) this.elapsed += dt;
    illustratedEnvironment.uTime.value = this.elapsed;
    this.ambient.update(this.elapsed, this.reducedMotion);
    // Walkers make way for the courier while she is on foot in the town.
    this.residents.update(this.elapsed, this.reducedMotion, this.camera.position, this.mode === "play" ? this.courier?.position() ?? null : null);
    this.animals.update(this.elapsed, this.reducedMotion, this.camera.position);
    this.archipelago.update(this.elapsed, this.reducedMotion, this.camera, this.mode === "play" ? this.courier?.position() ?? null : null);
    this.updateSound();
    this.fitSun(dt);
    this.renderer.info.reset();
    this.sky.update(this.camera, this.elapsed, this.pixelRatio);
    // The scene clock stops under reduced motion, so the line boil holds still with it.
    this.composer.setTime(this.elapsed);
    // Stable ink while walking: the deliberate eight-frame line boil otherwise looks like motion judder.
    this.composer.setStyle({ boil: this.mode === "play" ? 0 : LINE_STYLE.boil });
    this.easeLook(dt);
    // And far enough off that they would be specks, without their finest parts (kit.ts FINE_RADIUS).
    setFineReach(this.farDetailReach ?? fineReachFor(this.camera.fov, this.size.height * this.pixelRatio));
    // Under ?debug=1 the frame's GPU times carry its number, so they find its row in the motion probe when they arrive.
    this.gpuTimer.begin(this.motion?.nextFrame);
    this.composer.render(this.world, this.camera, [{ scene: this.sky.overlay, camera: this.camera }]);
    this.gpuTimer.end();
    this.stats = { calls: this.renderer.info.render.calls, triangles: this.renderer.info.render.triangles };
    this.adaptResolution(scriptDt);
    if (!this.ready) { this.ready = true; this.options.onReady?.(); this.schedulePrewarm(); }
    if (this.motion) this.recordMotion(this.motion, time ?? began, rawDt, dt, began);
  };

  /** Debug only: the frame's row for the motion probe (motionProbe.ts says what each number means). */
  private recordMotion(motion: MotionProbe, time: number, rawDt: number, dt: number, began: number) {
    const row = motion.row;
    row.t = time;
    if (motion.recording) {
      row.rawDt = rawDt;
      row.dt = dt;
      row.gpuMs = this.gpuTimer.latest ?? -1;
      row.ratio = this.pixelRatio;
      row.programs = this.renderer.info.programs?.length ?? 0;
      row.mode = this.mode === "play" ? 2 : this.mode === "explore" ? 1 : 0;
      row.camX = this.camera.position.x;
      row.camY = this.camera.position.y;
      row.camZ = this.camera.position.z;
      const courier = this.mode === "play" ? this.courier : null;
      if (courier) courier.probeInto(row);
      else withoutCourier(row);
      row.scriptMs = performance.now() - began;
    }
    motion.record(row);
  }

  /**
   * What the island sounds like this frame (soundscape.ts): heard from the courier while walking, and otherwise from
   * the point the camera looks at, thinner the higher the camera stands. Places are found in the island's own
   * coordinates, so a copy out on the sea sounds as the home island does.
   */
  private updateSound() {
    const audio = this.options.audio;
    const plan = this.layout.plan;
    if (!audio || !plan) return;
    const walker = this.mode === "play" && this.courier?.mode === "walk" ? this.courier : null;
    const at = walker ? walker.position() : this.controls.target;
    const island = this.archipelago.nearestIsland(at.x, at.z);
    const cos = Math.cos(island.rotation), sin = Math.sin(island.rotation);
    const dx = at.x - island.x, dz = at.z - island.z;
    const listener = this.listener;
    listener.mode = this.mode;
    listener.x = cos * dx - sin * dz;
    listener.z = sin * dx + cos * dz;
    // The camera's right-hand side on the ground, turned into the island's frame like the position.
    const rx = this.camera.matrixWorld.elements[0] ?? 1, rz = this.camera.matrixWorld.elements[2] ?? 0;
    const length = Math.hypot(rx, rz) || 1;
    listener.rightX = (cos * rx - sin * rz) / length;
    listener.rightZ = (sin * rx + cos * rz) / length;
    listener.closeness = walker ? 1 : fit(this.camera.position.distanceTo(this.controls.target), SOUND_HEIGHT.far, SOUND_HEIGHT.near, 0, 1);
    const frame = this.soundFrame;
    mixFor(listener, plan, frame.mix);
    const pets = this.animals.agents;
    for (let i = 0; i < pets.length; i += 1) {
      const pet = pets[i]!;
      const voice = frame.pets[i] ??= { id: pet.id, species: pet.species, heard: { gain: 0, pan: 0 } };
      hear(listener, pet.x, pet.z, PET_EARSHOT.ref, PET_EARSHOT.max, voice.heard);
      voice.heard.gain *= listener.closeness;
    }
    audio.update(frame);

    if (!walker || walker.airborne) { this.stridePhase = NaN; return; }
    const motion = walker.motion();
    if (motion.speed >= FOOTSTEP_SPEED && footfalls(this.stridePhase, motion.phase) > 0) {
      this.feet += 1;
      audio.footstep(groundAt(listener.x, listener.z, plan), motion.run, this.feet & 1);
    }
    this.stridePhase = motion.phase;
  }

  /** Ease the air and the ink toward the street look while walking, and the town look otherwise (atmosphere.ts). */
  private easeLook(dt: number) {
    const target = this.mode === "play" && this.courier?.mode === "walk" ? 1 : 0;
    if (this.streetLook === target) return;
    const step = this.reducedMotion ? 1 : 1 - Math.exp(-ATMOSPHERE_RATE * Math.max(0, dt));
    this.streetLook += (target - this.streetLook) * step;
    if (Math.abs(this.streetLook - target) < 0.002) this.streetLook = target;
    this.applyLook();
  }

  private applyLook() {
    const look = blendLook(this.streetLook);
    illustratedEnvironment.uFogDensity.value = look.fogDensity;
    // Islands the fog has all but hidden are drawn without their small parts (kit.ts DETAIL_RADIUS).
    setDetailReach(this.farDetailReach ?? fogOutDistance(look.fogDensity));
    this.composer.setStyle(look.line);
    this.composer.setThickness(look.thickness);
  }

  /** Shadows where they matter: around the courier (or the plane) while playing, over the whole island otherwise. */
  private fitSun(dt: number) {
    const playing = this.mode === "play" && this.courier !== null;
    if (playing) {
      this.courier!.focusPoint(this.focus);
      this.sun.follow(this.focus, this.courier!.mode === "fly" ? SHADOW_REACH.fly : SHADOW_REACH.walk);
    } else {
      // The whole of whichever island the overview is looking at: the home island, or a copy it was flown to.
      const island = this.archipelago?.nearestIsland(this.controls.target.x, this.controls.target.z);
      this.sun.follow(this.focus.set(island?.x ?? 0, 0, island?.z ?? 0), SHADOW_REACH.town);
    }
    // While playing the courier (or plane) moves every frame. Over the town only gears and pennants move, once a
    // tick at most, so a few refreshes a second are plenty.
    this.shadowAge += dt;
    if (playing || this.shadowAge >= SHADOW_REFRESH || !this.shadowDrawn) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowAge = 0;
      this.shadowDrawn = true;
    }
  }

  /** Follow the graphics card's real load (or, failing that, the frame rate): softer when over budget, sharp when not. */
  private adaptResolution(dt: number) {
    if (this.fixedResolution) return;
    this.governor.setCeiling(Math.min(window.devicePixelRatio || 1, 1.5));
    const next = this.governor.frame(dt, this.gpuTimer.latest);
    if (next === null) return;
    this.pixelRatio = next;
    this.renderer.setPixelRatio(next);
    this.resize();
  }

  private resize = () => {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.size = { width, height };
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.composer.resize(width, height, this.pixelRatio);
    this.updateShiftTarget();
    this.applyShift();
  };

  private onVisibility = () => {
    if (document.hidden) this.clock.stop(); else this.clock.start();
    // The first frame back steps by the restarted clock, not by the whole time away.
    this.lastFrameTime = null;
    // Frames around a hidden spell say nothing about the load.
    this.governor.reset();
  };

  private onContextLost = (event: Event) => {
    event.preventDefault();
    cancelAnimationFrame(this.frame);
    this.courier?.stop();
    this.options.onError("The graphics context was lost. Reload the page to see the town again.");
  };

  dispose() {
    this.disposed = true;
    if (this.prewarmHandle !== null) {
      const cancelIdle = (window as Window & { cancelIdleCallback?: (handle: number) => void }).cancelIdleCallback;
      if (this.prewarmIdle && cancelIdle) cancelIdle(this.prewarmHandle); else clearTimeout(this.prewarmHandle);
      this.prewarmHandle = null;
    }
    cancelAnimationFrame(this.frame);
    window.removeEventListener("resize", this.resize);
    document.removeEventListener("visibilitychange", this.onVisibility);
    const canvas = this.canvas;
    canvas.removeEventListener("pointerdown", this.onPointerDown);
    canvas.removeEventListener("pointerup", this.onPointerUp);
    canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.controls.removeEventListener("start", this.cancelFlight);
    // A throwing controller must not leak the renderer, the canvas or the debug hooks below.
    try { this.courier?.dispose(); } catch (error) { console.warn("Courier cleanup failed", error); }
    this.courier = null;
    this.archipelago?.dispose();
    this.controls.dispose();
    const materials = new Set<THREE.Material>();
    this.world.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      disposeMesh(object);
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
    });
    materials.forEach((material) => material.dispose());
    this.sun?.dispose();
    this.sky?.dispose();
    resetIllustratedEnvironment();
    setDetailReach(Infinity);
    setFineReach(Infinity);
    this.residents.dispose();
    this.animals?.dispose();
    this.composer.dispose();
    this.gpuTimer?.dispose();
    this.motion?.dispose();
    this.gradeLut.dispose();
    this.renderer.dispose();
    canvas.remove();
    const target = window as CityWindow;
    if (this.debug && target.__CLOCKWORK_CITY__ === this.debug) delete target.__CLOCKWORK_CITY__;
    if (target.render_game_to_text === this.textState) delete target.render_game_to_text;
    if (this.courierDebug && target.__CLOCKWORK_COURIER__ === this.courierDebug) delete target.__CLOCKWORK_COURIER__;
    if (this.islandsDebug && target.__CLOCKWORK_ISLANDS__ === this.islandsDebug) delete target.__CLOCKWORK_ISLANDS__;
    if (this.motion && target.__CLOCKWORK_MOTION__ === this.motion.handle) delete target.__CLOCKWORK_MOTION__;
  }
}
