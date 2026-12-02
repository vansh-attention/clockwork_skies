import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { Palette } from "./kit";
import { createCityLayout } from "./layout";
import { ATTEND_SECONDS, buildResidents, easedProgress, headingAlong, type BuiltResidents, type ResidentAgent } from "./residents";

/**
 * Islanders who turn to her: attend() and where() on what buildResidents returns. The rule these tests guard above all
 * is that a town in which nobody is ever asked to attend is placed exactly as it was before attend existed.
 */

const layout = createCityLayout();
const FRAME = 1 / 60;
const town = () => buildResidents(new Palette(), layout);
const forwardOf = (object: THREE.Object3D) => new THREE.Vector3(0, 0, -1).applyQuaternion(object.quaternion);
/** An angle brought into −π…π. */
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const flat = (x: number, z: number) => new THREE.Vector3(x, 0, z);

/**
 * Where a resident stood and faced on the scene clock before anyone could be asked to attend: residents.ts's private
 * poseAt as it was at commit 39b993d, written out again here for London's routes (a walker's one straight stretch of
 * pavement, a stander's single spot), operation for operation, so that the comparison below can be exact.
 */
const TURN_SECONDS = 1.1;
function placedBefore(agent: ResidentAgent, time: number): { x: number; z: number; heading: number } {
  const { route } = agent;
  if (route.kind !== "path" || route.points.length > 2) throw new TypeError(`${agent.id}: London routes have one or two points`);
  const a = route.points[0]!, b = route.points[route.points.length - 1]!;
  const length = route.points.length === 2 ? Math.hypot(b.x - a.x, b.z - a.z) : 0;
  if (agent.stationary || length === 0) return { x: a.x, z: a.z, heading: agent.facing };
  const duration = length / agent.speed;
  const cycle = 2 * (duration + TURN_SECONDS);
  const t = ((time + agent.phase) % cycle + cycle) % cycle;
  let progress: number, turn: number;
  if (t < duration) { progress = easedProgress(t, duration); turn = 0; }
  else if (t < duration + TURN_SECONDS) { progress = 1; turn = (t - duration) / TURN_SECONDS; }
  else if (t < duration * 2 + TURN_SECONDS) { progress = 1 - easedProgress(t - duration - TURN_SECONDS, duration); turn = 1; }
  else { progress = 0; turn = 1 + (t - duration * 2 - TURN_SECONDS) / TURN_SECONDS; }
  const whole = Math.floor(turn);
  const fraction = turn - whole;
  const easedTurn = whole + fraction * fraction * (3 - 2 * fraction);
  const along = Math.max(0, Math.min(1, progress)) * length / length;
  return {
    x: a.x + (b.x - a.x) * along, z: a.z + (b.z - a.z) * along,
    heading: headingAlong((b.x - a.x) / length, (b.z - a.z) / length) + easedTurn * Math.PI,
  };
}

/** Everyone but `except` is drawn where, and facing as, the town before attend would have drawn them at `time`. */
function expectAsBefore(built: BuiltResidents, time: number, except = -1): void {
  built.group.children.forEach((person, index) => {
    if (index === except) return;
    const placed = placedBefore(built.agents[index]!, time);
    expect(person.position.x, `${person.name} x at ${time}s`).toBe(placed.x);
    expect(person.position.z, `${person.name} z at ${time}s`).toBe(placed.z);
    expect(person.rotation.y, `${person.name} turn at ${time}s`).toBe(-placed.heading);
  });
}

/** A walker, a clock, and a step of one frame that answers how far the walker moved in it. */
function walkerOf(built: BuiltResidents, start = 2) {
  const index = built.agents.findIndex((agent) => !agent.stationary);
  const agent = built.agents[index]!, person = built.group.children[index]!;
  if (agent.route.kind !== "path") throw new TypeError("London routes are paths");
  const [a, b] = agent.route.points as [{ x: number; z: number }, { x: number; z: number }];
  const stretch = new THREE.Line3(flat(a.x, a.z), flat(b.x, b.z));
  const clock = { t: start };
  built.update(clock.t, false);
  const step = (courier?: { x: number; z: number } | null) => {
    const before = person.position.clone();
    clock.t += FRAME;
    built.update(clock.t, false, undefined, courier);
    return person.position.distanceTo(before);
  };
  /** How far the walker is from its own stretch of pavement (on the ground plan). */
  const offRoute = () => {
    const at = flat(person.position.x, person.position.z);
    return stretch.closestPointToPoint(at, true, new THREE.Vector3()).distanceTo(at);
  };
  /** Walk on until it is striding near the middle of its stretch, well clear of both ends. */
  const midStride = () => {
    let guard = 0;
    const clear = () => Math.min(Math.hypot(person.position.x - a.x, person.position.z - a.z), Math.hypot(person.position.x - b.x, person.position.z - b.z)) > 2.5;
    while (!(step() > 0.8 * agent.speed * FRAME && clear()) && guard < 2400) guard += 1;
    expect(guard, "a walker mid-stride").toBeLessThan(2400);
  };
  return { index, agent, person, clock, step, offRoute, midStride };
}

describe("islanders who turn to her", () => {
  it("leaves the town exactly as it was when nobody is ever asked to attend", () => {
    const built = town();
    const first = built.group.children.map((person) => person.position.clone());
    const furthest = first.map(() => 0);
    // Half a minute of mixed frame times, with a long gap (a tab left hidden) and a step backwards on the way.
    const steps = [1 / 60, 1 / 60, 1 / 30, 1 / 144, 0.05, 1 / 60, 0.11];
    let time = 0;
    for (let frame = 0; frame < 900; frame += 1) {
      time += steps[frame % steps.length]!;
      if (frame === 400) time += 47.3;
      if (frame === 650) time -= 3.2;
      built.update(time, false);
      expectAsBefore(built, time);
      built.group.children.forEach((person, index) => { furthest[index] = Math.max(furthest[index]!, person.position.distanceTo(first[index]!)); });
    }
    // The check has teeth: the walkers walked in that time.
    expect(furthest.filter((distance) => distance > 0.5).length).toBeGreaterThan(8);
    built.dispose();
  });

  it("turns a stander to face the point, eased over about a quarter of a second, and back on release", () => {
    const built = town();
    const index = built.agents.findIndex((agent) => agent.stationary);
    const agent = built.agents[index]!, person = built.group.children[index]!;
    let time = 5;
    built.update(time, false);
    const stood = person.position.clone(), home = person.rotation.y;
    // A point round to one side and a little behind them: two radians to turn.
    const bearing = agent.facing + 2;
    const point = { x: stood.x + Math.sin(bearing) * 4, z: stood.z - Math.cos(bearing) * 4 };
    const toward = flat(point.x - stood.x, point.z - stood.z).normalize();
    built.attend(agent.id, point.x, point.z);
    expect(person.rotation.y, "nothing moves until the next update").toBe(home);

    let frames = 0, sharpest = 0, last = home;
    while (forwardOf(person).dot(toward) < 0.999999 && frames < 120) {
      built.update(time += FRAME, false);
      frames += 1;
      const turned = Math.abs(wrap(person.rotation.y - last));
      if (frames === 1) { expect(turned).toBeGreaterThan(0); expect(turned).toBeLessThan(0.05); }
      sharpest = Math.max(sharpest, turned);
      last = person.rotation.y;
    }
    // About a quarter of a second, and no frame turns faster than an eased turn's quickest (one and a half times even).
    expect(frames * FRAME).toBeGreaterThan(ATTEND_SECONDS - 0.05);
    expect(frames * FRAME).toBeLessThan(ATTEND_SECONDS + 0.05);
    expect(sharpest).toBeLessThan(2 * 1.5 * FRAME / ATTEND_SECONDS * 1.01);
    expect(person.position.distanceTo(stood)).toBe(0);
    // They went the shorter way round: two radians, not four and a bit.
    expect(Math.abs(wrap(person.rotation.y - home))).toBeCloseTo(2, 6);

    // She walks round them: called every frame with where she is, they keep facing her.
    for (let i = 1; i <= 90; i += 1) {
      const round = bearing + i * 0.02;
      const her = { x: stood.x + Math.sin(round) * 3, z: stood.z - Math.cos(round) * 3 };
      built.attend(agent.id, her.x, her.z);
      built.update(time += FRAME, false);
      expect(forwardOf(person).dot(flat(her.x - stood.x, her.z - stood.z).normalize())).toBeGreaterThan(0.999999);
    }
    // A point on the very spot they stand on gives no direction: they stay as they are.
    const facing = person.rotation.y;
    built.attend(agent.id, stood.x, stood.z);
    built.update(time += FRAME, false);
    expect(person.rotation.y).toBe(facing);

    built.attend(null);
    built.update(time += FRAME, false);
    expect(Math.abs(wrap(person.rotation.y - facing)), "the turn back is eased too").toBeLessThan(0.05);
    for (let i = 0; i < 30; i += 1) built.update(time += FRAME, false);
    expect(person.rotation.y).toBe(home);
    expect(person.position.distanceTo(stood)).toBe(0);
    built.dispose();
  });

  it("stops a walker mid-stretch, keeps them solid, and after release they carry on from the same spot with no jump", () => {
    const built = town();
    const { index, agent, person, clock, step, offRoute, midStride } = walkerOf(built);
    midStride();
    const from = person.position.clone();
    const ahead = forwardOf(person);
    // She stands off to one side of them, out of their path.
    const point = from.clone().addScaledVector(new THREE.Vector3(-ahead.z, 0, ahead.x), 3);
    built.attend(agent.id, point.x, point.z);
    let slowing = step();
    expect(slowing, "it eases to a stop, it does not stop dead").toBeGreaterThan(0.5 * agent.speed * FRAME);
    for (let i = 0; i < 29; i += 1) {
      const moved = step();
      expect(moved).toBeLessThanOrEqual(slowing + 1e-12);
      slowing = moved;
      expect(offRoute()).toBeLessThan(1e-9);
      expectAsBefore(built, clock.t, index);
    }
    const stopped = person.position.clone();
    // Stopped within a step of where they were asked (less than a quarter-second's stroll on), and turned to her.
    expect(stopped.distanceTo(from)).toBeLessThan(agent.speed * ATTEND_SECONDS);
    expect(forwardOf(person).dot(flat(point.x - stopped.x, point.z - stopped.z).normalize())).toBeGreaterThan(0.999999);

    // Held for as long as she likes: five seconds of frames, then a tab left hidden for most of a minute.
    for (let i = 0; i < 300; i += 1) expect(step()).toBeLessThan(1e-9);
    clock.t += 47;
    built.update(clock.t, false);
    expect(person.position.distanceTo(stopped)).toBeLessThan(1e-9);
    expectAsBefore(built, clock.t, index);
    // Their body is as solid as ever where it stands, and where() says where that is.
    expect(built.blocks(stopped.x + 0.3, stopped.z, 0.3)).toBe(true);
    expect(built.blocks(stopped.x + 2, stopped.z, 0.3)).toBe(false);
    const there = built.where(agent.id)!;
    expect(Math.hypot(there.x - stopped.x, there.z - stopped.z)).toBeLessThan(1e-9);

    // Let go: the frame after is where the frame before was, then they set off gently along the same stretch.
    built.attend(null);
    const first = step();
    expect(first, "no jump on release").toBeLessThan(0.001);
    let fastest = first, previous = first;
    for (let i = 0; i < 120; i += 1) {
      const moved = step();
      // Never faster than their own stroll (no catching up on the time they stood), and never from rest to a stride in a frame.
      expect(moved).toBeLessThan(agent.speed * FRAME * 1.21);
      expect(moved - previous).toBeLessThan(0.2 * agent.speed * FRAME);
      fastest = Math.max(fastest, moved);
      previous = moved;
      expect(offRoute()).toBeLessThan(1e-9);
    }
    expect(fastest).toBeGreaterThan(0.8 * agent.speed * FRAME);
    expect(person.position.distanceTo(stopped)).toBeGreaterThan(0.5);
    // Walking on the way they were going, facing it again.
    const going = person.position.clone().sub(stopped).setY(0).normalize();
    expect(going.dot(ahead)).toBeGreaterThan(0.999);
    built.dispose();
  });

  it("is not carried off by a jump in time while stopping for her or setting off again", () => {
    // A tab hidden the frame after she speaks to them: they have barely begun to stop, and most of a minute goes by.
    const built = town();
    const { index, agent, person, clock, step, offRoute, midStride } = walkerOf(built);
    midStride();
    const from = person.position.clone();
    built.attend(agent.id, from.x + 2, from.z + 2);
    step();
    clock.t += 47;
    built.update(clock.t, false);
    expect(person.position.distanceTo(from)).toBeLessThan(agent.speed * ATTEND_SECONDS);
    expectAsBefore(built, clock.t, index);
    for (let i = 0; i < 30; i += 1) step();
    const stopped = person.position.clone();
    expect(stopped.distanceTo(from)).toBeLessThan(agent.speed * ATTEND_SECONDS);

    // And the same as they set off: let go, a few frames on the tab is hidden again.
    built.attend(null);
    for (let i = 0; i < 6; i += 1) step();
    const leaving = person.position.clone();
    clock.t += 47;
    built.update(clock.t, false);
    expect(person.position.distanceTo(leaving)).toBeLessThan(agent.speed * 0.2 + 1e-9);
    for (let i = 0; i < 60; i += 1) { expect(step()).toBeLessThan(agent.speed * FRAME * 1.21); expect(offRoute()).toBeLessThan(1e-9); }
    expect(person.position.distanceTo(stopped)).toBeGreaterThan(0.5);
    expectAsBefore(built, clock.t, index);
    built.dispose();
  });

  it("stops for her and makes way for her at once without counting the wait twice", () => {
    const built = town();
    const { agent, person, step, offRoute, midStride } = walkerOf(built);
    midStride();
    // She stands in its path, a step and a half ahead, and it is asked to attend to her there.
    const her = person.position.clone().addScaledVector(forwardOf(person), 1.5);
    const courier = { x: her.x, z: her.z };
    for (let i = 0; i < 60; i += 1) { built.attend(agent.id, courier.x, courier.z); step(courier); }
    const stopped = person.position.clone();
    for (let i = 0; i < 120; i += 1) { built.attend(agent.id, courier.x, courier.z); expect(step(courier)).toBeLessThan(1e-9); }
    // Let go while she is still in the way: it waits for her, as any walker does.
    built.attend(null);
    for (let i = 0; i < 90; i += 1) step(courier);
    expect(person.position.distanceTo(stopped)).toBeLessThan(0.01);
    // She steps aside: it sets off from there, gently.
    expect(step(null)).toBeLessThan(0.2 * agent.speed * FRAME);
    for (let i = 0; i < 90; i += 1) { step(null); expect(offRoute()).toBeLessThan(1e-9); }
    expect(person.position.distanceTo(stopped)).toBeGreaterThan(0.5);
    built.dispose();
  });

  it("answers where() with what is drawn, for everyone, turned or not", () => {
    const built = town();
    const check = () => built.group.children.forEach((person, index) => {
      const there = built.where(built.agents[index]!.id)!;
      expect(there.x).toBe(person.position.x);
      expect(there.z).toBe(person.position.z);
      expect(there.heading).toBe(-person.rotation.y);
      // The heading is the one headingAlong speaks: the way the drawn figure faces.
      const facing = forwardOf(person);
      expect(Math.abs(wrap(there.heading - headingAlong(facing.x, facing.z)))).toBeLessThan(1e-9);
    });
    check();
    let time = 0;
    for (const to of [3.7, 11.2, 26.5]) { built.update(time = to, false); check(); }
    const stander = built.agents.find((agent) => agent.stationary)!;
    const at = built.where(stander.id)!;
    built.attend(stander.id, at.x + 3, at.z + 1);
    for (let i = 0; i < 20; i += 1) { built.update(time += FRAME, false); check(); }
    expect(Math.abs(wrap(built.where(stander.id)!.heading - headingAlong(3, 1)))).toBeLessThan(1e-9);
    expect(built.where("resident-99-9")).toBeNull();
    expect(built.where("")).toBeNull();
    built.dispose();
  });

  it("ignores an unknown id: nobody turns, and whoever was attending still is", () => {
    const built = town();
    let time = 4;
    built.update(time, false);
    expect(() => built.attend("resident-99-9", 0, 0)).not.toThrow();
    for (let i = 0; i < 40; i += 1) { built.update(time += FRAME, false); expectAsBefore(built, time); }

    const index = built.agents.findIndex((agent) => agent.stationary);
    const agent = built.agents[index]!, person = built.group.children[index]!;
    const point = { x: person.position.x + Math.sin(agent.facing + 1.5) * 3, z: person.position.z - Math.cos(agent.facing + 1.5) * 3 };
    built.attend(agent.id, point.x, point.z);
    for (let i = 0; i < 30; i += 1) built.update(time += FRAME, false);
    const turned = person.rotation.y;
    expect(Math.abs(wrap(turned + agent.facing))).toBeGreaterThan(1.4);
    built.attend("nobody", 100, 100);
    for (let i = 0; i < 30; i += 1) { built.update(time += FRAME, false); expectAsBefore(built, time, index); }
    expect(person.rotation.y).toBe(turned);
    built.dispose();
  });

  it("attends one at a time: turning to another lets the last one go", () => {
    const built = town();
    const [first, second] = built.agents.map((agent, index) => ({ agent, index })).filter(({ agent }) => agent.stationary);
    const one = built.group.children[first!.index]!, two = built.group.children[second!.index]!;
    let time = 6;
    built.update(time, false);
    const sideOf = (person: THREE.Object3D, agent: ResidentAgent) => ({ x: person.position.x + Math.sin(agent.facing + 1.5) * 3, z: person.position.z - Math.cos(agent.facing + 1.5) * 3 });
    const a = sideOf(one, first!.agent), b = sideOf(two, second!.agent);
    built.attend(first!.agent.id, a.x, a.z);
    for (let i = 0; i < 30; i += 1) built.update(time += FRAME, false);
    expect(Math.abs(wrap(one.rotation.y + first!.agent.facing))).toBeCloseTo(1.5, 6);
    built.attend(second!.agent.id, b.x, b.z);
    for (let i = 0; i < 30; i += 1) built.update(time += FRAME, false);
    expect(one.rotation.y).toBe(-first!.agent.facing);
    expect(Math.abs(wrap(two.rotation.y + second!.agent.facing))).toBeCloseTo(1.5, 6);
    // Asked with no point, the one attending stays as they are; someone new only stops, facing as they were.
    built.attend(second!.agent.id);
    for (let i = 0; i < 10; i += 1) built.update(time += FRAME, false);
    expect(Math.abs(wrap(two.rotation.y + second!.agent.facing))).toBeCloseTo(1.5, 6);
    built.attend(first!.agent.id);
    for (let i = 0; i < 30; i += 1) built.update(time += FRAME, false);
    expect(one.rotation.y).toBe(-first!.agent.facing);
    expect(two.rotation.y).toBe(-second!.agent.facing);
    built.dispose();
  });

  it("leaves the copies of these people on other islands walking on", () => {
    const built = town();
    const copy = built.replicate();
    const { index, agent, person, clock, step, midStride } = walkerOf(built);
    expect(copy.where(agent.id), "a copy is not placed until its first update").toBeNull();
    copy.update(clock.t, false);
    midStride();
    built.attend(agent.id, person.position.x + 2, person.position.z + 2);
    const twin = copy.group.children[index]!;
    let apart = 0;
    for (let i = 0; i < 180; i += 1) {
      const moved = step();
      if (i > 30) expect(moved).toBeLessThan(1e-9);
      copy.update(clock.t, false);
      expectAsBefore(copy, clock.t);
      apart = Math.max(apart, Math.hypot(twin.position.x - person.position.x, twin.position.z - person.position.z));
    }
    expect(apart).toBeGreaterThan(0.5);
    // And the other way about: a copy has its own attend, which the home island does not feel.
    built.attend(null);
    for (let i = 0; i < 60; i += 1) step();
    const there = copy.where(agent.id)!;
    copy.attend(agent.id, there.x + 2, there.z + 2);
    for (let i = 0; i < 30; i += 1) { copy.update(clock.t += FRAME, false); built.update(clock.t, false); }
    const held = twin.position.clone(), began = person.position.clone();
    let walked = 0;
    for (let i = 0; i < 120; i += 1) {
      copy.update(clock.t += FRAME, false);
      built.update(clock.t, false);
      expectAsBefore(built, clock.t, index);
      walked = Math.max(walked, person.position.distanceTo(began));
    }
    expect(twin.position.distanceTo(held)).toBeLessThan(1e-9);
    expect(walked).toBeGreaterThan(0.2);
    copy.dispose();
    built.dispose();
  });

  it("cuts instead of easing with reduced motion, and holds its place when reduced motion is switched on and off", () => {
    const built = town();
    const index = built.agents.findIndex((agent) => agent.stationary);
    const agent = built.agents[index]!, person = built.group.children[index]!;
    built.update(9, true);
    const home = person.rotation.y;
    const point = { x: person.position.x + Math.sin(agent.facing + 2) * 4, z: person.position.z - Math.cos(agent.facing + 2) * 4 };
    built.attend(agent.id, point.x, point.z);
    built.update(9.1, true);
    expect(forwardOf(person).dot(flat(point.x - person.position.x, point.z - person.position.z).normalize())).toBeGreaterThan(0.999999);
    built.attend(null);
    built.update(9.2, true);
    expect(person.rotation.y).toBe(home);
    built.dispose();

    // A walker stopped for her stays on its spot while reduced motion comes and goes (which rests everyone at their
    // first pose meanwhile, as it always has).
    const other = town();
    const walker = walkerOf(other);
    walker.midStride();
    other.attend(walker.agent.id, walker.person.position.x + 2, walker.person.position.z + 2);
    for (let i = 0; i < 60; i += 1) walker.step();
    const stopped = walker.person.position.clone();
    other.update(walker.clock.t += FRAME, true);
    other.update(walker.clock.t += FRAME, true);
    other.update(walker.clock.t += FRAME, false);
    expect(walker.person.position.distanceTo(stopped)).toBeLessThan(1e-9);
    other.dispose();
  });
});
