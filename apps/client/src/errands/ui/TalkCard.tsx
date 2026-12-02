import type { ErrandSnapshot } from "../types";
import { keepTownFocus, usePassing } from "./helpers";

/** A caption stays up about this long, then goes by itself. */
export const CAPTION_MS = 5000;

export type TalkCardProps = {
  dialogue: ErrandSnapshot["dialogue"];
  caption: ErrandSnapshot["caption"];
  /** The same as E: the next line, or the end of the conversation. */
  onAct: () => void;
};

/**
 * What is being said, bottom centre.
 *
 * A conversation is a card with the speaker's name over a whole line (never typed out letter by letter) and a small E
 * to carry on; the narrator has no name and speaks in italic. A click anywhere on it is E. A caption is the same card
 * made lighter: it does not stop her, takes no click, and fades after a few seconds. Neither is a dialog and neither
 * has a role: the page's own polite region speaks the line (see `errandAnnouncement`).
 */
export function TalkCard({ dialogue, caption, onAct }: TalkCardProps) {
  const captionUp = usePassing(caption?.seq ?? null, CAPTION_MS);
  if (dialogue) {
    return <div className={`errand-talk${dialogue.who ? "" : " is-narrator"}`} onMouseDown={keepTownFocus} onClick={onAct}>
      {dialogue.who && <span className="errand-talk-who">{dialogue.who}</span>}
      <p className="errand-talk-text">{dialogue.text}</p>
      {/* No handler of its own: its click reaches the card, which answers once. */}
      <button className="errand-talk-more" aria-label={dialogue.more ? "Next line" : "Carry on"} aria-keyshortcuts="E">
        <kbd>E</kbd>{dialogue.more && <i aria-hidden="true" />}
      </button>
    </div>;
  }
  if (caption && captionUp) {
    return <div className={`errand-talk is-caption${caption.who ? "" : " is-narrator"}`} key={caption.seq}>
      {caption.who && <span className="errand-talk-who">{caption.who}</span>}
      <p className="errand-talk-text">{caption.text}</p>
    </div>;
  }
  return null;
}
