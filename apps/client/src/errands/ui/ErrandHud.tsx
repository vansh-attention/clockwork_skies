import { useCallback, useEffect, useRef, useState } from "react";
import type { ErrandHudLink, ErrandId, ErrandSnapshot } from "../types";
import { BellRope } from "./BellRope";
import { Chip } from "./Chip";
import { Ending } from "./Ending";
import { FlightStrip } from "./FlightStrip";
import { Linger } from "./Linger";
import { SceneCard } from "./SceneCard";
import { StampCard } from "./StampCard";
import { StampSheet } from "./Stamps";
import { TalkCard } from "./TalkCard";
import { isPlainKey, keepTownFocus, objectiveLine, screenTaken, useLeaving } from "./helpers";
import "../errands.css";

/**
 * Everything the ten errands put on the screen, drawn from the engine's snapshot alone: every word it shows that
 * belongs to the story arrives in that snapshot.
 *
 * - Top-left, the chip: which errand, and what to do now. Its STAMP CARD button (and the C key) opens the stamp card.
 * - Top centre, the toast (the one status region here) and, on a new day, the opening note.
 * - Bottom centre, in one column so that nothing lies on anything else: the bell rope or the wait's ring, what is
 *   being said, and the prompt; in the air, the letters and the ways on instead.
 * - Over those: the ending, the stamp card, and a scene card over everything.
 *
 * It speaks nothing itself but the toast. The page's own polite region reads `errandAnnouncement` out when the
 * snapshot changes, so there is no `aria-live` anywhere in here.
 */

export type ErrandHudProps = ErrandHudLink & {
  /** On foot or in the air, as the courier's controller has it. */
  mode: "walk" | "fly";
  /** In the air: the mouse is captured and steers the plane. */
  pointerLocked: boolean;
};

/** Errand 5: its wait is drawn as a postcard of the horizon inking itself. */
const POSTCARD_ERRAND: ErrandId = "postcard-of-the-horizon";
/** The opening note takes this long to fold away once she has set off (errands.css folds it in the same time). */
const NOTE_LEAVE_MS = 400;

/**
 * What a screen reader should hear when the snapshot changes: the line being said, with who says it; else the passing
 * caption; else the errand in hand and what to do; else nothing.
 */
export function errandAnnouncement(snapshot: ErrandSnapshot): string {
  const said = snapshot.dialogue ?? snapshot.caption;
  if (said) return said.who ? `${said.who}: ${said.text}` : said.text;
  const { active } = snapshot;
  return active ? `${active.title}. ${objectiveLine(active)}` : "";
}

/** What E does here, as a button: the same press for a finger or a mouse as the key is for a keyboard. */
function Prompt({ action, onAct }: { action: string; onAct: () => void }) {
  return <button className="errand-prompt" aria-keyshortcuts="E" onMouseDown={keepTownFocus} onClick={onAct}>
    <kbd>E</kbd>{" "}<span>{action}</span>
  </button>;
}

export function ErrandHud({ snapshot, actions, now, marker, onPause, mode, pointerLocked }: ErrandHudProps) {
  const { active, dialogue, caption, prompt, beat, linger, toast, ending } = snapshot;
  const flying = mode === "fly";
  const [cardOpen, setCardOpen] = useState(false);
  const note = useLeaving(snapshot.opening, NOTE_LEAVE_MS);

  const openCard = useCallback(() => {
    // A captured mouse could not reach the card: free it first.
    if (typeof document !== "undefined" && document.pointerLockElement) {
      try { document.exitPointerLock(); } catch { /* Nothing was captured after all. */ }
    }
    setCardOpen(true);
  }, []);
  const closeCard = useCallback(() => setCardOpen(false), []);
  const choose = (id: ErrandId) => {
    actions.choose(id);
    closeCard();
  };

  // The C key: the stamp card, open and shut. Not while typing, not under another dialog or a scene card, and not
  // over the ending, whose own buttons have the screen.
  const keys = useRef({ open: cardOpen, barred: ending !== null });
  keys.current = { open: cardOpen, barred: ending !== null };
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onKey = (event: KeyboardEvent) => {
      if (!isPlainKey(event, "c")) return;
      if (keys.current.open) closeCard();
      else if (!keys.current.barred && !screenTaken()) openCard();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openCard, closeCard]);

  return <>
    <StampSheet />
    <Chip snapshot={snapshot} cardOpen={cardOpen} onCard={cardOpen ? closeCard : openCard} />

    {/* The off-screen arrow. The scene paints it every frame (marker.ts); React never touches it again. */}
    <div className="courier-marker errand-marker" aria-hidden="true" ref={marker} hidden><i /><span /></div>

    <div className="errand-top">
      <p className="errand-toast" role="status">{toast && <span key={toast.seq}>{toast.text}</span>}</p>
      {note.shown && <p className={`errand-note${note.leaving ? " is-leaving" : ""}`}>{note.shown}</p>}
    </div>

    {!ending && <div className="errand-foot">
      {!flying && !dialogue && beat && <BellRope beat={beat} now={now} />}
      {!flying && !dialogue && linger && <Linger key={linger.seq} linger={linger} postcard={active?.id === POSTCARD_ERRAND} />}
      <TalkCard dialogue={dialogue} caption={caption} onAct={() => actions.act()} />
      {!flying && !dialogue && prompt && <Prompt action={prompt.action} onAct={() => actions.act()} />}
      {flying && <FlightStrip snapshot={snapshot} actions={actions} pointerLocked={pointerLocked} />}
    </div>}

    {/* Shown on touch screens only (errands.css): there is no Space bar to jump with. */}
    {!flying && !ending && !dialogue && <button className="errand-jump" onMouseDown={keepTownFocus} onClick={() => actions.jump()}>JUMP</button>}

    {ending && <Ending ending={ending} stamps={snapshot.stamps} onChoose={(choice) => actions.ending(choice)} />}
    {cardOpen && <StampCard snapshot={snapshot} onChoose={choose} onClose={closeCard} onPause={onPause} />}
    <SceneCard card={snapshot.card} memory={marker} />
  </>;
}
