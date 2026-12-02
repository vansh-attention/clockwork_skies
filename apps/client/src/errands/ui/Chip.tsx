import type { ErrandId, ErrandSnapshot, StampGlyph } from "../types";
import { Stamp } from "./Stamps";
import { keepTownFocus, objectiveParts, usePassing } from "./helpers";

/** The stamp lands, the chip dips, it holds: this long before the next errand is unfolded. */
export const THUMP_MS = 900;

/** What the chip reads at one moment. */
export type ChipFace = {
  /** "ERRAND 3 OF 10", or the tally when no errand is in hand. */
  eyebrow: string;
  title: string | null;
  /** The objective's words; while a stamp lands, what the errand left aboard the plane. */
  line: string | null;
  /** The objective's count, "(2/5)", when it has one. */
  count: string | null;
  /** The stamp struck across the chip while it lands. */
  stamp: { glyph: StampGlyph; encore: boolean } | null;
  /** Changes when the chip turns to another errand: its body is drawn afresh, and unfolds. */
  key: ErrandId | "rest";
};

/**
 * What the chip reads. While a stamp is landing (`thumping`) it stays on the errand just finished, named with what it
 * left behind; otherwise it reads the errand in hand, or, with all ten stamped, the day's last line.
 */
export function chipFace(snapshot: ErrandSnapshot, thumping: boolean): ChipFace {
  const { active, stamped, stamps, done, total, phrases } = snapshot;
  const landed = thumping && stamped ? stamps.find((stamp) => stamp.id === stamped.id) ?? null : null;
  if (landed) {
    return {
      eyebrow: `ERRAND ${landed.number} OF ${total}`, title: landed.title, line: landed.keepsake || null, count: null,
      stamp: { glyph: landed.stamp, encore: landed.encore }, key: landed.id,
    };
  }
  if (active) {
    const { words, count } = objectiveParts(active);
    return { eyebrow: `ERRAND ${active.number} OF ${total}`, title: active.title, line: words, count, stamp: null, key: active.id };
  }
  const full = total > 0 && done >= total;
  return { eyebrow: `${done} OF ${total} STAMPED`, title: full ? phrases.allDone : null, line: null, count: null, stamp: null, key: "rest" };
}

export type ChipProps = {
  snapshot: ErrandSnapshot;
  cardOpen: boolean;
  /** Opens (or shuts) the stamp card. */
  onCard: () => void;
};

/**
 * The errand chip, top-left under the header: which errand of the ten, its title, and what to do now.
 *
 * When a stamp has just landed the chip stays on the finished errand for a moment, with the stamp struck across it and
 * the keepsake named, and only then unfolds the next one. Nothing in it takes a click but the STAMP CARD button.
 */
export function Chip({ snapshot, cardOpen, onCard }: ChipProps) {
  const thumping = usePassing(snapshot.stamped?.seq ?? null, THUMP_MS, false);
  const face = chipFace(snapshot, thumping);

  return <section className={`errand-chip${face.stamp ? " is-thumping" : ""}`} aria-label="Current errand">
    <div className="errand-chip-head">
      <span className="errand-eyebrow">{face.eyebrow}</span>
      <button className="errand-chip-card" aria-haspopup="dialog" aria-expanded={cardOpen} aria-keyshortcuts="C"
        onMouseDown={keepTownFocus} onClick={onCard}>STAMP CARD</button>
    </div>
    {(face.title || face.line) && <div className="errand-chip-body" key={face.key}>
      {face.title && <h2>{face.title}</h2>}
      {face.line && <p className="errand-objective"><span>{face.line}</span>{face.count && <>{" "}<span className="errand-count">{face.count}</span></>}</p>}
    </div>}
    {face.stamp && <Stamp glyph={face.stamp.glyph} encore={face.stamp.encore} className="errand-chip-stamp" />}
  </section>;
}
