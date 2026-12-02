import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { DebugView } from "@clockwork/render";
import { CityScene, type CityMode, type Nudge } from "./CityScene";
import { formatClock } from "./clockwork";
import { CourierHud, playAnnouncement, shouldOpenGuideOnEsc } from "../courier/CourierHud";
import type { CourierHud as CourierHudData } from "../courier/CourierController";
import { DISTRICTS, districtLocation } from "./districts";
import { dismissBoot } from "../boot";
import { IslandAudio } from "./IslandAudio";
import { IslandMap } from "./IslandMap";
import "./city.css";

const ArrowIcon = () => <svg className="arrow-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 12 12 4M5.5 4H12v6.5" /></svg>;

const KEY_NUDGES: Record<string, Nudge> = {
  ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down", "+": "in", "=": "in", "-": "out", _: "out",
};

function loadReducedMotion(): boolean {
  try {
    return localStorage.getItem("clockwork-reduced-motion") === "true" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

type SoundSettings = { muted: boolean; volume: number };

function loadSound(): SoundSettings {
  try {
    const volume = Number(localStorage.getItem("clockwork-sound-volume") ?? "1");
    return { muted: localStorage.getItem("clockwork-sound-muted") === "true", volume: Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1 };
  } catch {
    return { muted: false, volume: 1 };
  }
}

export function CityGame() {
  const mount = useRef<HTMLDivElement>(null);
  const [sound, setSound] = useState(loadSound);
  /** The island's sound: silent until the first click or key, as browsers require. */
  const audio = useRef<IslandAudio | null>(null);
  audio.current ??= new IslandAudio(sound);
  const hovered = useRef<Element | null>(null);
  const guideWasOpen = useRef(false);
  const scene = useRef<CityScene | null>(null);
  const guideRef = useRef<HTMLElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [mode, setMode] = useState<CityMode>("title");
  const [focused, setFocused] = useState<number | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  /** The map, with what it shows as it was when the map was opened; null while the map is shut. */
  const [chart, setChart] = useState<ReturnType<CityScene["chart"]> | null>(null);
  const mapOpen = chart !== null;
  const [reducedMotion, setReducedMotion] = useState(loadReducedMotion);
  const [debugView, setDebugView] = useState<DebugView>("final");
  const [time, setTime] = useState(() => formatClock(new Date()));
  const [error, setError] = useState("");
  /** False while the loading page is up: the town has not drawn a frame yet. */
  const [ready, setReady] = useState(false);
  const [hud, setHud] = useState<CourierHudData | null>(null);
  const modeRef = useRef<CityMode>("title");
  const hudDone = hud?.task.done ?? false;
  /** While flying with the mouse captured, Esc frees the mouse instead of opening the guide. */
  const escOpensGuide = shouldOpenGuideOnEsc(mode, hud, guideOpen);

  useEffect(() => {
    if (!mount.current) return;
    // The loading page (index.html) stays up until the town has drawn its first frame, or has failed to start.
    const arrive = () => dismissBoot({ onOpening: () => setReady(true) });
    let owned: CityScene;
    try {
      owned = new CityScene(mount.current, {
        onPick: setFocused, onError: (message) => { setError(message); arrive(); }, onReady: arrive,
        onCourierHud: (next) => { if (modeRef.current === "play") setHud(next); },
        audio: audio.current ?? undefined,
      });
      scene.current = owned;
    } catch {
      setError("This town needs WebGL2. Open it in a current desktop browser such as Chrome, Edge, Firefox or Safari.");
      arrive();
      return;
    }
    return () => { owned.dispose(); if (scene.current === owned) scene.current = null; };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setTime(formatClock(new Date())), 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    const island = audio.current;
    if (!island) return;
    // Any press wakes the sound; in the capture phase, so the press's own click already has a sound to make.
    const unlock = () => island.unlock();
    const visibility = () => island.setVisible(!document.hidden);
    for (const type of ["pointerdown", "pointerup", "keydown"] as const) window.addEventListener(type, unlock, true);
    document.addEventListener("visibilitychange", visibility);
    // Open the sound device while the title is idle, not inside the first press (it held "Take a walk" 0.7 s).
    const prepare = () => island.prepare();
    const hasIdle = typeof window.requestIdleCallback === "function";
    const prepareHandle = hasIdle ? window.requestIdleCallback(prepare, { timeout: 4000 }) : window.setTimeout(prepare, 2000);
    return () => {
      if (hasIdle) window.cancelIdleCallback(prepareHandle); else window.clearTimeout(prepareHandle);
      for (const type of ["pointerdown", "pointerup", "keydown"] as const) window.removeEventListener(type, unlock, true);
      document.removeEventListener("visibilitychange", visibility);
      island.dispose();
    };
  }, []);
  useEffect(() => { audio.current?.setMuted(sound.muted); audio.current?.setVolume(sound.volume); }, [sound]);
  useEffect(() => {
    // The guide and the map are both sheets of paper.
    const paperOut = guideOpen || mapOpen;
    if (paperOut === guideWasOpen.current) return;
    guideWasOpen.current = paperOut;
    audio.current?.play(paperOut ? "paperOpen" : "paperClose");
  }, [guideOpen, mapOpen]);
  useEffect(() => { scene.current?.setReducedMotion(reducedMotion); }, [reducedMotion]);
  useEffect(() => { scene.current?.setDebugView(debugView); }, [debugView]);
  useEffect(() => { modeRef.current = mode; if (mode !== "play") setHud(null); }, [mode]);
  useEffect(() => { scene.current?.setMode(mode); }, [mode]);
  useEffect(() => { scene.current?.setCourierSuspended(mode === "play" && (guideOpen || mapOpen || hudDone)); }, [mode, guideOpen, mapOpen, hudDone]);
  useEffect(() => { if (guideOpen) guideRef.current?.focus(); }, [guideOpen]);

  const select = useCallback((index: number | null) => {
    setFocused(index);
    scene.current?.focusDistrict(index);
  }, []);
  const step = (delta: number) => select(((focused ?? 0) + delta + DISTRICTS.length) % DISTRICTS.length);
  const enter = () => {
    setGuideOpen(false);
    setChart(null);
    setFocused(null);
    setHud(null);
    setMode("explore");
    requestAnimationFrame(() => scene.current?.canvas.focus());
  };
  const startRound = () => {
    setGuideOpen(false);
    setChart(null);
    setFocused(null);
    setHud(null);
    setMode("play");
    requestAnimationFrame(() => scene.current?.canvas.focus());
  };
  const restartRound = () => {
    setHud(null);
    scene.current?.restartRound();
    // The START AGAIN button goes with the card: give the walk keys (and Space) back to the town at once.
    requestAnimationFrame(() => scene.current?.canvas.focus());
  };
  const backToTitle = () => { setGuideOpen(false); setChart(null); setFocused(null); setHud(null); setMode("title"); };
  const openGuide = useCallback(() => {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setChart(null);
    setGuideOpen(true);
  }, []);
  const closeGuide = useCallback(() => {
    setGuideOpen(false);
    const target = returnFocus.current;
    // While playing, the canvas takes the walk and flight keys; handing focus back to the GUIDE button would leave
    // WASD and E dead until the player clicked the town.
    if (modeRef.current === "play") scene.current?.canvas.focus();
    else if (target?.isConnected) target.focus();
  }, []);
  const openMap = useCallback(() => {
    const current = scene.current;
    if (!current) return;
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setGuideOpen(false);
    setChart(current.chart());
  }, []);
  const closeMap = useCallback(() => {
    setChart(null);
    const target = returnFocus.current;
    // As with the guide: in play the town takes the keys back, not the MAP button.
    if (modeRef.current === "play") scene.current?.canvas.focus();
    else if (target?.isConnected) target.focus();
  }, []);
  const flyToPlace = (index: number) => { closeMap(); select(index); };
  const flyToIsland = (index: number) => { closeMap(); setFocused(null); scene.current?.focusIsland(index); };
  const saveSound = useCallback((next: SoundSettings) => {
    setSound(next);
    try {
      localStorage.setItem("clockwork-sound-muted", String(next.muted));
      localStorage.setItem("clockwork-sound-volume", String(next.volume));
    } catch { /* Storage can be disabled. */ }
  }, []);
  /** A soft tick as the mouse comes onto a control, and a click when one is pressed. */
  const hoverSound = (event: ReactPointerEvent<HTMLElement>) => {
    const control = event.target instanceof Element ? event.target.closest("button, summary, select, input") : null;
    if (control === hovered.current) return;
    hovered.current = control;
    if (control && event.pointerType === "mouse" && !control.hasAttribute("disabled")) audio.current?.play("hover");
  };
  const clickSound = (event: ReactMouseEvent<HTMLElement>) => {
    if (event.target instanceof Element && event.target.closest("button, summary, input[type=checkbox]")) audio.current?.play("click");
  };
  /** Keeps Tab inside the open guide. */
  const trapTab = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab") return;
    const panel = event.currentTarget;
    const items = [...panel.querySelectorAll<HTMLElement>("button, input, select, summary")]
      .filter((el) => !el.hasAttribute("disabled") && el.offsetParent !== null);
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === panel)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && active === last) { event.preventDefault(); first.focus(); }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const typing = event.target instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(event.target.tagName);
      if (event.key === "Escape") {
        if (event.repeat) return;
        if (mapOpen) closeMap();
        else if (guideOpen) closeGuide();
        else if (mode === "play") { if (escOpensGuide) { event.preventDefault(); openGuide(); } }
        else if (mode === "explore" && focused !== null) { event.preventDefault(); select(null); }
        return;
      }
      if (!typing && !event.repeat && (event.key === "m" || event.key === "M")) {
        saveSound({ ...sound, muted: !sound.muted });
        return;
      }
      if (typing || guideOpen || mapOpen || mode !== "explore") return;
      const nudge = KEY_NUDGES[event.key];
      if (!nudge) return;
      event.preventDefault();
      scene.current?.nudge(nudge);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeGuide, closeMap, escOpensGuide, focused, guideOpen, mapOpen, mode, openGuide, saveSound, select, sound]);

  const district = focused === null ? null : DISTRICTS[focused] ?? null;
  const announcement = mode === "title" ? "" : mode === "play"
    ? "Walking around Little Islands. Click a spot or use WASD to move, drag to look, Escape for the guide."
    : district ? `Now viewing ${district.name}. ${districtLocation(district)}.` : "Viewing the whole town.";
  const setMotion = (value: boolean) => {
    setReducedMotion(value);
    try { localStorage.setItem("clockwork-reduced-motion", String(value)); } catch { /* Storage can be disabled. */ }
  };

  return <main className={`app city-app ${mode === "title" ? "at-title" : "exploring"} ${ready ? "" : "booting"} ${reducedMotion ? "reduced-motion" : ""}`}
    data-phase={mode} data-district={district?.id} onPointerOver={hoverSound} onClickCapture={clickSound}>
    <div className="game-canvas" ref={mount} />

    {mode === "title" && <section className="title-screen" aria-labelledby="game-title">
      <div className="title-top">
        <span>A SMALL ISLAND. A LITTLE ESCAPE.</span>
        <div className="title-links">
          <button className="title-manual" onClick={openMap} aria-expanded={mapOpen}>MAP</button>
          <button className="title-manual" onClick={openGuide} aria-expanded={guideOpen}>GUIDE</button>
        </div>
      </div>
      {/* The same lockup as the loading page (boot.css), so the wordmark does not move when the page opens. */}
      <div className="lockup">
        <h1 id="game-title" className="lockup-title"><span>LITTLE</span><em>ISLANDS</em></h1>
        <p className="title-blurb">Brick lanes, corner shops and a river by the sea. <span>A painted little island, yours to wander.</span></p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="title-actions">
          <button className="launch" onClick={startRound} disabled={!!error}>TAKE A WALK<ArrowIcon /></button>
          <button className="look-around" onClick={enter} disabled={!!error}>VIEW THE ISLAND</button>
        </div>
      </div>
      <div className="title-footer">
        <span>POSTCARDS FROM A LITTLE ISLAND</span>
        <small>Click or WASD to walk · Drag to look · Scroll to zoom</small>
        <span>A PAINTED LONDON BY THE SEA</span>
      </div>
    </section>}

    {mode === "explore" && <>
      <header className="flight-header city-header">
        <div className="wordmark"><span className="mark" aria-hidden="true">L</span><strong>LITTLE ISLANDS</strong></div>
        <div className="phase"><span>{district ? district.name : "OVERVIEW"}</span><b>{time}</b></div>
        <div className="header-actions">
          <button onClick={openMap} aria-expanded={mapOpen}>MAP</button>
          <button onClick={openGuide} aria-expanded={guideOpen}>GUIDE</button>
        </div>
      </header>
      <nav className="district-panel" aria-label="Districts">
        <span className="district-panel-title">AROUND LONDON</span>
        <ul>{DISTRICTS.map((item, index) => <li key={item.id}>
          <button aria-pressed={focused === index} onClick={() => select(index)} style={{ "--accent": item.accent } as CSSProperties}>
            <abbr title="Neighbourhood">{String(index + 1).padStart(2, "0")}</abbr>{" "}<span>{item.name}</span>
          </button>
        </li>)}</ul>
      </nav>
      {district && <section className="district-card" aria-labelledby="district-title" style={{ "--accent": district.accent } as CSSProperties}>
        <span>{districtLocation(district)}</span>
        <h2 id="district-title">{district.name}</h2>
        <p>{district.description}</p>
        <div className="district-actions">
          <button onClick={() => step(-1)}>← PREVIOUS</button>
          <button onClick={() => step(1)}>NEXT →</button>
          <button className="district-back" onClick={() => select(null)}>BACK TO OVERVIEW</button>
        </div>
      </section>}
      {error && <p className="center-message city-error" role="alert">{error}</p>}
      <div className="control-hint">DRAG TO LOOK · SCROLL TO ZOOM · ← → CIRCLE · ESC OVERVIEW</div>
    </>}

    {mode === "play" && hud && <CourierHud roam hud={hud} time={time} guideOpen={guideOpen} onGuide={openGuide} mapOpen={mapOpen} onMap={openMap} onRestart={restartRound} onLookAround={enter} />}
    {mode === "play" && error && <p className="center-message city-error" role="alert">{error}</p>}

    <div className="sr-live" aria-live="polite">{announcement}</div>

    {chart && <IslandMap mode={mode} plan={chart.plan} islands={chart.islands} walker={chart.walker} focused={focused}
      onClose={closeMap} onPlace={flyToPlace} onIsland={flyToIsland} />}

    {guideOpen && <section className="settings city-guide" ref={guideRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Guide" onKeyDown={trapTab}>
      <div><span>A POCKET GUIDE TO LONDON</span><button onClick={closeGuide} aria-label="Close guide">×</button></div>
      <h2>{mode === "play" ? "Take a walk" : "How to look around"}</h2>
      <p>Follow the brick lanes, cross the river and find a quiet garden square. You can wander at your own pace or view the whole island from above.</p>
      {mode === "play" ? <dl className="controls">
        <dt>Click the ground</dt><dd>Walk there (round houses and people)</dd>
        <dt>W A S D</dt><dd>Walk</dd>
        <dt>Shift</dt><dd>Run</dd>
        <dt>Space / right click</dt><dd>Jump (onto kerbs, steps and low walls)</dd>
        <dt>Drag / right-drag</dt><dd>Look around</dd>
        <dt>Scroll</dt><dd>Zoom</dd>
        <dt>Esc</dt><dd>Open or close this guide</dd>
        <dt>M</dt><dd>Sound on or off</dd>
      </dl> : <dl className="controls">
        <dt>Drag / one finger</dt><dd>Look around</dd>
        <dt>Scroll / pinch</dt><dd>Zoom in and out</dd>
        <dt>Right-drag / two fingers</dt><dd>Slide the view</dd>
        <dt>← → ↑ ↓</dt><dd>Circle and tilt the view</dd>
        <dt>+ / −</dt><dd>Zoom with the keyboard</dd>
        <dt>Click a district</dt><dd>Fly to it</dd>
        <dt>Esc</dt><dd>Back to the whole town</dd>
        <dt>M</dt><dd>Sound on or off</dd>
      </dl>}
      <label className="checkbox"><input type="checkbox" checked={reducedMotion} onChange={(event) => setMotion(event.target.checked)} />REDUCED MOTION</label>
      <label className="checkbox"><input type="checkbox" checked={!sound.muted} onChange={(event) => saveSound({ ...sound, muted: !event.target.checked })} />SOUND</label>
      <label className="volume">VOLUME<input type="range" min={0} max={1} step={0.05} value={sound.volume} disabled={sound.muted}
        aria-valuetext={`${Math.round(sound.volume * 100)} percent`} onChange={(event) => saveSound({ ...sound, volume: Number(event.target.value) })} /></label>
      <details><summary>Illustration diagnostics</summary><label>RENDER CHANNEL<select value={debugView} onChange={(event) => setDebugView(event.target.value as DebugView)}>
        <option value="final">Final illustrated view</option><option value="color">Color</option><option value="surface-id">Surface IDs</option>
        <option value="depth">Depth</option><option value="normals">Normals</option><option value="mask">Contour mask</option>
      </select></label></details>
      {mode !== "title" && <button className="leave" onClick={backToTitle}>BACK TO TITLE</button>}
    </section>}
  </main>;
}
