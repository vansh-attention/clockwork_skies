import { useEffect, useRef, type CSSProperties } from "react";
import type { EndingChoice, ErrandSnapshot } from "../types";
import { Stamp } from "./Stamps";
import { focusTown, keepTownFocus } from "./helpers";

/** The three ways on, in the order they are offered: the first is the one the card recommends. */
export const ENDING_CHOICES: readonly EndingChoice[] = ["fly-on", "one-more-evening", "back-to-morning"];

/**
 * How long the card is up before a key press counts. Focus moves onto its first button as it appears, and a key still
 * held from the flight (Space, say) would otherwise press that button and take the ending away unread. A click or a
 * tap counts at once.
 */
export const ENDING_ARM_MS = 500;

export type EndingProps = {
  ending: NonNullable<ErrandSnapshot["ending"]>;
  stamps: ErrandSnapshot["stamps"];
  onChoose: (choice: EndingChoice) => void;
};

/**
 * The ending: the story's last lines, the full stamp card in a row, and three ways on. The first line is the heading
 * the card is named by; the first button is the call to action and takes focus. The stamps land along the row one
 * after another (errands.css reads each one's place in the row from `--i`).
 */
export function Ending({ ending, stamps, onChoose }: EndingProps) {
  const first = useRef<HTMLButtonElement>(null);
  const armed = useRef(false);
  useEffect(() => {
    first.current?.focus();
    const timer = setTimeout(() => { armed.current = true; }, ENDING_ARM_MS);
    return () => clearTimeout(timer);
  }, []);
  /** `clicks` is the press's click count: a key that presses a button makes a click with none. */
  const choose = (choice: EndingChoice, clicks: number) => {
    if (!armed.current && clicks === 0) return;
    // The buttons go with the card: give the keys back to the town first (flying on needs them at once).
    focusTown();
    onChoose(choice);
  };
  const [lead, ...rest] = ending.lines;
  const inked = stamps.filter((stamp) => stamp.state === "done").length;

  return <section className="errand-ending" aria-labelledby="errand-ending-title">
    <h2 id="errand-ending-title">{lead}</h2>
    {rest.map((line, index) => <p key={index}>{line}</p>)}
    <div className="errand-ending-stamps" role="img" aria-label={`The stamp card: ${inked} of ${stamps.length} stamped`}>
      {stamps.map((stamp, index) => <span key={stamp.id} className="errand-ending-stamp" style={{ "--i": index } as CSSProperties}>
        {stamp.state === "done" && <Stamp glyph={stamp.stamp} encore={stamp.encore} />}
      </span>)}
    </div>
    <div className="errand-ending-actions">
      {ENDING_CHOICES.map((choice, index) => <button key={choice} ref={index === 0 ? first : undefined} className={index === 0 ? "errand-cta" : undefined}
        onMouseDown={keepTownFocus} onClick={(event) => choose(choice, event.detail)}>{ending.choices[choice]}</button>)}
    </div>
  </section>;
}
