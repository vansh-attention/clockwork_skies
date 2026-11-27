# KODE Sports Club: click-to-move (stub)

KODE Sports Club is a browser world of a sports park, built by Merci-Michel with three.js and Draco. It was Awwwards Site of the Month in November 2020. It is live at https://www.kodeclubs.com, which answered 200 during this round's research (November 2026). It is the one live game in this style with click-to-move, and it comes from the studio that made Coastal World. That makes it our click-to-move reference in place of the offline Coastal World.

This note is a stub. The Stage 1 study session fills in the measurements below.

## What is known

All of this comes from the studio's own write-up on Awwwards: https://www.awwwards.com/kode-sports-club-by-merci-michel-wins-site-of-the-month-november-2020.html. Nothing has been measured yet.

- **First idea: point and click, with route finding.**
  - They built a navigation mesh: a simplified map with faces where characters can go and holes where they cannot.
  - An existing route-finding library ran over that mesh.
  - On their complex mesh it sometimes gave "unexpected results". After several attempts to fix it, they dropped it.
- **Second idea: a joystick, roaming freely.**
  - They dropped it because it "made u-turns too difficult".
  - A second stick might have helped, but seemed too complicated for non-gamers.
- **What shipped: clicks on an invisible flat plane.**
  - Clicks are cast onto an abstract horizontal plane, not onto the navigation mesh.
  - A simplified navigation mesh still gives the character's height, because the park has slopes and bridges.
- **Cheap height checks.**
  - The mesh's faces are sorted by their centres into a 10 × 10 grid.
  - Rays test only the faces in the character's cell.
  - The same grid adds and removes physics objects as the character moves.
- **Camera.**
  - The move between the park overview and third-person control has no cuts.
  - A fixed-rotation camera made steering easier, but felt less immersive and hid the park's scale. They kept a freer camera.
- **Not stated:**
  - whether the character walks in a straight line;
  - how walls and other obstacles stop it;
  - whether a destination mark is shown.

## Why it matters to Little Islands

- Click-a-spot is our own design (see `messenger-controls.md`). KODE shows how a player should feel it: the delay, the path, the arrival and the mark.
- KODE dropped route finding because its mesh gave odd routes. Our plan finds routes on a grid built from our own walk world, and checks that grid against the walk world's blocking at 20,000 points (plan, Stage 3).

## Measurements for the study session

From the plan (Stage 1). Results go in the last column, with the evidence folder's date.

| Measure | How | Result |
| --- | --- | --- |
| Delay from click to motion | A `click` on open ground ahead. Find the first frame with motion in a timestamped screencast or trace, and compare it with the click's page-clock time in `actions.json`. | |
| Path shape | Clicks past a bench, a wall corner and a fence. Does it walk straight, slide along the obstacle, stop, or go round? | |
| Speed | Clicks at three distances. Ground speed over time, and whether it depends on the distance. | |
| Arrival and stop | How far from the spot it stops, whether it slows down before the spot, and any overshoot. | |
| Destination mark | Whether a mark is shown, and its shape, size, colour and timing. | |
| Camera | What the camera does during a click-walk (swings behind, holds, or follows) and on arrival. | |

Also try:
- a click on a slope or a bridge, to see the height from the plane pick;
- a click on a building or on water, to see what happens with a spot it cannot reach;
- a second click while walking, to see whether it retargets;
- a right click and a drag, to see whether the camera turns.

## How to run

```sh
node tools/abeto-movement-reference.mjs --native --no-video --url https://www.kodeclubs.com --output D:/Projects/Game-3JA/analysis/messenger/evidence/<YYYY-MM-DD>/kode
```

Example commands, once the park is on screen. A long `settle` keeps the closing screenshot until the walk has ended.

```json
{"action":"click","x":900,"y":560,"name":"click-ahead","settle":3000}
{"action":"click","x":400,"y":560,"name":"click-left","settle":300}
{"action":"click","x":900,"y":500,"name":"retarget-while-walking","settle":3000}
{"action":"drag","button":"right","from":[640,400],"to":[840,400],"ms":600,"steps":30,"name":"right-drag"}
{"action":"close"}
```

See `README.md` for the driver's options and commands, and for the rule: behaviour only, in our own words.
