/**
 * How easily the courier gets about the island: the real walk world (courier/walkWorld.ts) and walker (walker.ts),
 * with no browser. From many clear spots, in many directions, she walks straight ahead holding W for a few seconds.
 * Every time she is brought to a stop it is sorted into:
 * - a wall: what stopped her is still in the way a few units further on (a house, the river, the island's rim);
 * - a snag: something small (a lamp, bollard, bin, tree, bench) that a player expects to slip past.
 *
 *   npx tsx tools/walk-friction.ts [--runs=<n>]
 */
import { createCityLayout } from "../apps/client/src/city/layout";
import { createHillTownWalkWorld, type WalkWorld } from "../apps/client/src/courier/walkWorld";
import { createWalker, stepWalker, WALK } from "../apps/client/src/courier/walker";

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const runs = Number(arg("runs") ?? 600);
const SECONDS = 5;
const DT = 1 / 60;

let seed = 12345;
const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

const world: WalkWorld = createHillTownWalkWorld(createCityLayout());
const radius = WALK.radius;
const top = WALK.walkSpeed;

let snags = 0, walls = 0, slowFrames = 0, judged = 0, started = 0;
const snagSpots: string[] = [];
for (let run = 0; run < runs; run += 1) {
  const a = random() * Math.PI * 2, r = Math.sqrt(random()) * 230;
  const x = Math.cos(a) * r, z = Math.sin(a) * r;
  if (!world.surfaceAt(x, z).walkable || world.blocked(x, z, radius)) continue;
  started += 1;
  const heading = random() * Math.PI * 2 - Math.PI;
  const walker = createWalker(x, z, world, heading);
  let atSpeed = false;
  for (let i = 0; i < SECONDS / DT; i += 1) {
    stepWalker(walker, { forward: 1, strafe: 0, run: false, cameraYaw: heading }, DT, world);
    if (i * DT > 0.6) { judged += 1; if (walker.speed < top * 0.5) slowFrames += 1; }
    if (walker.speed > top * 0.8) atSpeed = true;
    else if (atSpeed && walker.speed < top * 0.3) {
      atSpeed = false;
      // Still in the way a few units further on: a wall. Clear there: something small she ran into.
      const fx = Math.sin(heading), fz = -Math.cos(heading);
      const ahead = (d: number) => !world.surfaceAt(walker.x + fx * d, walker.z + fz * d).walkable || world.blocked(walker.x + fx * d, walker.z + fz * d, radius);
      if (ahead(4) && ahead(6)) walls += 1;
      else { snags += 1; if (snagSpots.length < 6) snagSpots.push(`(${walker.x.toFixed(1)}, ${walker.z.toFixed(1)})`); }
    }
  }
}
const pct = (v: number) => (v * 100).toFixed(1);
console.log(`body radius ${radius}, ${started} walks of ${SECONDS} s`);
console.log(`  stopped by small things (snags): ${snags}  (${(snags / started).toFixed(2)} a walk)`);
console.log(`  stopped by walls/river/rim:      ${walls}`);
console.log(`  time held below half pace:       ${pct(slowFrames / Math.max(1, judged))}%`);
console.log(`  snag spots: ${snagSpots.join(" ")}`);
