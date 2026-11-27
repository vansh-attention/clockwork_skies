# Coastal World

Coastal World was a browser world of small islands explored on foot. Merci-Michel made it for the bank at coastalbank.com, and it was Awwwards Site of the Month in August 2022. The game is offline, so these notes come from archived bundles and published write-ups. The movement and camera numbers are behaviour constants read from the archived, minified code, described here in our own words. Which bundle each came from was not recorded, so they are uncited until checked (see "Evidence"). Nothing has been measured live.

## Evidence

- **Uncited, to verify.** The numbers in "Stack", "Movement", "Camera", "Things near the camera dissolve", "Frame-time smoothing" and "Quality steps" were read from archived bundles during the planning research. No Wayback address, file name, size, SHA-256 or offset was kept for them. Until they are cited, they fall short of this folder's rule (`README.md`, "The rule"), so treat them as leads to check, not findings.
- **How they get cited.** The protocol's attempt (see "Protocol", step 8) notes in the evidence folder each bundle it reads: its Wayback address, file name, size and SHA-256. Each number here then gets its bundle and an offset, as in `messenger-controls.md`. A number that cannot be found again is dropped.
- **Not from the code:** "Availability" comes from what the addresses answered on 27 Nov 2026 and what the Wayback Machine's index lists. "Water in three parts" and "Published sources" link the write-ups they quote.

## Availability

- **Offline.** On 27 Nov 2026, coastalworld.com and www.coastalworld.com both answered with a 301 redirect to coastalbank.com.
- The Wayback Machine's index shows the last game snapshot on 2026-03-08 and the first redirect on 2026-04-15.
- The bank's own Coastal World page still invites visitors, but its link goes through the redirect.
- **When live**, it needed no account: progress lived in the browser's local storage. An optional email save used reCAPTCHA. It ran on desktop, or on mobile in portrait. Old browsers got a "Sorry" page.
- **The archive** holds about 3,100 captured URLs: 608 GLB models, about 720 AVIF or WebP images, 24 audio files, and the script bundles.
- **Best candidate to boot:** the build made on 2024-11-29.
  - It is captured at https://web.archive.org/web/20250403090825/https://coastalworld.com/, and also at snapshot 20241212052513.
  - Its physics worker, character model, intro island scene with its baked shading, and music are captured.
  - No other island scenes were found for that build, so at best the intro island loads.
  - Whether it boots is untested.
- Other captures exist (2023-09-19 and 2025-11-01). This round makes one attempt only, on the 2025-04-03 snapshot (see "Protocol").

## Stack

*Uncited, to verify (see "Evidence"). Only the use of three.js and Vue is confirmed elsewhere: the Awwwards listing names both.*

- three.js r150: the canvas carries that version in a data attribute. The interface is Vue 3.
- Models are GLB files compressed with Draco or meshopt. The studio wrote its own octree and capsule physics.
- The bundles are minified ES modules with no source maps.
- Sizes in the June 2025 build, uncompressed: main 131 KB, vendor 1.35 MB, WebGL 270 KB. The 2024 physics worker is 104 KB.

## Movement

*Uncited, to verify (see "Evidence").*

The rates below are applied per drawn frame with no frame-time correction, so they act faster on a faster display. On a 144 Hz panel every time constant is 2.4 times shorter. Time constants are given at 60 Hz.

- **Keyboard** (WASD or arrows): 8 directions relative to the camera. The direction eases 7% a frame (about 0.23 s).
- **Mouse:** hold the left button and the character steers toward the cursor. There is no destination and no route finding. Releasing the button stops the character.
  - Speed grows with the cursor's screen distance from the character: nothing under 5 px, and full speed at 90 px straight below it or at 130 px in other directions.
  - The direction eases 14% a frame (about 0.11 s).
- **Touch:** a floating stick appears where the finger lands. Nothing happens under 20 px of drag, full speed comes at 50 px, and the knob is drawn up to 75 px out.
- **Turning:** the body turns toward the direction of travel at 13% a frame (about 0.12 s).

## Camera

*Uncited, to verify (see "Evidence").*

- It follows on a leash, with no free orbit.
- **Landscape:** 50° field of view, 9 units behind horizontally, and 3.7 units above the higher of the character and the ground under the camera. It aims 1.6 units above the character.
- **Portrait:** 70° field of view, 6.7 units behind, and 3.55 units above.
- The aim point eases 40% a frame (about 33 ms), the height 50% (about 24 ms) and the distance 40% (about 33 ms).
- Sideways input swings the camera round the character at up to about 45°/s, so it drifts behind the direction of travel.
- Scripted shots blend in at 5% a frame (about 0.33 s) and out at 1% (about 1.7 s).
- On the islands the camera never pulls in for scenery: a pull-in ray exists but is switched off. A downward ray keeps the camera above the ground.

## Things near the camera dissolve

*Uncited, to verify (see "Evidence"), except the Tropical World quote, which is linked.*

- Every prop, terrain and character shader begins with a dissolve in screen space.
  - Holes open in a staggered grid of dots once a surface is nearer than about 3.3 units.
  - The surface is gone by about 1 unit.
- This is how scenery between the camera and the character gets out of the way. Tropical World, a later project that copies this camera and dissolve, describes it as "disappearing obstacles in front of the camera" (https://discourse.threejs.org/t/tropical-world-client-project-showcase/89554).
- The character also fades out during dialogs.

## Frame-time smoothing

*Uncited, to verify (see "Evidence").*

- Physics runs once per drawn frame, with the step capped at 50 ms and 5 collision substeps. There is no fixed step and no interpolation.
- The 2022–24 builds ran physics in a worker, with a JSON round trip every frame. The 2025 build runs the same loop on the main thread. [inferred: the worker was dropped]
- Animation uses a smoothed frame time, in three stages:
  1. an average of the last 20 frames;
  2. snapped to the period of 30, 60, 120, 144 or 240 Hz when it is within ±0.75 ms of it;
  3. then an average of the last 6.

## Quality steps

*Uncited, to verify (see "Evidence"), except the last point, from the Awwwards write-up.*

- Quality checks the frame rate every second and takes the median of three samples.
- At or below 30 fps it drops two levels. Below 52 fps it drops one. Above 58 fps it rises one.
- It stops flip-flopping between two levels.
- The canvas resolution is capped by its total pixel count.
- The Awwwards write-up confirms quality presets switched by average frame rate, and a large baked shadow map plus a small dynamic one.

## Water in three parts

The Awwwards write-up describes the water in three parts. The quoted words are theirs.
1. **Surface:** "A water surface shader, on a big plane around the island". Noise and smoothstep make two wave patterns, plus slight colour variation.
2. **Fade and waterline:** "A foam / underwater effect, directly in the props and terrain shader". Below the surface, things fade to the water colour like fog. A thin white band marks the waterline, and a wet darkening follows changes in water level.
3. **Particles:** "Walking waves and water drops are done using our particle engine."

## What this means for Little Islands

*These points lean on the uncited numbers above, so check those before a decision rests on them.*

- **Frame time.** Coastal World snaps its animation frame time to the display's period. Our plan's display pacer does the same job for the whole frame, with our own estimator and tests (plan, Stage 2, item 3).
- **Quality.** Coastal World decides on the median of three one-second samples and refuses to flip-flop. Messenger waits at least 4 s between steps. Both keep changes rare. Our plan aims for resolution changes that never stall (Stage 2, item 5).
- **Dissolve.** Not this round: silhouette fade and character fade-out are out of scope (plan, "Not in this round").
- **Water.** Our shore water stays inside our existing water pattern, so it adds no shader program (plan, Stage 6, item 4). A waterline band in the props and terrain shader is a different approach, and we have not planned it.

## Published sources

- The Awwwards case study (August 2022): https://www.awwwards.com/coastal-world-by-merci-michel-wins-site-of-the-month-august-2022.html. It covers:
  - the inputs ("mouse, trackpad, keyboard, or touch");
  - a "one-button" mode on portrait mobile, with its own camera position and field of view;
  - the physics worker;
  - the baked and dynamic shadow maps;
  - the quality presets;
  - the water.
- Merci-Michel's own post: https://mercimichel.medium.com/coastal-world-8f23b945823b. It refuses automated fetches, but a person can read it in a browser.
- A clip of the game: https://www.awwwards.com/inspiration/interactive-menu-navigation-coastal-world
- The Awwwards site listing (three.js and Vue.js): https://www.awwwards.com/sites/coastal-world

## Protocol: one time-boxed attempt

The plan allows one attempt at the archived 2025-04-03 copy, to look at the camera, the dissolve and the shore water. If it fails, the numbers above stand.

1. **Time box:** 30 minutes from launch. Stop early if the intro island has not drawn within 3 minutes of opening the page. The plan sets one attempt but no length, so these two limits are this note's proposal.
2. **Start the driver** on the snapshot, headed, at the panel's own size:
   `node tools/abeto-movement-reference.mjs --native --no-video --url https://web.archive.org/web/20250403090825/https://coastalworld.com/ --output D:/Projects/Game-3JA/analysis/messenger/evidence/<YYYY-MM-DD>/coastal-world`
3. **REA attaches passively** at `127.0.0.1:9338` and records:
   - the network log, listing every 404;
   - a timestamped screencast;
   - a trace of 30 s standing still and 30 s walking, with frame intervals, long tasks and garbage collection;
   - the quality level the game keeps in local storage (`webgl_quality`).
4. **Drive it with the driver only:**
   - Space or clicks to get through the tutorial;
   - 3 s key holds, releases, diagonals and 180° turns;
   - mouse holds (`press-hold`) at 5, 20, 50, 90, 130 and 200 px from the character, in 8 directions;
   - the cursor flipped from side to side;
   - a 10 s sideways hold, for the camera swing;
   - a walk under trees and roofs, and along the shore.
5. **Measure from the frames:**
   - speed against cursor distance;
   - the time to 90% speed and the time to a stop;
   - the turn lag;
   - the camera's distance, height and swing rate;
   - where the dissolve starts and ends;
   - a histogram of frame intervals, which shows whether a 60 fps cap is on;
   - any quality changes;
   - shore frames, for the foam and the depth fade.
6. **Leave alone:** the email save form, reCAPTCHA, sign-in links, partner and app-store links, and coastalbank.com. The driver blocks no requests, so keep away from anything that saves or signs in.
7. **Be gentle with the archive.** Send no parallel requests: its index answered 503 during the research.
8. **Copy nothing into the repo.** Script sources that REA saves go to a scratch folder outside the repo and are deleted afterwards. Before they are deleted, note each one's Wayback address, file name, size and SHA-256 in the evidence folder, with the offset of every number this note takes from it (see "Evidence"). Findings come back here, in our words.
9. **Close the browser** with `{"action":"close"}`, and check that port 9338 is free.
