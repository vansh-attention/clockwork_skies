import { ESCAPE_RADIUS, type ErrandScript, type Line } from "./types";

/**
 * The ten errands and every word the story shows.
 *
 * The engine (engine.ts) reads this and nothing else for copy, so a line changed here changes it everywhere: the chip,
 * the talk card, the stamp card, the letters in the air and the ending.
 *
 * Rules the copy keeps (script.test.ts pins them):
 * - British English, in the story's quiet voice. Everyone calls the courier "Post".
 * - An objective line is 48 characters at most with its count; a spoken line or a blurb is 110 at most.
 * - No string holds the three words the old courier round used on screen, even inside a longer word: a browser test
 *   forbids them.
 * - A step that needs no key (arrive, stand still, hop, fly) has an empty prompt.
 */

/** The narrator: a line with nobody's name on it. */
const tell = (text: string): Line => ({ who: null, text });
const say = (who: string, text: string): Line => ({ who, text });

export const SCRIPT: ErrandScript = {
  opening: "She came down in the March fog with a silent engine and a full mail sack. The island lent her a satchel and a round. "
    + "Today Old Wren says the little plane will fly by evening, if everyone lends a hand. One last round, then. Ten stamps on the card.",

  errands: [
    {
      id: "morning-collection",
      chapter: "morning",
      title: "The Morning Collection",
      place: "Kew Road",
      blurb: "The pillar box on Kew Road holds one letter. It has waited all night to be useful.",
      keepsake: "A fern cutting in a jam jar",
      stamp: "envelope",
      steps: [
        {
          kind: "collect", at: ["pillar-box"], label: "Empty the pillar box on Kew Road", prompt: "Empty the pillar box",
          lines: [tell("One letter in the box. 'Mr Fenn, The Palm House, Kew.' The handwriting leans, as if into wind.")],
        },
        {
          kind: "deliver", at: "palm-house", label: "Take the letter to the Palm House", prompt: "Give Mr Fenn his letter",
          lines: [
            say("Mr Fenn", "From my sister, across the water. She writes every spring and posts it by summer."),
            tell("Mabel's had a sniff and approves. Here, a fern cutting. Keep it out of draughts. And aeroplanes."),
          ],
        },
      ],
      letter: { from: "Fenn", text: "The cutting wants water on Sundays. So do you, probably.", over: "palm-house" },
      after: "Mabel checks the satchel for more letters. She is an optimist.",
    },
    {
      id: "marmalades-breakfast",
      chapter: "morning",
      title: "Marmalade's Breakfast",
      place: "Covent Garden",
      blurb: "The market cat has views about breakfast, and has chosen you to hear them.",
      keepsake: "A ginger paw print on the cowling",
      stamp: "paw",
      steps: [
        {
          kind: "talk", at: "marmalade", label: "Say good morning to Marmalade", prompt: "Greet Marmalade",
          lines: [tell("Marmalade looks at you. Then at the fish stall. Then, with great patience, at you again.")],
        },
        {
          kind: "talk", at: "fish-stall", label: "Ask Mr Quince for fish-ends", prompt: "Ask Mr Quince",
          lines: [say("Mr Quince", "She sent you, did she? Fish-ends, on the house. I've stopped pretending I'm in charge.")],
        },
        { kind: "deliver", at: "marmalade", label: "Take breakfast to Marmalade", prompt: "Put down the fish-ends" },
        {
          kind: "linger", at: "marmalade", seconds: 5, label: "Stand still. She is deciding.", prompt: "",
          lines: [tell("She eats. You are permitted to stand nearby. From Marmalade, that is practically a hug.")],
        },
      ],
      letter: { from: "Marmalade", text: "One ginger paw print, and a faint smell of fish.", over: "marmalade" },
      after: "Marmalade ignores you, fondly.",
    },
    {
      id: "pages-on-the-wind",
      chapter: "morning",
      title: "Pages on the Wind",
      place: "Regent's Park",
      blurb: "A gust has taken the band's waltz across the park lawns, a page at a time.",
      keepsake: "Page nine, pegged to a wing wire",
      stamp: "quaver",
      steps: [
        {
          kind: "talk", at: "bandstand", label: "Speak to Mr Linnet at the bandstand", prompt: "Speak to Mr Linnet",
          lines: [say("Mr Linnet", "One gust and the whole waltz went over the lawn. Five pages. We can't play bar nine from memory.")],
        },
        {
          // Walking over a page picks it up; the prompt is for a page met while another errand is the active one.
          kind: "collect", at: ["page-1", "page-2", "page-3", "page-4", "page-5"], touch: true,
          label: "Gather the waltz pages", prompt: "Pick up the page",
          during: [{ at: "page-5", line: tell("Pippin is sitting on page five. He lifts one paw. Reluctantly.") }],
        },
        {
          kind: "deliver", at: "bandstand", label: "Return the pages to Mr Linnet", prompt: "Hand back the pages",
          lines: [say("Mr Linnet", "All five, and only one chewed. Stay for the tune, Post. It's as much yours as ours today.")],
        },
      ],
      letter: { from: "The band", text: "We've put you in bar nine. Listen for it.", over: "bandstand" },
      after: "Pippin thumps his tail in waltz time. Roughly.",
    },
    {
      id: "overdue-book",
      chapter: "afternoon",
      title: "The Overdue Book",
      place: "Bloomsbury",
      blurb: "A library book is wanted at the wharf, thirty years overdue. There is a cat on it.",
      keepsake: "The manual, on the seat",
      stamp: "book",
      steps: [
        {
          kind: "talk", at: "lending-shelf", label: "Speak to Nan Pearl in Bloomsbury", prompt: "Speak to Nan Pearl",
          lines: [say("Nan Pearl", "'The Care of Small Aeroplanes.' Wren borrowed it before you were born. Take it to the wharf?")],
        },
        {
          kind: "collect", at: ["socks"], label: "Borrow the book from under Socks", prompt: "Ease the book out",
          lines: [tell("Socks is asleep on the book. He opens one eye, considers the matter, and shifts over.")],
        },
        {
          kind: "deliver", at: "wharf", label: "Carry the book to Tower Wharf", prompt: "Give Alfie the book",
          lines: [say("Alfie", "So that's where the diagrams went. She's under the tarpaulin, Post. Go and look. Mind the edge.")],
        },
        { kind: "visit", at: "quay-view", label: "Look at the plane from the quay", prompt: "" },
      ],
      letter: { from: "Nan P.", text: "The book's due back in thirty years. Bring it yourself.", over: "lending-shelf" },
      after: "Socks opens one eye, recognises you, and shuts it again.",
    },
    {
      id: "postcard-of-the-horizon",
      chapter: "afternoon",
      title: "A Postcard of the Horizon",
      place: "Fleet Street",
      blurb: "Kit has drawn the same dome for three years. Somebody ought to go and look at the sea.",
      keepsake: "The postcard, on the dash",
      stamp: "horizon",
      steps: [
        {
          kind: "talk", at: "kit", label: "Speak to Kit on Fleet Street", prompt: "Speak to Kit",
          lines: [say("Kit", "I've drawn this dome every day for three years. Never once looked at the sea. Would you, for me?")],
        },
        {
          kind: "visit", at: "embankment-end", label: "Walk to the Embankment's end", prompt: "",
          lines: [tell("Stand still. Let it come to you. Horizons are shy.")],
        },
        {
          kind: "linger", at: "embankment-end", seconds: 8, label: "Stand still and watch the horizon", prompt: "",
          lines: [tell("On the back, in pencil: 'Post it from the far side. I'd like it to have made the trip. K.'")],
        },
      ],
      letter: { from: "K.", text: "Send me the horizon from the other side.", over: "kit" },
    },
    {
      id: "hopscotch",
      chapter: "afternoon",
      title: "Hopscotch in the Square",
      place: "Little London Square",
      blurb: "Somebody has chalked a hopscotch on the Square. Somebody has written 'YOUR GO'.",
      keepsake: "A chalk tally on the float",
      stamp: "square",
      steps: [
        {
          kind: "talk", at: "chalk", label: "Read the chalk in the Square", prompt: "Read the chalk",
          lines: [tell("Chalked on the paving: 'YOUR GO. No stepping on lines. Class 3.'")],
        },
        {
          kind: "hop", at: ["square-1", "square-2", "square-3", "square-4", "square-5", "square-6", "square-7", "square-8"],
          label: "Hop on every chalk square", prompt: "",
          during: [{ at: 5, line: tell("Five. Six. Nobody is watching. Almost nobody.") }],
          lines: [tell("A chalk tick has turned up beside the eight. Somebody was watching after all.")],
        },
      ],
      letter: { from: "Class 3", text: "You stepped on a line at six. We saw. Come back and do it properly.", over: "chalk" },
    },
    {
      id: "tea-at-the-yard",
      chapter: "evening",
      title: "Tea at the Yard",
      place: "Battersea",
      blurb: "Tea at six at Battersea yard. The plane's copper nose cap is waiting on a sill there.",
      keepsake: "The copper nose cap",
      stamp: "teacup",
      steps: [
        {
          kind: "talk", at: "yard", label: "Speak to Gaffer Reed at the yard", prompt: "Speak to Gaffer Reed",
          lines: [say("Gaffer Reed", "Wren's cap is on the sill by the big door. Fetch it, then sit. Nobody leaves my yard without tea.")],
        },
        { kind: "collect", at: ["big-door"], label: "Fetch the cap from the big door", prompt: "Take the nose cap" },
        {
          kind: "talk", at: "yard", label: "Sit with Gaffer Reed for tea", prompt: "Sit down for tea",
          lines: [
            say("Gaffer Reed", "You came down in March with a dead engine and a full sack. Wren said a week. Wren always says a week."),
            say("Gaffer Reed", "Take the cap down the river yourself. It ought to be you. Go on, the tea's stewed anyway."),
          ],
        },
      ],
      letter: { from: "Reed", text: "Tea's at four, any day you like.", over: "yard" },
    },
    {
      id: "evening-quarters",
      chapter: "evening",
      title: "The Evening Quarters",
      place: "Westminster",
      blurb: "The quarters want ringing, and the keeper of the bells has a shoulder that won't.",
      keepsake: "A brass hand-bell on a strut",
      stamp: "bell",
      steps: [
        {
          kind: "talk", at: "bell-keeper", label: "Speak to Mr Tolliver at the palace", prompt: "Speak to Mr Tolliver",
          lines: [say("Mr Tolliver", "My shoulder's gone and the quarters won't ring themselves. Three pulls, on the beat. She does the rest.")],
        },
        {
          kind: "beat", at: "bell-keeper", hits: 3, periodMs: 1760, windowMs: 300,
          label: "Ring the quarters on the beat", prompt: "Pull the rope",
          during: [{ at: 1, line: say("Mr Tolliver", "One. Now wait for her. Never chase a bell; let her come round.") }],
          lines: [say("Mr Tolliver", "Hear that? The whole island knows what it means. Post going out. Mind how you go.")],
        },
      ],
      letter: { from: "T.", text: "I'll ring the quarters late on Thursdays, in case.", over: "bell-keeper" },
    },
    {
      id: "paper-boats",
      chapter: "evening",
      title: "Three Paper Boats",
      place: "The three bridges",
      blurb: "A biscuit tin of paper boats, and a card: 'BRIDGE NIGHT. One from each bridge. A wish apiece.'",
      keepsake: "The spare paper boat",
      stamp: "boat",
      steps: [
        {
          kind: "float", at: ["bridge-battersea", "bridge-westminster", "bridge-tower"],
          label: "Float a boat from each bridge", prompt: "Float a paper boat",
          during: [
            { at: 1, line: tell("One for the island. It turns once, finds the current, and goes.") },
            { at: 2, line: tell("One for the road.") },
          ],
          lines: [tell("And the third wish she keeps to herself.")],
        },
      ],
      letter: { from: "Unsigned, on an unfolded paper boat", text: "Safe home, wherever that turns out to be.", over: "bridge-westminster" },
    },
    {
      id: "sky-road",
      chapter: "finale",
      title: "The Sky Road",
      place: "Tower Wharf",
      blurb: "Cap in the satchel, sack on the quay, tide on the turn. One last delivery: yourself.",
      keepsake: "",
      stamp: "plane",
      steps: [
        {
          kind: "deliver", at: "wren", label: "Take the cap to Old Wren", prompt: "Hand over the nose cap",
          lines: [say("Old Wren", "There. A week, I said. Don't look at me like that. I'm not crying, it's the varnish.")],
        },
        {
          kind: "talk", at: "wharf", label: "Say goodbye on the quay", prompt: "Say goodbye to Alfie",
          lines: [say("Alfie", "Sack's packed. Nine letters, all addressed to you. 'Not to be opened till you're over water.'")],
        },
        { kind: "collect", at: ["mail-sack"], label: "Pick up the mail sack", prompt: "Shoulder the mail sack" },
        {
          // She is already moving when this is said, so the engine shows it as a passing caption.
          kind: "board", at: "mooring", label: "Board the plane", prompt: "Board the plane",
          lines: [say("Old Wren", "Follow the river till it runs out. After that it's all sky, and you've always known the way.")],
        },
        { kind: "escape", radius: ESCAPE_RADIUS, label: "Follow the river to the sea", prompt: "" },
      ],
      letter: null,
    },
  ],

  clock: { morning: "7:40", afternoon: "1:15", evening: "6:05", finale: "LAST LIGHT" },

  cards: {
    morning: { title: "MORNING", caption: "First post. The pavements are still cold." },
    afternoon: { title: "AFTERNOON", caption: "The tarpaulin comes off. Nobody says so; everybody's heard." },
    evening: { title: "EVENING", caption: "Bridge Night. The river goes gold, the way it does for goodbyes." },
    encore: { title: "ONE MORE EVENING", caption: "The plane is moored and the round is done. The island would like you to stay for supper." },
  },

  ending: {
    lines: [
      "The island grew small, then smaller, then exactly the size of a postage stamp. She kept it.",
      "Ten stamps. Post delivered. Next collection: when the wind allows.",
    ],
    choices: {
      "fly-on": "FLY ON",
      "one-more-evening": "ONE MORE EVENING",
      "back-to-morning": "BACK TO THE MORNING",
    },
  },

  phrases: {
    stamped: "Stamp added:",
    offBeat: "Wait for her.",
    horizon: "HEAD FOR THE HORIZON",
    horizonReady: "Head for the horizon when ready",
    returnToQuay: "RETURN TO THE QUAY",
    boardAgain: "Take her up again",
    allDone: "Ten of ten. The island is yours.",
  },
};
