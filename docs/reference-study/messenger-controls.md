# Messenger: controls and camera

Messenger (Abeto, https://messenger.abeto.co/) is a browser game in Little Islands' style. One character walks a small world, followed by a third-person camera, and it can be played with mouse, keyboard, touch or gamepad. These notes say how its player moves and how its camera follows, as read from its shipped code. Nothing here has been measured live yet. The Stage 1 study session will do that (see "Still to measure live").

## Evidence

- File: `App3D-DwM1eiaC.js`, 1,926,191 bytes, SHA-256 `3b146c7d69d309b3af364e5198880d5975dae2b6daea496e89f8206bb91449d7`. The identity is recorded in `D:/Projects/Game-3JA/analysis/messenger/gameplay-analysis.md`. The local copy was rechecked on 2026-11-27.
- Local copy: `D:/Projects/Game-3JA/analysis/messenger/sources/App3D-DwM1eiaC.js`, outside this repo.
- Offsets are zero-based UTF-16 code-unit offsets (JavaScript string indices) into the file decoded as UTF-8. That string is 1,926,164 code units long. It holds 1,926,157 code points, because 7 characters outside the Basic Multilingual Plane take two units each, the first at index 1,122,168. Past that index, a tool that counts code points numbers the same place up to 7 lower than the offsets given here. They match `gameplay-analysis.md`. They point at the evidence; no code is reproduced here.
- It is not confirmed that the live site still serves this exact file. The driver's `--probe` checks it (`sameSource`).
- The code was read twice: a first study, then an independent re-read that corrected it. The corrections are applied here.

Labels:
- **observed**: read directly in the code at the offsets given;
- **inferred**: worked out from observed values, or from how the code paths combine.

Units: pixels are CSS pixels. Rates are per 60 Hz frame, as the game writes them, and the game corrects them for frame time (see "Camera"). Time constants are given at 60 Hz. Distances are Messenger's world units.

## Mouse

- Holding the left button walks her. A press is enough; no drag is needed. [observed: 1408494]
- Her direction is the screen line from her body to the pointer. Her body point is her feet plus 0.3 of her height, projected with the live camera. [observed: 1409940, 743479, 1365800]
- Screen-up means away from the camera and screen-right means camera-right. [observed: 1409940]
- Speed is the pointer's distance from that point divided by 200 px, capped at 1. It is linear, with no dead zone; any input above 0.00001 counts as moving. [observed: 1406670, 1367291]
- At 1920×1080 CSS, 200 px is 10% of the width or 19% of the height. [inferred]
- The direction is updated only on the press and on pointer moves while held. A still pointer keeps the last direction, so she keeps walking. [observed: 1408494, 719215, 1411265]
- There is no ray onto the ground, no destination and no route finding. The bundle holds no navigation-mesh or route-finding code. [observed: 1409940; absence checked by search]
- With the pointer held straight beside her, she walks a circle at about 92°/s. The camera keeps swinging behind her, and her direction is relative to the camera. [inferred: her facing at 0.075 a step, the camera's turn target at 0.03 and the camera at 0.075, chained]
- Pointing below her turns her round to walk toward the camera, and the camera does not spin. [inferred: 1308239]
- Pressing close to her turns her on the spot. Her facing uses only the input's angle, not its size. [observed: 1369200]
- Pointer capture is taken on the first press, so steering survives leaving the canvas until release. It works only because the input element falls back to the canvas. Without capture, leaving the canvas counts as a release. [observed: 722753, 1125678, 721480]
- The cursor does not change while she is steered. It becomes a pointer over the interface and over characters close enough to talk to. [observed: 1662499, 1560100]

### Clicks and jumps

- A click is a release within 25 px of the press, measured in a straight line, within 0.5 s, with the left button. [observed: 720465]
- For the mouse, a click only closes the quest log and the emoji menu. A quick left click is therefore a short push: she turns part way and steps a little. [observed: 1853879, 1866496; the push is inferred]
- A right button released within 0.5 s of its press jumps, however far the pointer moved. [observed: 1411141]
- The jump has its own mouse-button listeners on the canvas. A right tap while the left button is held jumps without breaking the walk. [observed: 1411063–1411141]
- Pressing right first blocks walking until every button is released. The walk starts only from a left press. A second button pressed during a hold arrives as a pointer move, not as a new press. [observed: 1408494; the reason is inferred]
- The left button never jumps. The middle button and the wheel do nothing in play; only the title's orbit camera uses the wheel. [observed: 1410849, 906183]
- Jump presses are remembered for 75 ms. [observed: 1408213]

### Blocked on the canvas

- Wheel scrolling and the context menu are blocked on the canvas. Double-click is blocked on the whole page. [observed: 733480, 721480, 721783]
- Interface buttons are invisible page elements over the canvas. Presses on them never reach the movement code. [observed: 1783551, 1817665, 1866148, 1876716]

## Keyboard, touch and gamepad

- W, A, S, D and the arrow keys are read by physical key, so other keyboard layouts work. [observed: 1407726]
- The keys combine into one direction of length 1, so diagonals are not faster. [observed: 1407726]
- Space jumps, and must be released before the next jump. [observed: 1407726]
- Shift sprints at 1.3× the input. Sprint is keyboard only: touch and gamepad cannot send it. [observed: 1631733, 1413247]
- Touch: the first finger becomes a floating stick centred where it landed. Its input is the distance divided by 75 px, capped at 1, with no dead zone. [observed: 1410500]
- Only two pointer slots exist, and steering needs slot 0. If the first finger lifts while the second stays down, the second never steers. The next new finger takes slot 0. A third finger is ignored. [observed: 1408751, 1925214]
- A tap by any finger (under 25 px and 0.5 s) jumps, so a second finger can jump while the first steers. [observed: 1410832]
- A faint disc at the tap grows from nothing while it fades, over 0.5 s. [observed: 1405155]
- A ring marks the stick's centre. It fades in at 0.25 a frame and grows from 0.75 to full size. Its knob shows the direction, smoothed at 0.2 a frame. The mouse gets no ring. [observed: 1403989]
- Touch has no camera control and no pinch zoom. [observed; absence]
- Gamepad: the first pad's left stick moves her, and button 0 jumps. [observed: 1411265]
- Each pad axis has a soft dead zone from 0.15 to 0.25 that is not rescaled, so a 0.25 push gives 0.25. [observed: 732825]
- Because the dead zone is per axis, pushes close to an axis snap onto it. [inferred]
- Only the automatic control mode can be reached. A manual mode with drag-to-turn and a fixed stick exists in the code but is never switched on. [observed: 1630969, 1540081, 1891444]

## How input becomes motion

- Keyboard, pointer or finger, and pad inputs are added together and capped at length 1. Shift then multiplies them by 1.3. This runs once per drawn frame. [observed: 1411265]
- Physics runs in fixed 60 Hz steps of 3 substeps. Her drawn position blends between the last two steps, which adds about one step of lag. [observed: 1367232, 1363828–1364312]
- Each step pushes her by 0.005 × the input, in the camera's facing on her ground plane. A partial input therefore pushes less. [observed: 1631733, 1369884]
- Velocity is multiplied by 0.92 each step. Top speed is about 11.5 × the push, reached with a time constant of 0.2 s. [observed: 1631733, 1369884; top speed and time constant inferred]
- With no input on the ground, the 0.92 slides toward 0.65. A stop is soft at first and then firm, about 0.25 s in all. [observed: 1631733; the timing is inferred]
- Speed is capped at 2.7 capsule radii per step. [observed: 1370624]
- With any input, each step turns her 7.5% of the remaining way toward the camera's facing plus the input's angle. That is a time constant of 0.21 s, with no cap on turn speed. [observed: 1369200, 1364073]
- Between speeds of 0.0035 and 0.02 a step, she also turns toward the way she actually moves, so she follows slides along walls. [observed: 1364073]
- The idle pose is gone at about 56% of normal top speed. The run pose blends in only between normal top speed and about 1.16× it, so in practice only sprinting runs. [observed: 1387512, 1388480]
- Clips play on clock time, not on distance walked. [observed: 1387512]
- The input itself is not smoothed; the softness comes from the physics and the camera. Walking starts on the press, with no minimum hold. [observed: 1411265]

## Camera

- While she moves, the camera's turn target eases toward her heading at 0.03 a frame, a time constant of about 0.55 s. [observed: 1305850, 1308239]
- That rate is scaled by 1 − cos(the angle between her heading and the direction to the camera), held at 1 beyond 90°. So it is full when she is side-on or walking away, and zero when she faces the camera. [observed: 1308239–1308344]
- When she stands still, the rate is 0.03 × 0.025 a frame instead: a slow drift with a time constant of about 22 s. [observed: 1308239; the time constant is inferred]
- The tilt target returns to its default at 0.03 a frame at all times. [observed: 1305850]
- The default offset is 1 up and 5 back: 11.3° above level and 5.10 units away. [observed: 1646084]
- Tilt is limited to 45° either side of level. [observed: 1305316]
- The camera's angles follow their targets at 0.075 a frame (0.21 s). [observed: 1305850]
- The camera's actual distance always follows a target distance at 0.035 a frame (about 0.47 s). [observed: 1311215]
- A faster rate of 0.35 moves that target toward the distance the scenery allows, both in and out. Outward growth is capped at 5% of the distance a frame. So pulling in for a wall also takes about 0.5 s. [observed: 1305850, 1310449, 1310525]
- The look-at point follows the top of her head at 0.175 a frame (0.09 s). [observed: 1305850, 1308300]
- An offset tied to her facing sits on top of that point. In landscape it is 1 unit ahead and 0.65 to the side, easing at 0.0125 a frame (1.3 s). In portrait it is 0.5 ahead and 0.25 aside, at 0.03. So she sits off-centre on screen. [observed: 1650081]
- The offset drops to zero when scenery blocks it, or when the camera is squeezed below 75% of its distance. There is no look-ahead from speed. [observed: 1308434]
- Pointer sway, in landscape only: the camera swings up to ±6.75° sideways and ±4.5° up or down with the pointer's screen position, whether a button is held or not. It is smoothed at 0.1, then 0.05, a frame. [observed: 893899, 894350]
- Sway never bends steering: movement uses the camera before sway. [observed]
- Every rate is corrected for frame time. A per-frame factor k becomes 1 − (1 − k)^(frame time × 60), with frame time capped at 100 ms. [observed: 672158, 676644]
- There is no frame-rate cap. [observed]

## What clears or locks input

- Losing focus, or hiding the tab, clears keys, pointer, finger, sprint and jump. While the tab is hidden the input is zero. [observed: 1407645, 1412246]
- The intro, the outfit screen and characters without speech bubbles lock the controls and clear held input. With speech-bubble characters she can keep walking. [observed: 1633937, 1412714]
- Pressing a nearby character with the mouse starts the conversation on the press, with any button. It also starts a brief walk toward the pointer, until the dialogue clears input. [observed: 1560100, 1560530]
- On touch, the tap starts the conversation and cancels that tap's jump. [observed: 1560530]
- No key starts a conversation. Inside one, Space or E advances and Escape closes. [observed: 1528511, 1822740]
- No on-screen control hints were found in the text. Hints drawn into images are not ruled out. [observed; text search only]

## Render scale

- The pixel ratio is capped at 1.15 on screens up to 2×, and at 1.5 above. [observed: 1925062]
- On a 1.25 screen at 1920×1080 CSS, that draws about 2208×1242 pixels. At full scale Little Islands draws 2400×1350 there: our cap is 1.5 (`apps/client/src/city/CityScene.ts`: the `pixelRatio` field's starting value, and the ceiling `adaptResolution` sets on the resolution governor). [inferred]
- An adaptive multiplier on that ratio starts 2 s after launch and checks every 4 s or more. [observed: 889300]
- Below 30 fps the multiplier steps down by 0.1, to a floor of 0.6. At 60 fps or more it steps up by 0.1, to at most 1. It stops after 4 reversals. [observed: 889300]
- A step changes the drawing size through the game's resize event, so each step probably reallocates its buffers. The 4 s spacing and the stop after 4 reversals keep that rare. [observed: 891461; the reallocation is inferred]

## Still to measure live

These come from the plan's Stage 1 study session, with Messenger on the owner's laptop:
- frame spacing and render scale, measured the same way as ours;
- the click and right-click thresholds, by holds either side of 0.5 s and drags either side of 25 px;
- the camera swing, and the real circling rate with the pointer held to one side;
- a reference table of start, stop and turn timings;
- where her drawn point sits on screen, and how 200 px feels at a pixel ratio of 1.25;
- the delay from pointer to motion at 144 Hz;
- whether pointer capture keeps steering outside the window in Chrome on Windows;
- ground speed and foot slide with the pointer close to her.

## What this means for Little Islands

- **Click-a-spot is our own design.** Messenger has no destination, no ground pick and no route finding: it steers toward a held pointer. Nothing in it says how a walk to a spot should look or end.
- **Click rule.** We take its form: a press released within 0.5 s, near where it started, is a click.
  - Messenger allows 25 px, because a drag does nothing there.
  - Our plan allows 6 px, because a left drag still turns our view (plan, Stage 3).
- **Right-click jump.** We take it: a right press released within 0.5 s jumps, and it works while the left button is held. Ours also needs no drag, because a right drag turns our view.
- **Held buttons.** Our input layer reads the held buttons from every pointer event (plan, Stage 3), so a button pressed while another is held is still seen. Messenger misses it, which is why pressing right first blocks its walk.
- **Blocking.** We take it: the context menu and wheel scrolling are blocked on the canvas. Our wheel still zooms.
- **Clearing.** We take it: held input clears on blur, on a hidden tab, and when a pause or dialog takes over. The plan adds lost pointer capture (Stage 3). Today `apps/client/src/courier/CourierController.ts` clears keys on blur only (`DomWalkKeys.attach`).
- **Camera swing.** We take its rate for walks to a spot:
  - 0.03 a frame (about 0.55 s), scaled by how side-on she is;
  - ×0.025 when she stands (about 22 s);
  - in frame-time form, 1 − (1 − k)^(dt × 60), so it is the same at 60 and 144 Hz;
  - never while the player drags or for 0.6 s after, and never under reduced motion (plan, Stage 3).
- **Sprint.** Ours is 1.40× the jog (`apps/client/src/courier/walker.ts`, line 34, fitted to a live trace that measured 1.42). Messenger's code multiplies the input by 1.3. No change without the owner's OK.
- **Reduced motion.** Messenger has none: the bundle never checks for it. Our reduced-motion rules are our own.
- **Render scale.** Messenger caps the pixel ratio at 1.15 on screens up to 2×. Its adaptive steps are 0.1, start after 2 s, check every 4 s or more, and stop at a floor of 0.6.
  - The plan offers a 1.15 ceiling for the owner to judge from stills and GPU time (Stage 2).
  - Messenger keeps its steps rare. Our plan goes further: a resolution change should never stall (Stage 2, item 5).
- **Not taken this round:** hold-to-steer, the touch stick, the gamepad, pointer sway and the framing offset.
