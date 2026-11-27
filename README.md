# Little Islands

The default experience is **Little Islands**, a compact painted island with brick lanes, corner shops, garden squares, a winding river and three walkable bridges. Its 100 original London buildings, eight landmark places and 32 residents share one authored plan with walking and camera collision. Abeto Messenger guides the cel shading, painted materials, outlines and street-scale framing. The default scene has no clockwork tower, gears, terrace rings or sky-flight objectives.

The current direction and evidence are recorded in [.claude/abeto-messenger/island-audit.md](.claude/abeto-messenger/island-audit.md). The earlier Clockwork rebuild audit is historical and has been superseded by the user's small-island direction.

The older Clockwork Skies multiplayer game remains at `?mode=legacy-online`; the separate first-person spacecraft slice remains at `?mode=local-space`.

The local gameplay direction and measured verification record live in [docs/SPACE-GAMEPLAY.md](docs/SPACE-GAMEPLAY.md). The older multiplayer boundary remains in [docs/MVP-SCOPE.md](docs/MVP-SCOPE.md).

## Explore London locally

Requires **Node.js 24+**, npm, and a desktop browser with WebGL2.

```sh
npm ci
npm run dev
```

Open **http://127.0.0.1:5173** and select **Take a walk**, or **View the island** for an aerial view and place selection. No server or room code is needed. WASD walks, Shift runs, Space jumps, drag looks, and scroll zooms. Escape opens the guide while walking and returns to the overview while viewing a place. The guide includes reduced motion. Add `?debug=1` for scene diagnostics; `window.render_game_to_text()` reports the player state. With the preview running, `node tools/london-visual-tour.mjs` captures all eight places, the phone title and street-level walking in `artifacts/little-london/tour/`.

### More islands

Add `?islands=5` to the address (any number from 1 to 9) to set copies of the island round the home island on the sea. To make more islands the default, change `DEFAULT_ISLANDS` in [apps/client/src/city/archipelago.ts](apps/client/src/city/archipelago.ts); `archipelagoPlacements` there decides where each copy sits and how it is turned.

A copy is cheap by construction. Its streets and houses are the home island's own geometry placed again, so it adds no geometry, no static draw call and no shader. Its grass, pennants and smoke reuse the same meshes. Its people and pets are the home figures with skeletons of their own, made only when the camera comes near enough to see them. Copies load a slice at a time, a few milliseconds of script per frame, and appear only once whole. Neighbouring pieces of the town are drawn with one call, so a copy in full view adds a few draw calls per material rather than hundreds. An island the fog has all but hidden is drawn without its small parts (window frames, railings, bins); its walls, roofs, trees and landmarks keep its silhouette. Anywhere, a part too small to cover a few pixels at its distance is skipped.

Three checks guard this as islands are added:

- `npm test` includes [apps/client/src/city/archipelago.test.ts](apps/client/src/city/archipelago.test.ts): copies add no geometry, material or vertex; each draws in its own place; a view draws at most one copy whole; people are made only nearby and a few at a time.
- `npm run test:e2e:space` includes [tests/space/islands.spec.ts](tests/space/islands.spec.ts): with five islands loaded, the title, walking, all eight places and a visit to a copy all still work, without page errors.
- `npm run bench:islands` runs the built game on this machine's graphics card with one island and with five, view by view. It fails if the extra islands add more than 2.5 ms of GPU time to a view, leave a view (or the seconds while copies load) with 5% or more of its frames late and over 3 points more than with one island, make the resolution control draw more than a tenth narrower, or cause a gap of more than two dropped frames (55 ms) while they load or while a copy's people are made. Runs with one island and with five alternate over three rounds; each judgement is the median of the round-by-round differences, since a laptop's graphics speed wanders with heat. The title, street and seaward views are sampled once the resolution control has settled. Run `npm run build:space` and `npm run preview:space -- --port 4173` first. Add `--resolution=fixed` to compare GPU time at one resolution.

`?debug=1` adds `window.__CLOCKWORK_ISLANDS__.focus(index)`, which flies the overview to an island, and `&resolution=fixed`, which keeps the resolution control off for measurements.

On a graphics card near its limit, the resolution control ([apps/client/src/city/resolution.ts](apps/client/src/city/resolution.ts)) keeps the frame rate smooth by drawing a little softer: it steps down once one frame in twenty runs late while the card is busy, and climbs back only when the sharper picture is known to fit. More islands can make it settle a step lower; the benchmark above reports the width it chose.

### Sound

The island has its own sound ([apps/client/src/city/IslandAudio.ts](apps/client/src/city/IslandAudio.ts)), silent until the first click or key press, as browsers require. Its structure follows the reference game's sound design; every sound is made in the browser from noise and oscillators, and nothing is recorded or taken from the reference.

- **Beds.** A breath of wind never stops. The sea, the river, the market's murmur, Battersea's hum, the gardens' birds and the bells of St Paul's and Westminster all run from the start at no volume and are mixed by where the listener is ([apps/client/src/city/soundscape.ts](apps/client/src/city/soundscape.ts)): the courier while walking, the point the camera looks at otherwise. From high above, the streets thin out and the sea and wind take over.
- **Footsteps** fall with the drawn stride, on stone, on a garden's lawn or on a bridge's deck, with a hop and a landing for a jump.
- **In the world.** The bandstand in Regent's Park plays a small waltz that fades with distance and sits to the side it is on; the pets call now and then when she is near.
- **Music** is a few plucked notes over a slow chord, then a long quiet; it sits further back while walking.
- **Camera and interface.** A sweep for each change of view, a rise or fall when flying to a place or back, and soft ticks for the buttons and the guide.

The guide has a sound switch and a volume slider, and **M** turns sound on or off; both are remembered. Sound fades out when the tab is hidden and back when it returns. With `?islands=N`, a copy of the island sounds as the home island does.

**Offline space slice:** open `http://127.0.0.1:5173/?mode=local-space` for training, skirmish, or keyboard flight. Its gameplay and native benchmark are documented in [docs/SPACE-GAMEPLAY.md](docs/SPACE-GAMEPLAY.md).

**Older multiplayer mode:** run `npm run dev:online` and open `http://127.0.0.1:5173/?mode=legacy-online`. Its local game API listens on `127.0.0.1:2567`; `ALPHA-LOCAL` is its development room code. Root `.env` is optional and is loaded by `npm run dev:online` if present.

The following controls and match rules describe the older multiplayer mode.

### Controls

| Input | Action |
| --- | --- |
| Mouse | Assisted aim/steering |
| Left mouse | Cannon; heat-limited, no ammunition |
| Hold right mouse | Acquire a valid target, lock and fire a rocket |
| W / S | Throttle |
| A / D | Fine steering/bank assistance |
| Space | Boost |
| C | Rear glance |
| Q | Enemy ping |
| 1–4 | Plane emotes |
| Escape | Release captured mouse |

The flight manual includes reduced motion, audio controls, render debug channels and leaving the match. Basic gamepad input exists, but hardware controller testing and full remapping are not certified in this MVP.

### Match rules

- Equal aircraft: 100 hull, two starting rockets, finite boost, heat-limited cannon.
- Repair, rocket, boost and shield pickup rings are collected by proximity on the server.
- A geodesic safe zone shrinks over the planet; altitude does not avoid storm damage.
- One emergency redeploy during early phases; reserve aircraft returns without rockets. Final combat phases disable new redeploys.
- Final destruction switches to spectating. The last contender wins; simultaneous final deaths have a deterministic tie-break rather than leaving a deadlocked room.
- Disconnected controls go neutral. Reconnection is bounded; no database or restart recovery exists.

## Verify

```sh
npm run verify
npx playwright install chromium
npm run test:e2e
```

`verify` runs dependency-ordered type checks, package/tool tests, production builds, content validation and ten fixed-seed bot matches, each executed twice and checked for identical event sequences and final state. Headless simulations use **normal match rules** by default and execute the authoritative room logic, not a separate approximation.

```sh
npm run simulate -- --matches=10 --seed=42
npm run simulate -- --matches=100 --fast
npm run validate:content
```

`--fast` explicitly shortens the phase schedule and increases storm damage for accelerated lifecycle testing. It does not change live room defaults. A successful bot simulation does not establish real-device FPS, multiplayer balance or network impairment tolerance.

The Playwright suite checks HTTP validation and two independent browser contexts joining the same room, bot filling, cockpit controls and the flight manual. Screenshots and reports are written under `test-results/`. Browser tests can launch `npm run dev` themselves or reuse an already-running local instance. **Do not rebuild packages or edit server code during a browser test:** development watchers restart the server and discard in-memory rooms.

## Optional LAN play

This is opt-in, not the default. Set root `.env` to the host computer's LAN address:

```dotenv
HOST=0.0.0.0
CLIENT_ORIGIN=http://YOUR_LAN_IP:5173
VITE_SERVER_URL=http://YOUR_LAN_IP:2567
```

Restart `npm run dev`, allow the required ports in your firewall if you choose, and have all pilots (including the host) use `http://YOUR_LAN_IP:5173`. Do not expose the development service to the public Internet. LAN/firewall configuration has not been validated on a second physical device.

## Workspace

- `apps/client`: React application shell, direct Three.js scene, inputs, HUD, audio and prediction.
- `apps/server`: Colyseus room, bots, HTTP sessions, invites and metrics.
- `packages/shared`: flight simulation, protocol, schemas and rules.
- `packages/render`: illustrated materials, MRT contour composition and debug views.
- `packages/content`: original procedural world, pickup, bot and paint manifests.
- `tools`: content validation, invite generation and deterministic match runner.
- `tests/browser`: isolated-browser/HTTP smoke checks.

Health: `http://localhost:2567/healthz`. Metrics: `http://localhost:2567/metrics`.

## Invites and deployment boundary

`ALPHA-LOCAL` is a **development-only** bypass. For signed codes, set a real `INVITE_SECRET` of at least 32 random characters, then run:

```sh
npm run invite -- --uses=20 --hours=72
```

Invite-use counters and rooms are in memory and reset on server restart. Cloudflare/Fly.io config files are starting points, **not evidence of deployment**. Docker and LAN configurations are provided but are not part of the verified release path. Before public hosting, address operational rate limiting, TLS/origin policy, persistence, load testing and the full alpha acceptance campaign.

## Known MVP limits

Procedural geometry replaces a Blender/glTF/KTX2 production asset pipeline. Terrain collision is simplified; detailed landmark/plane collision, lag-compensated cannon rewind, final LUT/SMAA polish, robust controller remapping, full accessibility certification, packet-loss/performance benchmarks and long soaks remain outside this MVP. Rendering uses system fonts, original geometry/shaders and synthesized sounds; no Messenger captures are loaded into the game.
