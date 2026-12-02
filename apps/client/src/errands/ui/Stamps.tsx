import type { CSSProperties, ReactNode } from "react";
import type { StampGlyph } from "../types";

/**
 * The ten hand-inked stamps.
 *
 * Each is a 48 by 48 drawing in the ink's own colour (`currentColor`, set to brick red by errands.css), inside one
 * shared postmark of two rings. `StampSheet` holds the drawings once; a `Stamp` only points at them, so a card of ten
 * costs ten small references. A speckled mask wears the ink thin in places, and each stamp sits a few degrees askew,
 * always by the same amount: it was pressed by hand, once.
 */

/** The glyphs in stamp-card order (errand 1 to errand 10). */
export const STAMP_GLYPHS: readonly StampGlyph[] = ["envelope", "paw", "quaver", "book", "horizon", "square", "teacup", "bell", "boat", "plane"];

/** How far each stamp landed askew, in degrees: fixed, and different for every stamp. */
export const STAMP_TILT: Readonly<Record<StampGlyph, number>> = {
  envelope: -6, paw: 4, quaver: -3, book: 7, horizon: -5, square: 3, teacup: -7, bell: 5, boat: -2, plane: 6,
};

const INK = { fill: "none", stroke: "currentColor", strokeWidth: 2.5, strokeLinecap: "round", strokeLinejoin: "round" } as const;
/** The lighter line for small touches: steam, a reflection, a ripple. */
const FINE = { strokeWidth: 1.6 } as const;
const SOLID = { fill: "currentColor", stroke: "none" } as const;

const GLYPHS: Readonly<Record<StampGlyph, ReactNode>> = {
  envelope: <g {...INK}>
    <rect x="13.5" y="16.5" width="21" height="15" rx="1" />
    <path d="M14 17.5 24 25.5l10-8" />
  </g>,
  paw: <g {...SOLID}>
    <path d="M24 24.2c-3.4 0-6.2 2.9-6.2 5.6 0 2 1.6 3 3.3 3 1.1 0 1.9-.6 2.9-.6s1.8.6 2.9.6c1.7 0 3.3-1 3.3-3 0-2.7-2.8-5.6-6.2-5.6z" />
    <ellipse cx="16.6" cy="22.6" rx="2" ry="2.5" transform="rotate(-24 16.6 22.6)" />
    <ellipse cx="21.2" cy="17.6" rx="2" ry="2.6" transform="rotate(-8 21.2 17.6)" />
    <ellipse cx="26.8" cy="17.6" rx="2" ry="2.6" transform="rotate(8 26.8 17.6)" />
    <ellipse cx="31.4" cy="22.6" rx="2" ry="2.5" transform="rotate(24 31.4 22.6)" />
  </g>,
  quaver: <g {...INK}>
    <ellipse cx="19.6" cy="31.2" rx="3.6" ry="2.7" transform="rotate(-22 19.6 31.2)" fill="currentColor" />
    <path d="M23 30V14.2c1.4 4.2 7.6 4.8 6.4 11.4" />
  </g>,
  book: <g {...INK}>
    <path d="M24 18.6c-2.8-2-6.4-2.4-10-1.7v14c3.6-.7 7.2-.3 10 1.7 2.8-2 6.4-2.4 10-1.7v-14c-3.6-.7-7.2-.3-10 1.7z" />
    <path d="M24 18.6v14" />
  </g>,
  /** A half sun on a line, and its light on the water. */
  horizon: <g {...INK}>
    <path d="M13 27h22M17.6 27a6.4 6.4 0 0 1 12.8 0M24 17.2v-2.4M17 20.2l-1.7-1.7M31 20.2l1.7-1.7" />
    <path {...FINE} d="M17.5 31.5h13M21 35.4h6" />
  </g>,
  /** The last hopscotch square, with its chalked eight. */
  square: <g {...INK}>
    <rect x="14.5" y="14.5" width="19" height="19" rx="1" />
    <circle cx="24" cy="20.9" r="2.5" strokeWidth="2" />
    <circle cx="24" cy="27.6" r="3.3" strokeWidth="2" />
  </g>,
  teacup: <g {...INK}>
    <path d="M14.5 21h16v4.5a8 8 0 0 1-16 0z" />
    <path d="M30.5 22.5h1.7a2.9 2.9 0 0 1 0 5.8h-2M15 35.6h15" />
    <path {...FINE} d="M19.5 17.4c-1.2-1.3 1.2-2.4 0-3.8M25.5 17.4c-1.2-1.3 1.2-2.4 0-3.8" />
  </g>,
  bell: <g {...INK}>
    <path d="M24 14.6c-4.2 0-6.8 3.3-6.8 7.4v4.8l-2.4 3.6h18.4l-2.4-3.6V22c0-4.1-2.6-7.4-6.8-7.4z" />
    <path d="M21.7 33.6a2.4 2.4 0 0 0 4.6 0M24 14.6v-1.9" />
  </g>,
  /** A folded paper boat. */
  boat: <g {...INK}>
    <path d="M13 26.4h22l-4.6 6.8H17.6z" />
    <path d="M24 14.2 17.4 26.4h13.2z" />
    <path {...FINE} d="M18.5 36.2h11" />
  </g>,
  /** The little mail plane from above, climbing away to the north-east. */
  plane: <g {...INK} strokeWidth="2.2" transform="rotate(40 24 24)">
    <path d="M24 12.6c1.5 1.4 2 3.3 2 5.4v11.4l-2 5.4-2-5.4V18c0-2.1.5-4 2-5.4z" />
    <path d="M22 20.4 12.8 25v2.6l9.2-2M26 20.4l9.2 4.6v2.6l-9.2-2" />
    <path d="M22.5 31.4l-3.1 2.2V35l4.6-.9 4.6.9v-1.4l-3.1-2.2" />
  </g>,
};

/**
 * Where the pad missed the paper: small bare specks, the same every time (a fixed seed), so a stamp never changes
 * between two looks at the card.
 */
const SPECKS: readonly { x: string; y: string; r: string }[] = (() => {
  let seed = 0x2f6e2b1;
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  return Array.from({ length: 58 }, () => ({
    x: (1 + next() * 46).toFixed(1),
    y: (1 + next() * 46).toFixed(1),
    r: (0.22 + next() ** 2.4 * 1.15).toFixed(2),
  }));
})();

/**
 * The shared drawings: the worn-ink mask, the postmark and the ten glyphs. Drawn once by the errand screen; it takes
 * no room on the page. (It must not be hidden with `display:none`: some browsers then refuse the mask.)
 */
export function StampSheet() {
  return <svg className="errand-sheet" width="0" height="0" aria-hidden="true" focusable="false">
    <defs>
      {/* White keeps the ink, black takes it away, grey thins it. Wider than a stamp, so it still covers one when turned. */}
      <mask id="errand-worn" maskUnits="userSpaceOnUse" x="-4" y="-4" width="56" height="56">
        <rect x="-4" y="-4" width="56" height="56" fill="#fff" />
        <ellipse cx="33" cy="13" rx="8" ry="4.4" fill="#9c9c9c" transform="rotate(-28 33 13)" />
        <ellipse cx="13" cy="35" rx="6" ry="3.2" fill="#b4b4b4" transform="rotate(-40 13 35)" />
        {SPECKS.map((speck, index) => <circle key={index} cx={speck.x} cy={speck.y} r={speck.r} fill="#000" />)}
      </mask>
      <symbol id="errand-postmark" viewBox="0 0 48 48">
        <g fill="none" stroke="currentColor">
          <circle cx="24" cy="24" r="22" strokeWidth="1.7" />
          <circle cx="24" cy="24" r="20.3" strokeWidth="1.1" strokeLinecap="round" strokeDasharray=".5 3.75" />
          <circle cx="24" cy="24" r="18.6" strokeWidth="1" />
        </g>
      </symbol>
      {STAMP_GLYPHS.map((glyph) => <symbol key={glyph} id={`errand-glyph-${glyph}`} viewBox="0 0 48 48">{GLYPHS[glyph]}</symbol>)}
    </defs>
  </svg>;
}

export type StampProps = {
  glyph: StampGlyph;
  /** She stayed for the whole waltz: a second, thinner ring, struck a hair off the first. */
  encore?: boolean;
  className?: string;
};

/** One inked stamp. It needs a `StampSheet` somewhere on the page. Decoration only: say what it means beside it. */
export function Stamp({ glyph, encore = false, className }: StampProps) {
  const tilt = STAMP_TILT[glyph];
  // The mask is turned by a different amount under each stamp, so no two are worn in the same places.
  const wear = (tilt * 37) % 360;
  return <svg className={className ? `errand-stamp ${className}` : "errand-stamp"} viewBox="0 0 48 48" aria-hidden="true" focusable="false"
    style={{ "--tilt": `${tilt}deg` } as CSSProperties}>
    <g mask="url(#errand-worn)" transform={`rotate(${wear} 24 24)`}>
      <g transform={`rotate(${-wear} 24 24)`}>
        <use href="#errand-postmark" width="48" height="48" />
        {encore && <circle className="errand-stamp-encore" cx="25.2" cy="23.1" r="21.3" />}
        <use href={`#errand-glyph-${glyph}`} width="48" height="48" />
      </g>
    </g>
  </svg>;
}
