import { useEffect, useRef, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { Chapter, ErrandId, ErrandSnapshot } from "../types";
import { Stamp } from "./Stamps";
import { focusTown, keepTownFocus } from "./helpers";

type Cell = ErrandSnapshot["stamps"][number];

/**
 * The card's three rows. The evening's three errands and the finale share the last row, so the card reads three,
 * three and four.
 */
const ROWS: readonly { label: string; chapters: readonly Chapter[] }[] = [
  { label: "MORNING", chapters: ["morning"] },
  { label: "AFTERNOON", chapters: ["afternoon"] },
  { label: "GOLDEN HOUR", chapters: ["evening", "finale"] },
];

/** The stamps laid out in the card's rows, each row in stamp-card order. */
export function cardRows(stamps: readonly Cell[]): { label: string; cells: Cell[] }[] {
  return ROWS.map((row) => ({ label: row.label, cells: stamps.filter((stamp) => row.chapters.includes(stamp.chapter)) }));
}

const CloseIcon = () => <svg className="errand-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" /></svg>;

/**
 * One place on the card.
 * - Stamped: the inked stamp, with what the errand left aboard the plane named beneath it.
 * - Open: a button with the errand's title, where it starts and a line about it. Choosing it points the arrow there.
 *   The errand in hand is one of these, marked as the current one.
 * - Not yet open: a faint ring and nothing else. What the evening holds is not told in the morning.
 */
function StampCell({ cell, onChoose }: { cell: Cell; onChoose: (id: ErrandId) => void }) {
  if (cell.state === "done") {
    return <li className="errand-cell is-done">
      <div className="errand-cell-face">
        <span className="errand-cell-ring" aria-hidden="true"><Stamp glyph={cell.stamp} encore={cell.encore} /></span>
        <span className="errand-cell-title">{cell.title}</span>{" "}
        <span className="errand-sr">Stamped.</span>{" "}
        {cell.keepsake && <span className="errand-cell-keepsake">{cell.keepsake}</span>}
      </div>
    </li>;
  }
  if (cell.state === "locked") {
    return <li className="errand-cell is-locked">
      <div className="errand-cell-face">
        <span className="errand-cell-ring" aria-hidden="true">{cell.number}</span>
        <span className="errand-sr">Errand {cell.number}: not yet open.</span>
      </div>
    </li>;
  }
  const current = cell.state === "active";
  return <li className={`errand-cell is-open${current ? " is-current" : ""}`}>
    <button className="errand-cell-face" aria-current={current ? "true" : undefined} onMouseDown={keepTownFocus} onClick={() => onChoose(cell.id)}>
      <span className="errand-cell-ring" aria-hidden="true">{cell.number}</span>
      {current && <><span className="errand-cell-now">CURRENT ERRAND</span>{" "}</>}
      <span className="errand-cell-title">{cell.title}</span>{" "}
      <span className="errand-cell-place">{cell.place}</span>{" "}
      <span className="errand-cell-blurb">{cell.blurb}</span>
    </button>
  </li>;
}

export type StampCardProps = {
  snapshot: ErrandSnapshot;
  /** An open errand was chosen: point the arrow at it. The card's owner shuts the card. */
  onChoose: (id: ErrandId) => void;
  onClose: () => void;
  /** The town pauses under the card: true as it opens, false as it shuts. */
  onPause: (paused: boolean) => void;
};

/**
 * The stamp card: a sheet of paper over the middle of the screen, as the map is. The story's opening words at the
 * top, then the ten places for stamps in rows of three, three and four.
 *
 * It is a dialog. Tab stays inside it, Escape shuts it (and is kept from the page, whose own Escape opens the guide),
 * and as it goes the keys are handed back to the town.
 */
export function StampCard({ snapshot, onChoose, onClose, onPause }: StampCardProps) {
  const sheet = useRef<HTMLElement>(null);
  const shut = useRef(onClose);
  shut.current = onClose;
  const pause = useRef(onPause);
  pause.current = onPause;
  useEffect(() => {
    sheet.current?.focus();
    pause.current(true);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Heard on the way down, before the page's own listener, and stopped here: this Escape is the card's alone.
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) shut.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      pause.current(false);
      focusTown();
    };
  }, []);
  /** Keeps Tab inside the open card (as IslandMap does). */
  const trapTab = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab") return;
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>("button")].filter((el) => !el.hasAttribute("disabled") && el.offsetParent !== null);
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === event.currentTarget)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
  };

  const { stamps, done, total, premise, phrases } = snapshot;
  const choosing = stamps.some((stamp) => stamp.state === "open" || stamp.state === "active");
  const full = total > 0 && done >= total;

  return <>
    <div className="errand-card-scrim" onClick={onClose} />
    <section className="errand-card" ref={sheet} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Stamp card" onKeyDown={trapTab}>
      <div className="errand-card-head">
        <span>THE STAMP CARD</span>
        <b>{done} OF {total} STAMPED</b>
        <button onMouseDown={keepTownFocus} onClick={onClose} aria-label="Close stamp card"><CloseIcon /></button>
      </div>
      <div className="errand-card-body">
        <p className="errand-premise">{premise}</p>
        {cardRows(stamps).map((row) => <div className="errand-card-row" key={row.label}>
          <h3>{row.label}</h3>
          <ol style={{ "--n": Math.max(1, row.cells.length) } as CSSProperties}>
            {row.cells.map((cell) => <StampCell key={cell.id} cell={cell} onChoose={onChoose} />)}
          </ol>
        </div>)}
        {full
          ? <p className="errand-card-foot">{phrases.allDone}</p>
          : choosing && <p className="errand-card-foot">Choose an open errand and the arrow will point the way to it.</p>}
      </div>
    </section>
  </>;
}
