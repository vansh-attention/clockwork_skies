/** The loading page is plain markup in index.html, so it is on screen before any script has arrived. */

/** Long enough for the sketch to be drawn: a loading page that flashes past reads as a glitch. */
const MIN_SHOWN_MS = 1500;
/** The iris in boot.css, plus a little slack in case its `animationend` never comes. */
const LEAVE_MS = 1200;

let leaving = false;

/**
 * Take the loading page away. With `instant` it simply goes; otherwise it waits out its minimum time on screen and
 * opens like an iris onto the island. `onOpening` runs as the iris starts.
 */
export function dismissBoot(options: { instant?: boolean; onOpening?: () => void } = {}) {
  if (typeof document === "undefined") return;
  const boot = document.getElementById("boot");
  if (!boot || leaving) { options.onOpening?.(); return; }
  leaving = true;
  const still = options.instant || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const open = () => {
    options.onOpening?.();
    if (still) { boot.remove(); return; }
    const done = () => boot.remove();
    boot.addEventListener("animationend", (event) => { if (event.target === boot) done(); });
    window.setTimeout(done, LEAVE_MS);
    boot.classList.add("is-leaving");
  };
  const wait = options.instant ? 0 : Math.max(0, MIN_SHOWN_MS - performance.now());
  if (wait > 0) window.setTimeout(open, wait); else open();
}
