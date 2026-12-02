import type { CSSProperties } from "react";
import type { ErrandSnapshot } from "../types";

type Wait = NonNullable<ErrandSnapshot["linger"]>;

/**
 * The postcard's picture, one pen stroke at a time, in the order a hand would draw it: the line of the sea, the sun on
 * it, its rays, its light on the water, the swell, a far headland, a sail, two gulls, two clouds. Twenty-two strokes
 * (the budget is twenty-four), on a 200 by 120 card.
 */
const SKETCH: readonly { d: string; sun?: true }[] = [
  { d: "M10 70H82" },
  { d: "M118 70h72" },
  { d: "M82 70a18 18 0 0 1 36 0", sun: true },
  { d: "M100 44v-8", sun: true },
  { d: "M83 53l-6-6", sun: true },
  { d: "M117 53l6-6", sun: true },
  { d: "M75 64l-8-2.4", sun: true },
  { d: "M125 64l8-2.4", sun: true },
  { d: "M88 78h24" },
  { d: "M92 85h16" },
  { d: "M96 92h8" },
  { d: "M24 82c4-3 8-3 12 0s8 3 12 0" },
  { d: "M150 86c4-3 8-3 12 0s8 3 12 0" },
  { d: "M52 97c4-3 8-3 12 0s8 3 12 0" },
  { d: "M124 101c4-3 8-3 12 0s8 3 12 0" },
  { d: "M10 70c7-6 15-8 24-6.5S48 68 54 70" },
  { d: "M150 66h15l-3 4h-9z" },
  { d: "M157 66V54l7 12" },
  { d: "M38 34c3-3.4 6-3.4 8 0 2-3.4 5-3.4 8 0" },
  { d: "M62 23c2-2.4 4-2.4 6 0 2-2.4 4-2.4 6 0" },
  { d: "M134 30c1-6 11-6 12 0 5-1 8 3 5 6h-22c-3-3 0-7 5-6z" },
  { d: "M22 51c1-5 9-5 10 0 4-.6 6 2.4 4 5H18c-2-2.6 0-5.6 4-5z" },
];

/** How many strokes the postcard's sketch has. */
export const SKETCH_STROKES = SKETCH.length;

export type LingerProps = {
  linger: Wait;
  /** Errand 5: the wait is drawn as the postcard inking itself. */
  postcard: boolean;
};

/**
 * Standing still: a ring that fills over the wait. While `running` is false it stays empty; the parent gives it the
 * wait's `seq` as its key, so a wait that starts again starts the ring again.
 *
 * On the postcard errand the ring is the postmark in the corner of a small card, and the sea's horizon draws itself
 * on the card as the ring fills: each stroke has a length of one, and is let out along its own share of the wait.
 * A picture only, so it is hidden from screen readers (the chip says to stand still).
 */
export function Linger({ linger, postcard }: LingerProps) {
  const seconds = Number.isFinite(linger.seconds) && linger.seconds > 0 ? linger.seconds : 1;
  const step = seconds / SKETCH.length;
  return <div className={`errand-wait${postcard ? " has-postcard" : ""}${linger.running ? " is-running" : ""}`} aria-hidden="true"
    style={{ "--wait": `${seconds}s`, "--step": `${step.toFixed(3)}s` } as CSSProperties}>
    {postcard && <svg className="errand-sketch" viewBox="0 0 200 120" focusable="false">
      {SKETCH.map((stroke, index) => <path key={index} d={stroke.d} pathLength={1} className={stroke.sun ? "is-sun" : undefined}
        style={{ "--at": `${(index * step).toFixed(3)}s` } as CSSProperties} />)}
    </svg>}
    <svg className="errand-ring" viewBox="0 0 48 48" focusable="false">
      <circle className="errand-ring-track" cx="24" cy="24" r="20" />
      <circle className="errand-ring-fill" cx="24" cy="24" r="20" pathLength={1} transform="rotate(-90 24 24)" />
    </svg>
  </div>;
}
