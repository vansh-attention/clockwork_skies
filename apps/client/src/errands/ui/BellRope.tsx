import { useEffect, useRef } from "react";
import type { ErrandSnapshot } from "../types";

type Beat = NonNullable<ErrandSnapshot["beat"]>;

/** How far the rope swings to either side, in degrees. errands.css puts its two marks at the same reach. */
export const SWING_DEGREES = 26;

/**
 * Where the rope is at `nowMs`. It swings like a metronome: at each beat it stands still at the end of its swing, on
 * one side and then the other, which is the moment to pull.
 * - angle: degrees from hanging straight down.
 * - fill: how far through the present beat, 0 to 1 (the plain bar shown with reduced motion).
 * - on: a pull now would count.
 */
export function beatSwing(nowMs: number, epochMs: number, periodMs: number, windowMs: number): { angle: number; fill: number; on: boolean } {
  const beats = (nowMs - epochMs) / periodMs;
  if (!Number.isFinite(beats) || !(periodMs > 0)) return { angle: 0, fill: 0, on: false };
  return {
    angle: SWING_DEGREES * Math.cos(Math.PI * beats),
    fill: beats - Math.floor(beats),
    on: Math.abs(beats - Math.round(beats)) * periodMs <= windowMs,
  };
}

export type BellRopeProps = {
  beat: Beat;
  /** The engine's clock: the beats are told on it, not on the wall's. */
  now: () => number;
};

/**
 * The bell rope: a rope that swings in time, and a pip for each pull that has landed.
 *
 * The swing is drawn straight onto the page from the engine's clock, once a frame, through refs: React is not asked to
 * draw sixty times a second. It is a picture only (the chip says what to do, the prompt is the button), so it is
 * hidden from screen readers.
 */
export function BellRope({ beat, now }: BellRopeProps) {
  const tile = useRef<HTMLDivElement>(null);
  const rope = useRef<HTMLElement>(null);
  const bar = useRef<HTMLElement>(null);
  const clock = useRef(now);
  clock.current = now;
  const { epochMs, periodMs, windowMs } = beat;

  useEffect(() => {
    if (typeof requestAnimationFrame !== "function") return;
    let frame = 0;
    let wasOn: boolean | null = null;
    const draw = () => {
      const swing = beatSwing(clock.current(), epochMs, periodMs, windowMs);
      if (rope.current) rope.current.style.transform = `rotate(${swing.angle.toFixed(2)}deg)`;
      if (bar.current) bar.current.style.transform = `scaleX(${swing.fill.toFixed(3)})`;
      if (swing.on !== wasOn) {
        wasOn = swing.on;
        tile.current?.classList.toggle("is-on", swing.on);
      }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [epochMs, periodMs, windowMs]);

  const pips = Math.max(0, Math.floor(Number.isFinite(beat.of) ? beat.of : 0));
  return <div className="errand-bell" ref={tile} aria-hidden="true">
    <div className="errand-bell-swing"><i className="errand-bell-rope" ref={rope} /></div>
    {/* Reduced motion: no swing, a bar that fills up to each beat. */}
    <div className="errand-bell-bar"><i ref={bar} /></div>
    <div className="errand-bell-pips">{Array.from({ length: pips }, (_, index) => <i key={index} className={index < beat.hits ? "is-hit" : undefined} />)}</div>
  </div>;
}
