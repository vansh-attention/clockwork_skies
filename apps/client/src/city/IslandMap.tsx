import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { DISTRICTS, districtLocation } from "./districts";
import type { CityMode } from "./CityScene";
import type { IslandPlacement } from "./archipelago";
import type { LondonPlan } from "./londonPlan";

/**
 * The map: the town drawn from above from its own plan (the same streets, river, bridges, squares and houses the
 * scene is built from), north at the top, with the eight places numbered as they are everywhere else. When the sea
 * holds more than one island it adds a chart of them and a note on each.
 */

const WINDS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"] as const;
const TAU = Math.PI * 2;
const DEG = 180 / Math.PI;

/** The compass bearing of (x, z) from the origin: radians clockwise from north (−Z). */
export function bearingTo(x: number, z: number): number {
  return (Math.atan2(x, -z) + TAU) % TAU;
}

/** A bearing in radians as one of eight compass words. */
export function windOf(bearing: number): (typeof WINDS)[number] {
  return WINDS[Math.round((((bearing % TAU) + TAU) % TAU) / (TAU / 8)) % 8]!;
}

export type IslandNote = { index: number; name: string; where: string; text: string };

const titled = (words: string) => words.replace(/(^|-)([a-z])/g, (_, lead: string, letter: string) => lead + letter.toUpperCase());

/**
 * What there is to say about each island beyond the home one. They are copies of the home island turned other ways
 * (archipelago.ts), so a note says where the island lies and which way a known place faces there.
 */
export function islandNotes(islands: readonly IslandPlacement[], plan: LondonPlan | null): IslandNote[] {
  // The wharf is on the shore, so "which way it faces" is the plainest way to say how an island is turned.
  const wharf = DISTRICTS.findIndex((district) => district.kind === "port");
  const site = plan?.sites.find((entry) => entry.district === wharf) ?? null;
  return islands.slice(1).map((island, offset) => {
    const where = windOf(bearingTo(island.x, island.z));
    const turned = Math.round(((island.rotation % TAU) + TAU) % TAU * DEG);
    const faces = site
      // Turning an island by its rotation takes a bearing b on it to b − rotation on the sea.
      ? ` ${DISTRICTS[wharf]!.name} stands on the ${windOf(bearingTo(site.x, site.z))} side at home; here it faces ${windOf(bearingTo(site.x, site.z) - island.rotation)}.`
      : "";
    return {
      index: offset + 1,
      name: `${titled(where)} Island`,
      where,
      text: `A twin of the home island across open water to the ${where}, turned ${turned}° so no two shores look alike.${faces}`,
    };
  });
}

const CloseIcon = () => <svg className="map-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9" /></svg>;

/** House walls as the map prints them: brick, cream and grey stone. */
const WALLS = ["#cf9079", "#e4d6b4", "#cbc8ba"] as const;

function TownPlan({ plan, picked, walker, onPick }: { plan: LondonPlan; picked: number | null; walker: { x: number; z: number } | null; onPick: (index: number) => void }) {
  const r = plan.radius;
  const view = r * 1.13;
  const line = (points: readonly { x: number; z: number }[]) => points.map((point) => `${point.x.toFixed(1)},${point.z.toFixed(1)}`).join(" ");
  // A turn of θ about the vertical is a turn of −θ on a map with north at the top and east to the right.
  const turn = (x: number, z: number, rotation: number) => `translate(${x.toFixed(1)} ${z.toFixed(1)}) rotate(${(-rotation * DEG).toFixed(1)})`;
  const here = walker && Math.hypot(walker.x, walker.z) <= r ? walker : null;
  return <svg className="map-plan" viewBox={`${-view} ${-view} ${view * 2} ${view * 2}`} role="img"
    aria-label={`The home island from above, north at the top: ${DISTRICTS.length} numbered places, the river and ${plan.bridges.length} bridges.`}>
    <defs><clipPath id="map-land"><circle r={r} /></clipPath></defs>
    <circle className="map-shore" r={r} />
    <g clipPath="url(#map-land)">
      {plan.squares.map((square) => <rect key={square.id} className="map-green" transform={turn(square.x, square.z, square.rotation)}
        x={-square.width / 2} y={-square.depth / 2} width={square.width} height={square.depth} />)}
      {plan.streets.map((street) => <polyline key={street.id} className="map-street" points={line(street.points)} strokeWidth={Math.max(2.2, street.width * 0.5)} />)}
      <polyline className="map-river" points={line(plan.river.points)} strokeWidth={plan.river.halfWidth * 2} />
      {plan.houses.map((house, index) => <rect key={index} fill={WALLS[house.wall]} transform={turn(house.x, house.z, house.rotation)}
        x={-house.width / 2} y={-house.depth / 2} width={house.width} height={house.depth} />)}
      {plan.bridges.map((bridge) => <rect key={bridge.id} className="map-bridge" transform={turn(bridge.x, bridge.z, bridge.rotation)}
        x={-bridge.length / 2} y={-bridge.width / 2} width={bridge.length} height={bridge.width} />)}
    </g>
    <g className="map-north" transform={`translate(${view * 0.8} ${-view * 0.8})`}><path d="M0 9V-9M-4-4 0-9 4-4" /><text y={22}>N</text></g>
    {plan.sites.map((site) => {
      const district = DISTRICTS[site.district];
      if (!district) return null;
      return <g key={site.district} className={`map-pin ${picked === site.district ? "is-picked" : ""}`} transform={`translate(${site.x.toFixed(1)} ${site.z.toFixed(1)})`}
        style={{ "--accent": district.accent } as CSSProperties} onClick={() => onPick(site.district)}>
        <circle r={12.5} /><text>{site.district + 1}</text>
      </g>;
    })}
    {here && <g className="map-here" transform={`translate(${here.x.toFixed(1)} ${here.z.toFixed(1)})`}><circle className="map-here-ring" r={9} /><circle r={4.2} /></g>}
  </svg>;
}

function SeaChart({ islands, notes }: { islands: readonly IslandPlacement[]; notes: readonly IslandNote[] }) {
  const reach = Math.max(...islands.map((island) => Math.hypot(island.x, island.z))) || 1;
  const view = reach * 1.42;
  const land = reach * 0.13;
  return <svg className="map-sea" viewBox={`${-view} ${-view} ${view * 2} ${view * 2}`} role="img"
    aria-label={`The sea from above: the home island in the middle and ${notes.length} more around it.`}>
    <circle className="map-ring" r={reach} />
    {islands.map((island, index) => <g key={island.id} transform={`translate(${island.x.toFixed(0)} ${island.z.toFixed(0)})`}>
      <circle className={index ? "map-isle" : "map-isle is-home"} r={land} />
      <text y={land * 0.36} fontSize={land * 0.95}>{index ? String.fromCharCode(64 + index) : "H"}</text>
    </g>)}
  </svg>;
}

export type IslandMapProps = {
  mode: CityMode;
  plan: LondonPlan | null;
  islands: readonly IslandPlacement[];
  walker: { x: number; z: number } | null;
  /** The place the overview is looking at, if any: the map opens on it. */
  focused: number | null;
  onClose: () => void;
  /** Fly the overview to a place. Only offered while looking around. */
  onPlace: (index: number) => void;
  /** Fly the overview to an island. Only offered while looking around. */
  onIsland: (index: number) => void;
};

export function IslandMap({ mode, plan, islands, walker, focused, onClose, onPlace, onIsland }: IslandMapProps) {
  const sheet = useRef<HTMLElement>(null);
  const [picked, setPicked] = useState<number | null>(focused);
  const notes = islandNotes(islands, plan);
  const place = picked === null ? null : DISTRICTS[picked] ?? null;
  const canFly = mode === "explore";
  useEffect(() => { sheet.current?.focus(); }, []);
  /** Keeps Tab inside the open map. */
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

  return <>
    <div className="map-scrim" onClick={onClose} />
    <section className="city-map" ref={sheet} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Map" onKeyDown={trapTab}>
      <div className="map-head"><span>A MAP OF LITTLE ISLANDS</span><button onClick={onClose} aria-label="Close map"><CloseIcon /></button></div>
      <div className="map-body">
        <div className="map-sheet">
          {plan
            ? <TownPlan plan={plan} picked={picked} walker={walker} onPick={setPicked} />
            : <p className="map-empty">This town has no drawn plan to show.</p>}
          {plan && <p className="map-key">
            <span className="key-river">River</span><span className="key-green">Squares and gardens</span><span className="key-bridge">Bridges</span>
            {walker && <span className="key-here">You are here</span>}
          </p>}
        </div>
        <div className="map-side">
          <h2>The home island</h2>
          <p className="map-lede">{DISTRICTS.length} places to find{plan ? `, one river through the middle and ${plan.bridges.length} bridges across it` : ""}. Pick a number to read about it.</p>
          <ol className="map-places">{DISTRICTS.map((item, index) => <li key={item.id}>
            <button aria-pressed={picked === index} onClick={() => setPicked(index)} style={{ "--accent": item.accent } as CSSProperties}>
              <b>{index + 1}</b><span>{item.name}</span><small>{districtLocation(item)}</small>
            </button>
          </li>)}</ol>
          <div className="map-note" aria-live="polite">{place && picked !== null
            ? <>
              <h3>{place.name}</h3>
              <p>{place.description}</p>
              {canFly && <button className="map-go" onClick={() => onPlace(picked)}>FLY THERE</button>}
            </>
            : <p className="map-hint">{canFly ? "Pick a place, then fly there." : "View the island to fly to any of them."}</p>}</div>
        </div>
        {notes.length > 0 && <div className="map-isles">
          <h2>The other islands</h2>
          <p className="map-lede">{notes.length === 1 ? "One more island lies" : `${notes.length} more islands lie`} around the home island (H on the chart), across open water.</p>
          <div className="map-isles-row">
            <SeaChart islands={islands} notes={notes} />
            <ul>{notes.map((note) => <li key={note.index}>
              <b>{String.fromCharCode(64 + note.index)}</b>
              <div>
                <h3>{note.name}</h3>
                <p>{note.text}</p>
                {canFly && <button className="map-go" onClick={() => onIsland(note.index)}>FLY THERE</button>}
              </div>
            </li>)}</ul>
          </div>
        </div>}
      </div>
    </section>
  </>;
}
