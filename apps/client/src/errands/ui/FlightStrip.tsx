import { useEffect, useRef, useState } from "react";
import type { ErrandActions, ErrandSnapshot } from "../types";
import { Stamp } from "./Stamps";
import { keepTownFocus, ownsEnter, screenTaken, usePassing } from "./helpers";

type Letter = NonNullable<ErrandSnapshot["letters"]>[number];

/** An opened letter stays up to be read for about this long. */
export const LETTER_MS = 6000;

/** The letter that has just been opened: the last one open now that was not open `before`; -1 when there is none. */
export function justOpened(before: readonly boolean[], letters: readonly Letter[]): number {
  for (let index = letters.length - 1; index >= 0; index -= 1) {
    if (letters[index]!.open && !before[index]) return index;
  }
  return -1;
}

/** A small sealed letter; opened, the flap lifts and the wax splits (errands.css). */
function LetterMark({ open }: { open: boolean }) {
  return <svg className={`errand-letter${open ? " is-open" : ""}`} viewBox="0 0 22 20" focusable="false">
    <rect x="2" y="7" width="18" height="11" />
    <path className="lines" d="M6 11.5h10M6 14.5h6" />
    <path className="flap" d="M2 7l9 6 9-6z" />
    <path className="seal seal-a" d="M11 10.8a2.2 2.2 0 0 0 0 4.4z" />
    <path className="seal seal-b" d="M11 10.8a2.2 2.2 0 0 1 0 4.4z" />
  </svg>;
}

export type FlightStripProps = {
  snapshot: ErrandSnapshot;
  actions: ErrandActions;
  /** The mouse is captured by the town and steers the plane. */
  pointerLocked: boolean;
};

/**
 * In the air: nine sealed letters that break open one by one, the newest laid out to read for a few seconds, and the
 * two ways on: "head for the horizon" once it is offered (Enter does the same), and the way back to the quay when
 * she is only out flying. On a mouse that is not yet steering, a quiet reminder that a click takes the controls.
 *
 * Each letter is postmarked with the stamp of the errand it came from: the letters come in errand order, so the
 * first letter is the first errand's (a letter with no words at all is then its postmark alone).
 */
export function FlightStrip({ snapshot, actions, pointerLocked }: FlightStripProps) {
  const { flight, horizon, phrases, stamps } = snapshot;
  const letters = snapshot.letters ?? [];
  // On the first draw nothing has been seen to open, so the last open letter is taken as the newest.
  const [newest, setNewest] = useState(() => ({ index: justOpened([], letters), seq: 0 }));
  const seen = useRef(letters.map((letter) => letter.open));
  const opens = letters.map((letter) => (letter.open ? "1" : "0")).join("");
  useEffect(() => {
    const index = justOpened(seen.current, letters);
    seen.current = letters.map((letter) => letter.open);
    if (index >= 0) setNewest((was) => ({ index, seq: was.seq + 1 }));
  // The array is new with every snapshot; only what is open in it matters.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opens]);
  const reading = usePassing(newest.index >= 0 ? newest.seq : null, LETTER_MS);
  const letter = reading ? letters[newest.index] ?? null : null;
  const postmark = letter ? stamps[newest.index] ?? null : null;

  const offered = horizon === "offered";
  const go = useRef(actions.horizon);
  go.current = actions.horizon;
  useEffect(() => {
    if (!offered || typeof window === "undefined") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || event.repeat || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      // Enter on a button presses that button; under a dialog or a scene card it is not the plane's.
      if (ownsEnter(event.target) || screenTaken()) return;
      event.preventDefault();
      go.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [offered]);

  const opened = letters.filter((item) => item.open).length;
  const flyingOn = flight === "free";
  const steering = flight === "away" || flyingOn;
  return <div className="errand-air">
    {letter && <div className="errand-letter-card" key={newest.seq}>
      {postmark && <Stamp glyph={postmark.stamp} encore={postmark.encore} />}
      {letter.text.trim() && <p>{letter.text}</p>}
      <span className="errand-letter-from">{letter.from}</span>
    </div>}
    {(letters.length > 0 || offered || flyingOn) && <div className="errand-air-strip">
      {letters.length > 0 && <div className="errand-letters" role="img" aria-label={`Letters opened: ${opened} of ${letters.length}`}>
        {letters.map((item, index) => <LetterMark key={index} open={item.open} />)}
      </div>}
      {offered && <button className="errand-cta" aria-keyshortcuts="Enter" onMouseDown={keepTownFocus} onClick={() => actions.horizon()}>{phrases.horizon}</button>}
      {flyingOn && <button className="errand-moor" onMouseDown={keepTownFocus} onClick={() => actions.moor()}>{phrases.returnToQuay}</button>}
    </div>}
    {steering && !pointerLocked && <div className="errand-steer">CLICK TO STEER</div>}
  </div>;
}
