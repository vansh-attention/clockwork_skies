/**
 * TEMPORARY FPS counter. To remove: delete this file and its import in main.tsx.
 *
 * Shown in `npm run dev`, or in any build with `?fps=1` (`?fps=0` hides it in dev). It runs its own
 * requestAnimationFrame loop, so it counts the frames the browser actually presents, whichever route is open.
 * Every half second it shows frames per second, the average frame time and the slowest frame in that window.
 */
const WINDOW_MS = 500;

export function startFpsMeter(): void {
  const flag = new URLSearchParams(window.location.search).get("fps");
  if (flag === "0" || (flag === null && !import.meta.env.DEV)) return;

  const box = document.createElement("div");
  box.setAttribute("aria-hidden", "true");
  box.style.cssText = [
    "position:fixed", "left:8px", "bottom:8px", "z-index:2147483647", "pointer-events:none",
    "padding:4px 7px", "border-radius:4px", "background:rgba(0,0,0,0.62)", "color:#fff",
    "font:12px/1.35 ui-monospace,Consolas,monospace", "white-space:pre", "font-variant-numeric:tabular-nums",
  ].join(";");
  box.textContent = "-- fps";
  document.body.appendChild(box);

  let last = 0;
  let windowStart = 0;
  let frames = 0;
  let worst = 0;

  const reset = () => { last = 0; frames = 0; worst = 0; };
  // A hidden tab stops requestAnimationFrame; don't count that gap as a slow frame.
  document.addEventListener("visibilitychange", reset);

  const tick = (now: number) => {
    if (last === 0) { last = now; windowStart = now; }
    else {
      const dt = now - last;
      last = now;
      frames++;
      if (dt > worst) worst = dt;
      const elapsed = now - windowStart;
      if (elapsed >= WINDOW_MS) {
        const fps = (frames * 1000) / elapsed;
        const avg = elapsed / frames;
        box.textContent = `${fps.toFixed(0).padStart(3)} fps\n${avg.toFixed(1).padStart(5)} ms avg\n${worst.toFixed(1).padStart(5)} ms max`;
        box.style.color = fps >= 55 ? "#9f9" : fps >= 30 ? "#fd6" : "#f77";
        windowStart = now;
        frames = 0;
        worst = 0;
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
