import { useEffect, useState } from "react";
import type { ErrandSnapshot } from "../types";

type Card = NonNullable<ErrandSnapshot["card"]>;

/** The iris closes over 0.7 s, holds 1.4 s and opens over 1 s; the engine keeps her still for exactly as long. */
export const SCENE_MS = 3100;

/**
 * The card now playing for each link to the scene, so that a screen taken down and put back while a card is still up
 * (the title and back) does not play it a second time. Keyed by something that lives as long as the link does, and
 * forgotten once the engine lets the card go: a day started again counts its cards from one again.
 */
const played = new WeakMap<object, number>();

export type SceneCardProps = {
  card: Card | null;
  /** Any object that stays the same for as long as the scene's link does (the marker ref is one). */
  memory: object;
};

/**
 * A full sheet of paper that hides a change of scene: the chapter's name and one line, under an iris that closes,
 * holds and opens again. With reduced motion it is a plain fade of the same length (errands.css).
 *
 * It plays once for each new `seq` and keeps its own copy of the words, so it finishes even if the snapshot lets the
 * card go a moment early. It lies over everything but the loading page, and takes clicks while it does.
 */
export function SceneCard({ card, memory }: SceneCardProps) {
  const [shown, setShown] = useState<Card | null>(card && played.get(memory) !== card.seq ? card : null);
  const next = card?.seq ?? null;
  useEffect(() => {
    if (!card) { played.delete(memory); return; }
    if (played.get(memory) === card.seq) return;
    played.set(memory, card.seq);
    setShown(card);
  // The card is a new object with every snapshot; only its number says it is a new card.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next, memory]);
  const seq = shown?.seq ?? null;
  useEffect(() => {
    if (seq === null) return;
    // The timer, not the animation, takes the paper away: where animations are switched off it must still leave.
    const timer = setTimeout(() => setShown(null), SCENE_MS);
    return () => clearTimeout(timer);
  }, [seq]);
  if (!shown) return null;
  return <div className="errand-scene" key={shown.seq}>
    <div className="errand-scene-words">
      <h2>{shown.title}</h2>
      <i aria-hidden="true" />
      <p>{shown.caption}</p>
    </div>
  </div>;
}
