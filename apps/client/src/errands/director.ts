import * as THREE from "three";
import type { AnimalAgent } from "../city/animals";
import type { OneShot } from "../city/IslandAudio";
import type { MaterialSource } from "../city/kit";
import type { CityLayout } from "../city/layout";
import type { ResidentAgent } from "../city/residents";
import { dayPartFor, type DayPart } from "../city/timeOfDay";
import type { MarkerState } from "../courier/CourierController";
import { createMooredPlane, type MooredPlane, type PlaneStage } from "../courier/mooredPlane";
import type { CourierFlight, CourierStory, FlyTick, WalkTick } from "../courier/story";
import type { WalkWorld } from "../courier/walkWorld";
import { fitIndicator } from "../hudMarker";
import { CAST, createAnchors, type ErrandAnchors } from "./anchors";
import { createFlightAssist, type FlightAssist } from "./assist";
import { createErrandEngine } from "./engine";
import { createFlightWorld, type FlightWorld } from "./flightWorld";
import { createErrandProps, type ErrandProps, type PropView } from "./props";
import { loadSave, storeSave } from "./save";
import { SCRIPT } from "./script";
import {
  ERRAND_IDS, ESCAPE_RADIUS,
  type AnchorId, type Chapter, type ErrandActions, type ErrandAnchor, type ErrandDef, type ErrandEngine, type ErrandEvent,
  type ErrandId, type ErrandSave, type ErrandSnapshot, type ErrandStep, type Scene, type StepKind,
} from "./types";
import { paintErrandMarker } from "./ui/marker";

/**
 * The one owner of the ten errands while the island is walked.
 *
 * - It holds the engine (the logic), the places, the flight's sky, the props and the moored plane.
 * - To the walking controller it is a `CourierStory` and a `CourierFlight` and nothing more.
 * - To the scene it is a short list of calls: `enter`, `frame`, `leave`, and the `ErrandHost` it is given to ask for
 *   sound, daylight and a publish to the screen.
 *
 * Whatever the engine asks for from inside one of the controller's own steps (a scene cut, a mooring) is queued and done
 * in `frame`, between steps: moving her from inside her own step would leave the step half finished.
 */

/** What the story needs of the walking controller (CourierController fits). */
export type ErrandCourier = {
  readonly mode: "walk" | "fly";
  position(): { x: number; y: number; z: number };
  interact(atMs?: number): void;
  jump(): void;
  moor(): void;
  start(): void;
  teleportTo(x: number, z: number): void;
  setCameraYaw(yaw: number): void;
};

/** What the story asks of the scene that owns it. */
export type ErrandHost = {
  courier(): ErrandCourier | null;
  cue(name: OneShot): void;
  /** The band and the bells as the story has them; null gives the island back its own sound. */
  music(state: { band: boolean; bells: boolean } | null): void;
  daylight(part: DayPart): void;
  /** The screen's snapshot changed. */
  publish(snapshot: ErrandSnapshot): void;
  /** A cut (a scene card, boarding): whatever judges frame time should start afresh. */
  settle(): void;
};

export type ErrandDirectorOptions = {
  layout: CityLayout;
  walkWorld: WalkWorld;
  palette: MaterialSource;
  residents: { agents: readonly ResidentAgent[]; attend(id: string | null, x?: number, z?: number): void };
  animals: { agents: readonly AnimalAgent[] };
  host: ErrandHost;
  /** Milliseconds; default `performance.now`. The controller is given the same clock (`now`). */
  clock?: () => number;
  /** Where progress is kept: default the browser's own storage; null keeps nothing. */
  storage?: Storage | null;
  /** Touch screens: standing on a chalk square counts as a hop. */
  easyHop?: boolean;
  /** The day's light follows the chapters (`?daylight=on`); otherwise it stays the morning's. */
  daylight?: boolean;
};

export type ErrandObjective = {
  errand: ErrandId | null; step: string | null; kind: StepKind | null; target: [number, number] | null;
  done: number; total: number; flight: ErrandSnapshot["flight"];
};

/** Debug hooks (`?debug=1`): look at the story and skip through it. */
export type ErrandDebug = {
  state(): { snapshot: ErrandSnapshot; save: ErrandSave; target: ErrandAnchor | null; stage: PlaneStage };
  /** Stand her at the place the arrow points to. */
  teleportToTarget(): boolean;
  /** E. */
  act(): void;
  /** Do whatever the story is waiting for: finish the current step, read a conversation, sit out a card. */
  completeStep(): boolean;
  /** Start from a day with the first `done` errands already stamped. */
  set(done: number): void;
  reset(): void;
  horizon(): void;
  ending(choice: Parameters<ErrandActions["ending"]>[0]): void;
};

/** The marker hovers this far above a place: over a head (she is 3.8 tall), under the eaves. */
const MARKER_LIFT = 6.5;
/** The river's water, as the terrain lays it (londonTerrain.ts). */
const RIVER_WATER = -3;
/** A boat already afloat when the day was resumed: long since at rest by the river's mouth. */
const LONG_AFLOAT = -1e6;
const DEFS = new Map<ErrandId, ErrandDef>(SCRIPT.errands.map((errand) => [errand.id, errand]));
const spotsOf = (step: ErrandStep | undefined): readonly AnchorId[] => {
  if (!step || step.kind === "escape") return [];
  return typeof step.at === "string" ? [step.at] : step.at;
};

export class ErrandDirector {
  readonly story: CourierStory;
  readonly flight: CourierFlight;
  readonly actions: ErrandActions;
  /** The off-screen arrow's element: the screen mounts it, `frame` paints it. */
  readonly marker: { current: HTMLDivElement | null } = { current: null };
  /** The story's clock, shared with the controller and the screen. */
  readonly now: () => number;
  readonly debug: ErrandDebug;

  private engine: ErrandEngine;
  private readonly anchors: ErrandAnchors;
  private readonly flightWorld: FlightWorld;
  private readonly assist: FlightAssist;
  private readonly props: ErrandProps;
  private readonly plane: MooredPlane;
  private readonly host: ErrandHost;
  private readonly clock: () => number;
  /** Debug only: time skipped by `completeStep`. */
  private skew = 0;
  private playing = false;
  private published: ErrandSnapshot | null = null;
  /** The chapter the island is dressed for: it changes under a scene card, not when the stamp lands. */
  private dressed: Chapter = "morning";
  /** The scene clock (seconds) as `frame` last had it: paper boats drift on it. */
  private time = 0;
  private boats: readonly (number | null)[] = [null, null, null];
  private view: PropView = { marker: null, pages: null, chalk: null, boats: this.boats, pennants: 0, rings: false };
  private markerAt: AnchorId | null = null;
  private attending: string | null = null;
  private readonly pending: (() => void)[] = [];
  private readonly scratch = new THREE.Vector3();
  private readonly indicator = { x: 50, y: 50, bearing: 0, offscreen: false };
  private readonly markerState: MarkerState = { visible: true, x: 50, y: 50, offscreen: false, bearing: 0, distance: 0 };

  constructor(private readonly options: ErrandDirectorOptions) {
    const { layout, walkWorld, palette, residents, animals } = options;
    if (!layout.plan) throw new Error("The errands belong to the London island");
    this.host = options.host;
    this.clock = options.clock ?? (() => performance.now());
    this.now = () => this.clock() + this.skew;
    this.anchors = createAnchors({ layout, walkWorld, residents: residents.agents, animals: animals.agents });
    this.flightWorld = createFlightWorld({ layout, walkWorld, anchors: this.anchors });
    this.assist = createFlightAssist(this.flightWorld.sky);
    this.plane = createMooredPlane(palette);
    this.props = createErrandProps({
      palette, anchors: this.anchors.get, mooring: this.flightWorld.mooring,
      river: { line: layout.plan.river.points, water: RIVER_WATER },
    });
    this.engine = this.build(options.storage === null ? null : loadSave(options.storage));
    this.boats = this.boatsFrom(this.engine.save());

    const { pad, sky, ashore, cameraFloor, takeoff } = this.flightWorld;
    this.flight = { pad, sky, ashore, cameraFloor, takeoff, plane: { group: this.plane.group, propeller: this.plane.propeller } };
    // The engine can be replaced (a debug skip), so the story reads it afresh each time.
    const director = this;
    this.story = {
      get hold() { return director.engine.hold; },
      get cameraHold() { return director.engine.cameraHold; },
      walk: (tick: WalkTick) => { this.handle(this.engine.walk(tick)); },
      interact: (atMs: number) => (this.handle(this.engine.interact(atMs)) ? "board" : null),
      fly: (tick: FlyTick) => { this.handle(this.engine.fly(tick)); },
      steer: (plane, input, nowMs) => this.assist.steer(plane, input, nowMs, this.engine.course),
      aim: (from, direction) => this.aim(from, direction),
    };
    this.actions = {
      act: () => this.host.courier()?.interact(this.now()),
      dismiss: () => { this.handle(this.engine.dismiss(this.now())); },
      choose: (id) => { this.handle(this.engine.choose(id)); },
      jump: () => this.host.courier()?.jump(),
      horizon: () => { this.handle(this.engine.horizon()); },
      ending: (choice) => { this.handle(this.engine.ending(choice, this.now())); },
      moor: () => { this.pending.push(() => this.moor()); },
    };
    this.debug = {
      state: () => ({ snapshot: this.engine.snapshot(), save: this.engine.save(), target: this.engine.target(), stage: this.plane.stage }),
      teleportToTarget: () => {
        const target = this.engine.target();
        if (target) this.host.courier()?.teleportTo(target.stand.x, target.stand.z);
        return !!target;
      },
      act: () => this.actions.act(),
      completeStep: () => { const moved = this.completeStep(); this.flush(); return moved; },
      set: (done) => {
        const count = Math.max(0, Math.min(ERRAND_IDS.length, Math.floor(done)));
        if (this.host.courier()?.mode === "fly") this.host.courier()?.moor();
        this.restore({ v: 1, done: ERRAND_IDS.slice(0, count), active: null, steps: {}, escaped: count >= ERRAND_IDS.length });
        this.keep();
      },
      reset: () => { this.handle(this.engine.reset(this.now())); },
      horizon: () => this.actions.horizon(),
      ending: (choice) => this.actions.ending(choice),
    };
    this.plane.setStage(this.stageFor(this.engine.snapshot(), this.engine.save()));
  }

  /** The props' group ("Errands"): in the world only while the island is walked. */
  get group(): THREE.Group { return this.props.group; }

  /** Everything of the story's to compile ahead (the plane is the controller's to list). */
  objects(): THREE.Object3D[] { return this.props.objects(); }

  snapshot(): ErrandSnapshot { return this.engine.snapshot(); }

  /** For `render_game_to_text`: what she is doing and where it is. */
  objective(): ErrandObjective {
    const snapshot = this.engine.snapshot();
    const target = snapshot.flight === "none" ? this.engine.target() : null;
    return {
      errand: snapshot.active?.id ?? null, step: snapshot.active?.label ?? null, kind: snapshot.active?.kind ?? null,
      target: target ? [target.x, target.z] : null, done: snapshot.done, total: snapshot.total, flight: snapshot.flight,
    };
  }

  /** The walk begins: dress the island for the day as it stands and show the screen where the story is. */
  enter(world: THREE.Scene): void {
    this.playing = true;
    world.add(this.props.group);
    this.dress();
  }

  /** The walk ends: the island gets its own sound and its morning back. */
  leave(world: THREE.Scene): void {
    this.playing = false;
    this.pending.length = 0;
    world.remove(this.props.group);
    this.release();
    paintErrandMarker(this.marker.current, null);
    this.host.music(null);
    if (this.options.daylight) this.host.daylight("morning");
    // Being in the air is never kept: leaving mid-flight is a reload, back on the quay at the boarding step.
    if (this.engine.snapshot().flight !== "none") this.restore(this.engine.save());
  }

  /** Once a frame while the island is walked, after the controller has stepped. `time` is the scene's clock, seconds. */
  frame(time: number, camera: THREE.PerspectiveCamera, reducedMotion: boolean): void {
    this.time = time;
    this.flush();
    const snapshot = this.engine.snapshot();
    if (snapshot !== this.published) this.show(snapshot);
    this.attend(snapshot);
    const target = snapshot.flight === "none" && !snapshot.card ? this.engine.target() : null;
    this.point(target);
    this.props.update(time, reducedMotion);
    paintErrandMarker(this.marker.current, target ? this.arrowTo(target, camera) : null);
  }

  dispose(): void {
    this.pending.length = 0;
    this.props.dispose();
    this.plane.dispose();
  }

  // --- the engine's events -----------------------------------------------------------------------------------------

  /** Sound, saving and scene cuts for what the engine says happened. True when she boarded. */
  private handle(events: readonly ErrandEvent[]): boolean {
    let boarded = false;
    let keep = false;
    for (const event of events) {
      switch (event.type) {
        case "started": case "encore": case "reset": keep = true; break;
        case "step": this.host.cue("chime"); keep = true; break;
        case "progress":
          this.host.cue("chime");
          if (event.id === "paper-boats") this.float(event.spot);
          keep = true;
          break;
        case "beat-tick": this.host.cue("beatTick"); break;
        case "beat-hit": this.host.cue("bellPull"); break;
        case "errand-done":
          this.host.cue("paperOpen");
          if (event.id === "evening-quarters") this.host.cue("quarters");
          keep = true;
          break;
        case "card": this.host.cue("whoosh"); break;
        case "covered": this.pending.push(() => this.cut(event.scene)); break;
        case "board":
          boarded = true;
          this.assist.reset();
          this.host.cue("engine");
          this.host.settle();
          break;
        case "letter": this.host.cue("paperOpen"); break;
        case "escaped": this.host.cue("farewell"); keep = true; break;
        default: break;
      }
    }
    if (keep) this.keep();
    return boarded;
  }

  /** The scene card covers the screen: change what it hides. */
  private cut(scene: Scene): void {
    const courier = this.host.courier();
    if (scene === "encore") this.moor();
    if (scene === "morning") {
      if (courier?.mode === "fly") this.moor();
      courier?.start();
      this.boats = [null, null, null];
    }
    if (scene === "evening" && courier?.mode === "walk") {
      const at = this.anchors.get("evening-start");
      const yard = this.anchors.get("yard");
      courier.teleportTo(at.stand.x, at.stand.z);
      // Facing the yard she is asked to tea at (yaw 0 is north, pi/2 east).
      courier.setCameraYaw(Math.atan2(yard.x - at.stand.x, -(yard.z - at.stand.z)));
    }
    this.release();
    this.host.settle();
    this.dress();
  }

  /** Back to the quay: the plane to its mooring, her ashore. */
  private moor(): void {
    this.host.courier()?.moor();
    this.engine.moored();
    this.host.settle();
  }

  private flush(): void {
    while (this.pending.length > 0) this.pending.shift()!();
  }

  private keep(): void {
    if (this.options.storage === null) return;
    storeSave(this.engine.save(), this.options.storage);
  }

  private build(save: ErrandSave | null): ErrandEngine {
    return createErrandEngine({ script: SCRIPT, anchors: this.anchors.get, save, easyHop: this.options.easyHop });
  }

  /** A different day: a debug skip, or a flight abandoned. */
  private restore(save: ErrandSave | null): void {
    this.engine = this.build(save);
    this.boats = this.boatsFrom(this.engine.save());
    this.assist.reset();
    this.published = null;
    if (this.playing) this.dress();
    else this.plane.setStage(this.stageFor(this.engine.snapshot(), this.engine.save()));
  }

  // --- what the island shows ---------------------------------------------------------------------------------------

  /** Dress the island for the chapter the story is in (at the start, and under a scene card). */
  private dress(): void {
    const snapshot = this.engine.snapshot();
    this.dressed = snapshot.chapter;
    if (this.options.daylight) this.host.daylight(dayPartFor(snapshot.chapter));
    this.show(snapshot);
  }

  /** The story moved on: the plane, the props, the island's sound and the screen follow. */
  private show(snapshot: ErrandSnapshot): void {
    this.published = snapshot;
    const save = this.engine.save();
    // The finale has no card to change under.
    if (snapshot.chapter === "finale") this.dressed = "finale";
    this.plane.setStage(this.stageFor(snapshot, save));
    this.view = {
      marker: this.view.marker,
      pages: this.pagesFor(snapshot, save),
      chalk: this.chalkFor(snapshot, save),
      boats: this.boats,
      pennants: Math.min(9, snapshot.done),
      rings: snapshot.flight !== "none",
    };
    this.props.sync(this.view);
    const done = (id: ErrandId) => snapshot.stamps.some((stamp) => stamp.id === id && stamp.state === "done");
    this.host.music({ band: done("pages-on-the-wind"), bells: snapshot.flight !== "none" });
    this.host.publish(snapshot);
  }

  /**
   * - covered: the morning, under her tarpaulin.
   * - open: the tarpaulin is off, the nose cap still at the yard.
   * - ready: Old Wren has the cap on (the finale's first step is done), and whenever she flies or has flown.
   */
  private stageFor(snapshot: ErrandSnapshot, save: ErrandSave): PlaneStage {
    if (snapshot.flight !== "none" || save.escaped) return "ready";
    if (this.dressed === "morning") return "covered";
    if (snapshot.chapter !== "finale") return "open";
    return (save.steps["sky-road"]?.step ?? 0) >= 1 ? "ready" : "open";
  }

  private stateOf(snapshot: ErrandSnapshot, id: ErrandId) {
    return snapshot.stamps.find((stamp) => stamp.id === id)?.state ?? "locked";
  }

  /** Where errand `id` has got to in its step of `kind`: before it, in it (with its spots' bits), or past it. */
  private progress(snapshot: ErrandSnapshot, save: ErrandSave, id: ErrandId, kind: StepKind) {
    const steps = DEFS.get(id)?.steps ?? [];
    const index = steps.findIndex((step) => step.kind === kind);
    const spots = spotsOf(steps[index]);
    const state = this.stateOf(snapshot, id);
    const at = save.steps[id];
    const step = state === "done" ? steps.length : at?.step ?? 0;
    const mask = step === index ? at?.mask ?? 0 : step > index ? (1 << spots.length) - 1 : 0;
    return { state, spots, mask, before: step < index, past: step > index };
  }

  /** The waltz pages lie on the lawn from the moment the errand is open until they are all gathered. */
  private pagesFor(snapshot: ErrandSnapshot, save: ErrandSave): readonly boolean[] | null {
    const pages = this.progress(snapshot, save, "pages-on-the-wind", "collect");
    if (pages.state === "locked" || pages.state === "done" || pages.past) return null;
    return pages.spots.map((_, index) => (pages.mask >> index & 1) === 0);
  }

  /** The chalk is on the paving from the afternoon on, a tick on each square she has hopped. */
  private chalkFor(snapshot: ErrandSnapshot, save: ErrandSave): readonly boolean[] | null {
    if (this.dressed === "morning") return null;
    const chalk = this.progress(snapshot, save, "hopscotch", "hop");
    return chalk.spots.map((_, index) => (chalk.mask >> index & 1) === 1);
  }

  private boatsFrom(save: ErrandSave): readonly (number | null)[] {
    const spots = spotsOf(DEFS.get("paper-boats")?.steps.find((step) => step.kind === "float"));
    const done = save.done.includes("paper-boats");
    const mask = save.steps["paper-boats"]?.mask ?? 0;
    return spots.map((_, index) => (done || (mask >> index & 1) === 1 ? LONG_AFLOAT : null));
  }

  /** A paper boat goes onto the water under its bridge, now. */
  private float(spot: AnchorId): void {
    const spots = spotsOf(DEFS.get("paper-boats")?.steps.find((step) => step.kind === "float"));
    const index = spots.indexOf(spot);
    if (index < 0) return;
    this.boats = this.boats.map((afloat, i) => (i === index ? this.time : afloat));
    // `show` hands the props the new list when the engine's snapshot changes, as it does with every boat.
    this.published = null;
  }

  /** The brass marker hovers over the place the arrow points to. */
  private point(target: ErrandAnchor | null): void {
    const id = target?.id ?? null;
    if (id === this.markerAt) return;
    this.markerAt = id;
    this.view = { ...this.view, marker: target ? { x: target.x, y: target.y + MARKER_LIFT, z: target.z } : null };
    this.props.sync(this.view);
  }

  /** Where the arrow sits on the screen for a place (as the old task marker was fitted). */
  private arrowTo(target: ErrandAnchor, camera: THREE.PerspectiveCamera): MarkerState {
    const scratch = this.scratch.set(target.x, target.y + MARKER_LIFT, target.z).applyMatrix4(camera.matrixWorldInverse);
    const behind = scratch.z >= 0;
    scratch.applyMatrix4(camera.projectionMatrix);
    fitIndicator(scratch.x, scratch.y, behind, this.indicator);
    const here = this.host.courier()?.position();
    const state = this.markerState;
    state.x = this.indicator.x;
    state.y = this.indicator.y;
    state.bearing = this.indicator.bearing;
    state.offscreen = this.indicator.offscreen;
    state.distance = here ? Math.hypot(target.x - here.x, target.z - here.z) : 0;
    return state;
  }

  /** Whoever is speaking stops and turns to her; they carry on when the conversation is over. */
  private attend(snapshot: ErrandSnapshot): void {
    const who = snapshot.dialogue?.who ?? null;
    const id = who ? castId(who) : null;
    const here = id ? this.host.courier()?.position() : null;
    if (id && here) {
      this.options.residents.attend(id, here.x, here.z);
      this.attending = id;
    } else this.release();
  }

  private release(): void {
    if (this.attending === null) return;
    this.attending = null;
    this.options.residents.attend(null);
  }

  /** A click on one of the story's places walks her to it and presses E there. */
  private aim(from: Readonly<{ x: number; y: number; z: number }>, direction: Readonly<{ x: number; y: number; z: number }>) {
    const snapshot = this.engine.snapshot();
    if (snapshot.flight !== "none") return null;
    const hit = this.anchors.pick(from, direction);
    if (!hit) return null;
    // Only places where E would do something now: the current step of an errand that is open.
    const save = this.engine.save();
    for (const stamp of snapshot.stamps) {
      if (stamp.state !== "open" && stamp.state !== "active") continue;
      const step = DEFS.get(stamp.id)?.steps[save.steps[stamp.id]?.step ?? 0];
      if (!step || step.kind === "visit" || step.kind === "linger" || step.kind === "hop" || step.kind === "escape") continue;
      if (spotsOf(step).includes(hit.id)) return hit.stand;
    }
    return null;
  }

  // --- debug: skip through the story -------------------------------------------------------------------------------

  private walkTick(at: { x: number; z: number }, y: number, extra: Partial<WalkTick> = {}): void {
    this.handle(this.engine.walk({ x: at.x, y, z: at.z, speed: 0, grounded: true, landed: false, dt: 1 / 60, nowMs: this.now(), ...extra }));
  }

  private flyTick(x: number, z: number, free: boolean): void {
    this.handle(this.engine.fly({ x, y: 60, z, speed: 40, free, dt: 1 / 60, nowMs: this.now() }));
  }

  /** Let `ms` pass for the engine, a little at a time, as ticks where she is. */
  private pass(ms: number, flying = false): void {
    const here = this.host.courier()?.position() ?? { x: 0, y: 0, z: 0 };
    for (let left = ms; left > 0; left -= 250) {
      this.skew += Math.min(250, left);
      if (flying) this.flyTick(ESCAPE_RADIUS + 20, 0, true);
      else this.walkTick(here, here.y);
    }
  }

  private stand(anchor: ErrandAnchor): void {
    this.host.courier()?.teleportTo(anchor.stand.x, anchor.stand.z);
    this.walkTick(anchor.stand, anchor.y);
  }

  private completeStep(): boolean {
    const engine = this.engine;
    const snapshot = engine.snapshot();
    if (snapshot.ending) return false;
    if (snapshot.card) { this.pass(3200, snapshot.flight !== "none"); return true; }
    if (snapshot.dialogue) { this.handle(engine.dismiss(this.now())); this.afterStep(); return true; }
    if (snapshot.flight === "leaving") { this.flyTick(this.flightWorld.mooring.x + 120, this.flightWorld.mooring.z, true); return true; }
    if (snapshot.flight === "away") {
      this.handle(engine.horizon());
      this.flyTick(ESCAPE_RADIUS + 10, 0, true);
      return true;
    }
    if (snapshot.flight === "gone") { this.pass(3600, true); return true; }
    if (snapshot.flight !== "none" || !snapshot.active) return false;
    const step = DEFS.get(snapshot.active.id)?.steps[engine.save().steps[snapshot.active.id]?.step ?? 0];
    if (!step || step.kind === "escape") return false;
    const before = engine.snapshot().version;
    const mask = engine.save().steps[snapshot.active.id]?.mask ?? 0;
    const todo = spotsOf(step).filter((_, index) => (mask >> index & 1) === 0).map((id) => this.anchors.get(id));
    switch (step.kind) {
      case "talk": case "deliver": case "collect": case "float":
        for (const anchor of todo) { this.stand(anchor); this.handle(engine.interact(this.now())); }
        break;
      case "board":
        // The controller itself must take E here, or it would not take off.
        for (const anchor of todo) { this.stand(anchor); this.host.courier()?.interact(this.now()); }
        return true;
      case "visit":
        for (const anchor of todo) this.stand(anchor);
        break;
      case "linger":
        for (const anchor of todo) {
          this.stand(anchor);
          for (let waited = 0; waited < step.seconds + 1; waited += 0.5) { this.skew += 500; this.walkTick(anchor.stand, anchor.y, { dt: 0.5 }); }
        }
        break;
      case "hop":
        for (const anchor of todo) { this.stand(anchor); this.walkTick(anchor.stand, anchor.y, { landed: true }); }
        break;
      case "beat":
        for (const anchor of todo) {
          this.stand(anchor);
          for (let pull = 0; pull < step.hits + 2; pull += 1) {
            const beat = engine.snapshot().beat;
            if (!beat || beat.hits >= beat.of) break;
            // On to the next beat exactly, and pull.
            const next = beat.epochMs + (Math.floor((this.now() - beat.epochMs) / beat.periodMs) + 1) * beat.periodMs;
            this.skew += next - this.now();
            this.walkTick(anchor.stand, anchor.y);
            this.handle(engine.interact(next));
          }
        }
        break;
    }
    this.afterStep();
    return engine.snapshot().version !== before;
  }

  /** Read out whatever the step said, and sit through a scene card if it ended a chapter. */
  private afterStep(): void {
    for (let lines = 0; lines < 12 && this.engine.snapshot().dialogue; lines += 1) this.handle(this.engine.dismiss(this.now()));
    const chapter = this.engine.snapshot().chapter;
    if (chapter !== this.dressed && chapter !== "finale") this.pass(4800);
  }
}

/** The islander who is speaking, if it is one of the nine. */
function castId(who: string): string | null {
  const said = who.toLowerCase();
  for (const [name, id] of Object.entries(CAST as Record<string, string>)) {
    const known = name.toLowerCase();
    if (said === known || said.endsWith(known) || known.endsWith(said)) return id;
  }
  return null;
}
