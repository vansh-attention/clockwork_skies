---
name: Little Islands
description: A small painted island of brick lanes, corner shops, gardens and a winding river, read through an inked paper guide.
colors:
  ink: "#283b3b"
  ink-body: "#2f4844"
  ink-line: "#4b5c52"
  ink-mute: "#435e53"
  ink-label: "#5d7165"
  eyebrow-umber: "#7d6251"
  paper: "#f6f0db"
  paper-cream: "#faf3df"
  paper-boot: "#f4eeda"
  paper-hover: "#fff9ea"
  copper: "#b54332"
  copper-hover: "#9c3c2e"
  copper-deep: "#7e3429"
  on-copper: "#fff4d8"
  focus-amber: "#c17636"
  garden-green: "#3d6653"
  key-green-edge: "#24473a"
  selected-slate: "#344f48"
  selected-gilt: "#e3cb8c"
  scrim: "#1f333057"
  map-sea: "#cfe2da"
  map-shore: "#f4ecd4"
  map-green: "#b5cba0"
  map-river: "#7fb4ae"
  toast-good: "#28594c"
  toast-warn: "#9a4129"
  world-sky-zenith: "#62bbb7"
  world-sky-horizon: "#9edbcd"
  world-sky-below: "#8ec4c1"
  world-cloud: "#9ee3d4"
  world-haze: "#a3bdb4"
  world-ink: "#2e333d"
  world-sea: "#62aaa6"
  world-river: "#4f8884"
  world-grass: "#6d9d61"
  world-leaf: "#679f66"
  world-red-brick: "#ad6f5a"
  world-stock-brick: "#c9b080"
  world-stucco: "#d5ded1"
  world-slate-roof: "#5f6c78"
  world-tile-roof: "#b4623f"
  world-paving: "#c7d2c0"
  world-road: "#7c9991"
  world-pillar-red: "#c43e2f"
  world-gilt: "#dcae4a"
typography:
  wordmark:
    fontFamily: "Georgia, 'Palatino Linotype', serif"
    fontSize: "clamp(56px, min(15vw, 11.4vh), 112px)"
    fontWeight: 400
    lineHeight: 0.82
    letterSpacing: "-0.07em"
  wordmark-kicker:
    fontFamily: "'Trebuchet MS', 'Gill Sans', sans-serif"
    fontSize: "0.3em"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "0.28em"
  display:
    fontFamily: "Georgia, 'Palatino Linotype', serif"
    fontSize: "clamp(40px, 7.2vw, 84px)"
    fontWeight: 400
    lineHeight: 0.98
    letterSpacing: "-0.045em"
  headline:
    fontFamily: "Georgia, 'Palatino Linotype', serif"
    fontSize: "34px"
    fontWeight: 400
    lineHeight: 1.08
    letterSpacing: "-0.035em"
  title:
    fontFamily: "Georgia, 'Palatino Linotype', serif"
    fontSize: "22px"
    fontWeight: 400
    lineHeight: 1.12
    letterSpacing: "-0.025em"
  speech:
    fontFamily: "Georgia, 'Palatino Linotype', serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.46
  body:
    fontFamily: "'Trebuchet MS', 'Gill Sans', sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.6
  label:
    fontFamily: "'Trebuchet MS', 'Gill Sans', sans-serif"
    fontSize: "11px"
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: "0.14em"
  eyebrow:
    fontFamily: "'Trebuchet MS', 'Gill Sans', sans-serif"
    fontSize: "8px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "0.17em"
  key:
    fontFamily: "'Trebuchet MS', 'Gill Sans', sans-serif"
    fontSize: "13px"
    fontWeight: 700
    lineHeight: 1
rounded:
  none: "0px"
  key: "2px"
  mark: "50%"
spacing:
  hairline: "1px"
  xs: "6px"
  sm: "12px"
  md: "16px"
  lg: "24px"
  edge: "28px"
  edge-phone: "12px"
  touch: "44px"
components:
  button-primary:
    backgroundColor: "{colors.copper}"
    textColor: "{colors.on-copper}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "0 20px"
    height: "50px"
  button-primary-hover:
    backgroundColor: "{colors.copper-hover}"
  button-secondary:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "0 16px"
    height: "50px"
  button-secondary-hover:
    backgroundColor: "{colors.paper-hover}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "0 18px"
    height: "44px"
  prompt:
    backgroundColor: "{colors.paper-cream}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "7px 20px 7px 9px"
    height: "46px"
  key-cap:
    backgroundColor: "{colors.garden-green}"
    textColor: "{colors.paper}"
    typography: "{typography.key}"
    rounded: "{rounded.key}"
    size: "28px"
  errand-chip:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    width: "284px"
  speech-card:
    backgroundColor: "{colors.paper-cream}"
    textColor: "{colors.ink}"
    typography: "{typography.speech}"
    rounded: "{rounded.none}"
    padding: "15px 62px 17px 20px"
    width: "480px"
  district-row-selected:
    backgroundColor: "{colors.selected-slate}"
    textColor: "{colors.paper}"
    rounded: "{rounded.none}"
    height: "40px"
  sheet:
    backgroundColor: "{colors.paper-cream}"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    width: "min(1080px, calc(100% - 32px))"
  toast:
    backgroundColor: "{colors.paper-cream}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "8px 16px 8px 13px"
---

# Design System: Little Islands

## Overview

**Creative North Star: "The Inked Guidebook"**

Little Islands is two pictures laid on top of each other. Underneath is the island: a small painted town of brick lanes, slate roofs, plane trees and a green river, cel-shaded and outlined in slate ink under a flat turquoise sky. On top is the guide to it: cream paper, slate type, hairline rules, hard printed shadows and brick-red stamps. The interface never pretends to be part of the town and never floats as glass over it. It is a printed guide in your hand, and the town is what the guide describes. The loading page makes this literal: the title is drawn in ink on paper with a sketched island turning beneath it, and an iris opens from that drawing onto the painted island in exactly the same place.

The mood is peaceful, unhurried and a little bookish: a pocket London with an anime softness to its people and its errands. There are no timers that shout, no scores and no combat. Density is low. Most of the screen is the town, and the guide's furniture keeps to the edges at a 28px margin. Every word on the screen is either a small tracked capital label in Trebuchet, which works like the guide's printed captions, or a sentence in Georgia, which works like its text and its people's voices.

The look's technique comes from **Abeto Messenger**, the project's reference for cel shading, painted materials, outlines and street-level framing. Only the technique is taken. Every building, character, name, line of dialogue, colour value and sound in Little Islands is original. Nothing captured from the reference is loaded into the game, and nothing from any other existing game or film is recreated. The default island has no clockwork motifs. The gears, tower and sky rings belonged to the older Clockwork Skies rebuild, which was retired.

**Key Characteristics:**
- Cream paper, slate ink and one brick-red copper. The interface has no other hues except the map's flattened town colours and the district accents.
- Square corners, 1px rules and hard offset shadows with no blur, like ink and paper rather than screens.
- Georgia for anything read as text or speech. Small tracked Trebuchet capitals for anything read as a label.
- A painted 3D world: two-tone cel shading, coloured shade, slate outlines that are never black, flat turquoise sky, distance haze.
- Motion borrowed from paper: sheets unfold from the middle, stamps thump down, irises close and open, lines are drawn stroke by stroke.
- Every moving thing has a still equivalent under reduced motion.

## Colors

The interface is cream paper printed in slate ink with one brick-red copper. The world is warm brick and stucco under a cool turquoise sky, with every shade kept coloured.

### Primary
- **Brick Copper** (copper): the one action colour. It covers the main button ("TAKE A WALK", the errand call to action, "Go there" on the map), the marker diamond and dart pointing where to go next, the stamps, the picked map pin, the "you are here" dot, the wordmark's "ISLANDS", and the title of a scene card or ending. On hover it darkens to **Fired Copper** (copper-hover). Its pressed edge and hard drop under buttons are **Kiln Shadow** (copper-deep). Text on it is **Warm Cream** (on-copper), never pure white.
- **Pillar-Box Red** (world-pillar-red): copper's twin in the painted world. It is kept for small accents such as signs and post boxes, never for whole buildings.

### Secondary
- **Garden Green** (garden-green): the key caps (E, the walk keys) with a darker bottom edge in **Hedge Shadow** (key-green-edge), the checkbox and slider accent, and the green weight on the bell rope. It means "your hand goes here" rather than "go here".
- **Lamp Gilt** (selected-gilt): the small abbreviation on a selected district row, shown against Slate Selected.

### Tertiary: district accents
Each of the eight places carries its own muted accent. It appears as the 3px left rule on a selected district row and the 4px left rule of its district card, set through `--accent`: Regent's Park `#50775d`, St Paul's `#8b8c7b`, Tower Wharf `#4d858a`, Battersea `#ad6549`, Westminster `#ad8b4e`, Kew Gardens `#708a5f`, Covent Garden `#b7543f`, Bloomsbury `#71846a`. Accents tint a rule. They never fill a panel.

### Neutral
- **Slate Ink** (ink): every heading, label and line of speech, the selected-state ground, and the wordmark's kicker. It is a deep green-blue slate, never black.
- **Body Slate** (ink-body): longer reading text such as the title blurb, notes, the premise and narrator lines.
- **Rule Slate** (ink-line): the 1px edge of every card and sheet, the narrator's side rule, and the paper disc behind the off-screen marker.
- **Quiet Slate** (ink-mute) and **Caption Slate** (ink-label): secondary text, objectives, map notes, small captions and row headings.
- **Umber Eyebrow** (eyebrow-umber): the eyebrow labels on the errand chip and the stamp card ("ERRAND 3 OF 10"), a warm brown so eyebrows read as printed captions, not controls.
- **Guide Paper** (paper): panels that sit on the town, such as the header plates, district list, errand chip, map button and caption. It is used at 87 to 92% opacity (`#f6f0dbeb`, `#f6f0dbed`), so the town shows faintly through.
- **Cream Sheet** (paper-cream): opaque reading surfaces such as the map, stamp card, speech card, prompt, toast, note and ending.
- **Boot Paper** (paper-boot): the loading page and scene cards, the full-screen paper the iris cuts through.
- **Hover Paper** (paper-hover): the hover state of every paper control, a step lighter than the paper.
- **Slate Selected** (selected-slate): the ground of a pressed row, such as a district, a map place or an open stamp card toggle. Text on it turns to paper.
- **Dusk Scrim** (scrim): the translucent slate laid under the map and the stamp card.
- **Focus Amber** (focus-amber): the 3px focus outline on buttons and fields, offset 5px. The canvas takes a copper outline inset 3px instead.

### The map's printed town
The map flattens the painted town the way a printed map would: **Map Sea** (map-sea) water, **Map Shore** (map-shore) land with a 2.2px slate coast, **Map Green** (map-green) parks, **Map River** (map-river), and near-white streets (`#fffdf5`). Pins are cream discs with a slate ring and turn copper when picked.

### The painted world
The world's colours are lit values. The shade colour follows from each one by a single rule (same hue, a touch warmer, same saturation, half the value), so shade is always coloured and never grey.
- **Sky:** a flat **Turquoise Sky** (world-sky-zenith) above a paler **Sea Haze Horizon** (world-sky-horizon), **Void Haze** (world-sky-below) under the islands, and hard-edged one-tone **Mint Cloud** (world-cloud). Drifting dust specks are `#f7f3e2`.
- **Air:** near haze is **Mint Grey Haze** (world-haze). The far haze is the horizon colour. Haze is thick at street level (density 0.0034) and thin from above (0.00058).
- **Ink:** outlines are **Blue Slate Ink** (world-ink), never black, and take 8 to 18% of the colour of whatever they outline.
- **Town:** **Red Brick** (world-red-brick), **Stock Brick** (world-stock-brick), white **Stucco** (world-stucco), **Welsh Slate** (world-slate-roof) roofs with occasional **Clay Tile** (world-tile-roof), **Portland Paving** (world-paving), and a blue-green **Tarmac** (world-road).
- **Living things:** **Lawn** (world-grass), three plane-tree greens from `#4d8b62` to `#8ab26c` around **Plane Leaf** (world-leaf), **Harbour Sea** (world-sea) and a deeper **River Green** (world-river). Gilt (world-gilt) is kept for clock faces and trim.
- **Surface marks:** most surfaces carry painted marks (brick courses, slate, flagstones, grass, water, leaves, hatching) that fade with distance, so far views read as calm masses and close views show texture.

### Time of day
The day moves through three lights, changed only while a scene card covers the screen. **Morning** is the default above. **Afternoon** brings a higher south-west sun, a slightly deeper sky (`#5fb7b9`), paler cloud and faintly warmer lights. **Golden hour** brings a low west-south-west sun, cream and peach cloud (`#f3e2c0` / `#e6c3a2`) over a pale gold horizon (`#d9dcc0`), and warm lights while the shade keeps its teal. The passing light is off by default until the stills are approved.

### Named Rules
**The One Copper Rule.** Copper marks the next thing to do or the thing just done: the primary action, where the marker points, a stamp. A view shows one copper action at most. Copper never fills a panel and never colours body text.

**The Never-Black Rule.** No interface text, line or world outline is black. Ink is slate (`#283b3b` on paper, `#2e333d` in the world), and shade is the lit colour at half value, never grey.

**The Paper-Not-Glass Rule.** Panels are paper, opaque or nearly so. No backdrop blur, frosted glass or glow is used on the island. The legacy blur on the courier panel is switched off there on purpose.

## Typography

**Display Font:** Georgia (with 'Palatino Linotype', serif)
**Body Font:** Trebuchet MS (with 'Gill Sans', sans-serif)
**Label Font:** Trebuchet MS in bold tracked capitals

**Character:** An old guidebook's pairing. A bookish serif carries everything that is read or spoken: place names, errand titles, letters, what people say. A humanist sans set small, bold and widely spaced carries everything that labels: buttons, eyebrows, keys, counts. Both are system fonts, so nothing has to download before the town appears.

### Hierarchy
- **Wordmark** (Georgia 400, clamp(56px, min(15vw, 11.4vh), 112px), line-height 0.82, tracking -0.07em): "ISLANDS" in copper, with "LITTLE" above it as a **kicker** (Trebuchet 700 at 0.3em, tracking 0.28em). It is used only on the loading page and the title, in the same place on both, and it never moves.
- **Display** (Georgia 400, clamp(40px, 7.2vw, 84px), line-height 0.98, tracking -0.045em): scene card titles, in copper on boot paper.
- **Headline** (Georgia 400, 34px, line-height 1.08, tracking -0.035em): district card names. The map and the guide use 31px, the ending 30px in copper, and 28px on phones.
- **Title** (Georgia 400, 22px, line-height 1.12, tracking -0.025em): errand titles in the chip. Map notes use 20px and stamp card cells 16px.
- **Speech** (Georgia 400, 17px, line-height 1.46): what islanders say. The narrator's lines are italic in Body Slate. Letters and notes use 14 to 15px Georgia, often in italic.
- **Body** (Trebuchet 400, 12 to 14px, line-height 1.6 to 1.65): blurbs, card text and map notes. Reading text is capped at 60 to 68ch.
- **Label** (Trebuchet 700, 10 to 12px, tracking 0.08 to 0.15em, capitals): buttons, toasts, prompts, map headers.
- **Eyebrow** (Trebuchet 700, 8 to 9px, tracking 0.16 to 0.17em, capitals): the line above a card's title, such as "ERRAND 3 OF 10", "ISLANDER" or "THE STAMP CARD".
- **Numerals:** the clock and counts use tabular figures. The header's time is set in Georgia at 22px.

### Named Rules
**The Two Voices Rule.** If it is read or spoken, it is Georgia in sentence case. If it labels or commands, it is Trebuchet in tracked capitals. Never set a sentence in tracked capitals, and never set a button in Georgia.

**The Thin-Weight Serif Rule.** Georgia is always weight 400. Emphasis comes from copper, italics or size, never from bold serif.

**The Optical-Centre Rule.** Tracked capitals carry their spacing after the last letter, so centred tracked lines take a matching negative right margin (for example `margin-right: -.18em`) to sit truly centred.

## Layout

The town fills the whole screen at all times (`100svh`, no scrolling) and the guide's furniture keeps to its edges. Overlays never take a click except on actual controls, so a click anywhere else still reaches the town.

- **Edges:** furniture sits 28px from the screen's edge on desktop and 12px on phones. The title uses a fluid edge of clamp(24px, 3.4vw, 56px).
- **Fixed places:** the header (wordmark, time plate, MAP and GUIDE) runs across the top at 23px. The errand chip or district list sits top left at 97px. The toast and the opening note sit top centre at 84px. The bell, speech, prompt and in-air strip stack in one centred column 84px from the bottom (104px on touch screens, clear of JUMP). The map button sits bottom left.
- **Title:** the wordmark is centred at the top. Two buttons sit beneath it (212px each, 50px tall, 12px apart), and the island is left alone beneath them. A soft paper gradient (`#f1efda` from 62% to 0 over the top 54%) lifts the words off the sky.
- **Sheets:** the map (up to 1080px wide) and the stamp card (up to 900px) are centred sheets with 16px of town showing around them, over the scrim. The map is a two-column grid (plan 1.18fr, notes 0.82fr) that becomes one column below 860px.
- **Layers:** furniture 2, cards 3, sheets 5 and 6, scene card 10, loading page 20.
- **Touch:** every control is at least 44px. A finger gets a 64px round JUMP button at the bottom right.
- **Breakpoints:** 700px wide (phone: the wordmark text, footer and key hints are hidden, the district list becomes a scrolling strip along the bottom, and the errand chip becomes one line under the header), 860px (map goes to one column), 960px (toasts move to the bottom), 1040px (the top column moves clear of the chip). Short screens drop the title blurb at 720px tall and the footer at 620px, and tighten the title at 480px.
- **Rhythm:** spacing is set by hand in small steps (6, 8, 12, 14, 16, 20, 24px) rather than from a strict scale. Gaps inside a panel are 7 to 12px and padding is 12 to 24px.

## Elevation & Depth

The interface is flat paper with printed depth. Panels lift off the town on hard offset shadows with no blur, like a card laid on a card. Shadows are tinted slate at low opacity and always fall down and to the right, except on a panel that opens from the right edge, whose shadow falls down and to the left. Depth inside the world comes from the painting itself: cel shading, cast shadows from one sun, coloured shade, slate outlines and haze that thickens with distance.

### Shadow Vocabulary
- **Plate** (`box-shadow: 2px 2px 0 #283b3b22`): the header plates and captions, things lying flat on the town.
- **Panel** (`box-shadow: 3px 3px 0 #283b3b22`): the errand chip, district list, bell and wait ring. Prompts and toasts use the stronger `#283b3b33`.
- **Card** (`box-shadow: 4px 4px 0 #283b3b33`): speech cards, district cards, notes and letters.
- **Sheet** (`box-shadow: 6px 6px 0 #283b3b33`): the map, the stamp card and the ending.
- **Guide** (`box-shadow: -5px 5px 0 #283b3b33`): the guide panel that opens from the right.
- **Button edge** (`box-shadow: 0 3px 0 #7e3429`): under copper buttons, as a raised key. When pressed, the button moves down 2px and the edge shrinks to 1px.
- **Press** (`translate(2px, 2px)` with the shadow shrinking to `1px 1px 0`): paper controls such as the prompt and JUMP are pushed into the page.

### Named Rules
**The No-Blur Rule.** Interface shadows have zero blur radius. A soft shadow or glow reads as a screen, not as paper.

**The Haze-Is-Distance Rule.** In the world, distance is haze and fading ink, not darkness. Lines fade out between 45 and 420 units at street level (keeping 14%) and between 420 and 3,200 units from above (keeping 30%).

## Shapes

The form language is the printed rectangle. Panels, cards, sheets and buttons have square corners (0px). The only exception is the key cap, at 2px, like a real key. Circles are kept for marks: the wordmark's emblem, map pins, step dots, the wait ring, the off-screen marker's paper disc, the errand stamps and JUMP. A diamond (a square turned 45°) means "here": the objective bullet and the old courier marker. Stamps are drawn in copper, tilted a few degrees and multiplied into the paper, so they soak in like real ink. Edges are 1px rules in Rule Slate (often at 47% opacity, `#4b5c5277`). The one heavier rule is the 3 to 4px coloured spine on a selected row or a speech or district card: copper for an islander, Rule Slate for the narrator, the place's accent for a district.

In the world, shapes are simple, slightly chunky toy forms. Houses are seen from the corner with pitched slate roofs and chimneys, trees are rounded leaf masses, and people have large heads and anime faces. Everything is outlined.

## Components

### Buttons
Buttons are tactile and printed. They feel like a key you press into paper.
- **Shape:** square corners (0px), 1px border in the text colour.
- **Primary** ("TAKE A WALK", the errand call to action, "Go there"): copper ground, Warm Cream text, Trebuchet 700 at 11px, tracking 0.15em, 50px tall on the title (34 to 40px elsewhere), with a 3px Kiln Shadow edge underneath. An arrow icon (15px, 1.5px stroke, square caps) nudges 2px up and right on hover.
- **Hover / Focus:** copper darkens to Fired Copper over 0.18s. Pressing moves the button down 2px and shrinks the edge to 1px over 0.12s. Focus shows a 3px Focus Amber outline offset 5px.
- **Secondary** ("VIEW THE ISLAND"): Guide Paper at about 87% opacity with a slate border (`#51625c`), turning to Hover Paper.
- **Ghost** (district actions, the ending's other choices, "Moor"): transparent with a faint border (`#63746a66`), turning to Hover Paper. A "back" ghost button takes copper text.
- **Header buttons** (MAP, GUIDE): paper plates 39px tall, 11px tracked capitals.

### Key caps and the prompt
- **Key cap:** a Garden Green square (28px, 2px corners) with a 3px Hedge Shadow bottom edge and paper-coloured Trebuchet 700 at 13px. It is a little physical key printed into the interface.
- **Prompt:** what E does here, set as a button a finger can also press. A Cream Sheet strip 46px tall with a slate rule and a 3px offset shadow, the key cap at its left, and 12px bold text. It rises 8px into place over 0.3s.

### Errand chip
The current errand, top left: a Guide Paper panel 284px wide. A head line holds the umber eyebrow ("ERRAND 3 OF 10") and a copper "STAMP CARD" toggle. Beneath it are the errand title in Georgia at 22px and an objective line led by a small copper diamond, with the count in copper tabular figures. When an errand is finished, a copper stamp thumps down across the chip. It drops in 120ms from 1.35× scale, the chip dips 2px under it, the objective turns to Georgia italic, and after 900ms in all it turns to the next errand. On phones the chip shrinks to one line under the header. Its accessible name is always "Current errand", never "Current task".

### Speech and captions
- **Conversation:** the district card made small. A Cream Sheet card 480px wide with a 4px copper spine, the speaker's name as a copper eyebrow, the line in Georgia at 17px, and a small copper triangle at the bottom right that nudges 3px back and forth to say "more". The whole card takes the click.
- **Narrator:** the same card with a Rule Slate spine and the line in italic.
- **Caption:** the same card worn thin. A 1px spine, 86% paper, a lighter shadow, 15px text. It comes and goes on its own over 5s and takes no click.

### Cards / Containers
- **Corner Style:** square (0px).
- **Background:** Guide Paper (87 to 92%) for furniture on the town, Cream Sheet (opaque or 96 to 97%) for anything to read.
- **Shadow Strategy:** Plate, Panel, Card or Sheet by how far it lifts (see Elevation & Depth).
- **Border:** 1px Rule Slate, at 47% opacity on furniture and full strength on cards and sheets.
- **Internal Padding:** 12 to 14px on furniture, 15 to 22px on cards, 22 to 36px on sheets.
- **District card:** bottom centre, 480px. An eyebrow, the place name in Georgia at 34px, 12px body text at line-height 1.65, a row of ghost actions, and a 4px accent spine.

### Navigation
- **District list:** a Guide Paper panel 204px wide, top left, with an 8px eyebrow heading and rows 40px tall. Each row has a small abbreviation, then the name in 11px Trebuchet. Hover lightens to Hover Paper. A selected row turns Slate Selected with paper text, a gilt abbreviation and the place's accent as a 3px left rule. On phones the list becomes a scrolling strip along the bottom, and the accent moves to the top edge of each item.
- **Map:** a Cream Sheet that unfolds from the middle (clip-path from 44% inset to full over 0.45s). The printed plan is on the left. Numbered places are on the right as 44px rows with a ringed number, a 14px name and an 11px tracked district. The "you are here" pin pings outward every 1.9s.

### Stamp card
The whole day on one sheet: the Georgia premise, then three rows (morning, afternoon, evening) of errand cells. Each cell has a 64px ring in Georgia. An open errand's ring is dashed copper, the errand in hand has a solid ring doubled like a postmark, and a finished one holds its stamp. Locked cells are faint dashed rings. Under the title, each cell carries its place in tracked capitals, a blurb, and the keepsake in Georgia italic. Keepsakes appear only here, never as 3D objects.

### Off-screen marker
Where to go next, when it is off the screen: a 34px Cream Sheet disc with a slate rule and a 2px shadow, holding a copper dart that turns to point. Under it, a small paper tag names the place.

### Scene card
A chapter break. Boot paper closes over the town from the corners as an iris (0.7s), holds with a copper Georgia display title, a 56px ink rule and a short line of text (1.4s), and opens again on the loading page's curve (1s). The light of day changes only under it.

### Loading page
"Inking the rooftops." The title lockup in ink on Boot Paper. Beneath it, a 132px hairline with a 44px copper bar travelling along it, and the island sketched in ink: an ellipse of shore and a ring of little house cards that rise one after another while the disc turns once every 171s at the painted island's own tilt (66°). Everything moves by transform and opacity alone, so it keeps moving while the page is busy building the town. When the town has drawn its first frame, an iris opens from the island's centre and the painted island is underneath, in the same place.

### Signature motion
- **Easing:** `cubic-bezier(.16, 1, .3, 1)` is the house curve for anything arriving: sheets, rises, settles. Irises close on `cubic-bezier(.5, 0, .3, 1)` and open on `cubic-bezier(.6, 0, .3, 1)`. Stamps land on `cubic-bezier(.55, 0, 1, .45)`.
- **Vocabulary:** unfold from the middle (sheets, notes, letters), rise 8 to 10px (prompts, speech, title words), thump (stamps), iris (loading, scene cards), drawn stroke by stroke (the postcard's horizon, the wait ring), flap open (letters in the air).
- **World motion:** the outlines boil (wobble by up to 0.9px, redrawn eight times a second like hand-inked animation) on the title and overview. They hold still while walking, where boil reads as judder.
- **Reduced motion** is honoured both from the system setting and from the guide's own switch. Every animation and transition stops. The few that carry information come back in a still form: scene cards fade over the same 3.1s with no iris, the bell rope becomes a filling bar, the wait ring still fills, and the postcard's strokes appear whole one at a time.

## Do's and Don'ts

### Do:
- **Do** set every new piece of interface in paper, slate ink and at most one copper action, with square corners, 1px Rule Slate edges and a hard offset shadow from the vocabulary (2/3/4/6px, zero blur).
- **Do** put sentences and names in Georgia 400 and labels, buttons and counts in tracked Trebuchet capitals (0.08 to 0.17em).
- **Do** keep the town clickable: furniture is `pointer-events: none` except for its actual controls.
- **Do** give every control a 44px target and a visible focus: a 3px Focus Amber outline offset 5px, or a 3px copper inset on the canvas.
- **Do** give every animation a reduced-motion equivalent that keeps its meaning, and honour both the system setting and the guide's switch.
- **Do** keep world outlines in Blue Slate Ink and let shade follow the half-value rule, so shadow stays coloured.
- **Do** use the house curve `cubic-bezier(.16, 1, .3, 1)` for anything arriving, and paper verbs (unfold, rise, thump, iris) for anything that moves.
- **Do** change the light of day only while a scene card covers the screen, by swapping values the scene already has.
- **Do** keep new 3D objects inside the drawing budget: no new shader programs (reuse a material the town or the plane already has), at most 8 extra draw calls in the worst walking view, and the guards of at most 110 draw calls on the title and 140 walking with five islands.
- **Do** keep everything original. Abeto Messenger guides the technique (cel shading, painted materials, outlines, framing, the structure of the sound) and nothing else.

### Don't:
- **Don't** use black anywhere: not for text, not for outlines, not for shade.
- **Don't** round the corners of panels, cards, sheets or buttons. Circles are for marks only.
- **Don't** use backdrop blur, frosted glass, glows or soft drop shadows on the island's interface.
- **Don't** fill a panel with copper or a district accent. They are for one action, a mark or a spine.
- **Don't** bring the legacy cockpit look onto the island: no Impact headlines, no dark green instrument panels (`#1e3932`), no amber numerals.
- **Don't** reintroduce clockwork motifs (gears, the tower, sky rings) to the default island.
- **Don't** paint the mail plane red, stage a flight under bridges, or give the courier a black-cat companion. Don't recreate names, characters, art, music or scenes from any existing game or film.
- **Don't** load audio, models or images captured from the reference. Every sound is synthesized in the browser.
- **Don't** add keepsakes as 3D objects. They are drawn on the stamp card, and progress shows on the mooring as pennants.
- **Don't** leave the line boil on while walking.

## Other modes in this repository

Two older surfaces share the client but are **separate looks, not part of this system**. Don't borrow from them for the island, and don't apply this system to them without a decision to redesign them.
- **Clockwork Skies, legacy online** (`?mode=legacy-online`, `styles.css` without `.city-app`): the original multiplayer cockpit HUD. Paper `#f2ecd9`, ink `#263d39`, copper `#b65538`, dark green instrument panels with backdrop blur, Impact headlines and amber numerals.
- **The Drift Yard, local space** (`?mode=local-space`, `SpaceGame.css`): a dark first-person spacecraft slice. Navy `#070c17`, light text `#eef2ee`, cyan markers `#7ed9e8`, a gold focus and warning colour `#efca70`, Segoe UI and monospace readouts, 4 to 5px corners.
