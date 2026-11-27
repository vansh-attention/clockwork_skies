import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { archipelagoPlacements } from "./archipelago";
import { DISTRICTS } from "./districts";
import { IslandMap, bearingTo, islandNotes, windOf } from "./IslandMap";
import { createCityLayout } from "./layout";

const plan = createCityLayout().plan!;
const nothing = () => {};
const sheet = (islands: number, mode: "title" | "explore" | "play" = "explore", walker: { x: number; z: number } | null = null) => renderToStaticMarkup(
  <IslandMap mode={mode} plan={plan} islands={archipelagoPlacements(islands)} walker={walker} focused={null} onClose={nothing} onPlace={nothing} onIsland={nothing} />);

it("reads compass bearings clockwise from north", () => {
  expect(windOf(bearingTo(0, -10))).toBe("north");
  expect(windOf(bearingTo(10, 0))).toBe("east");
  expect(windOf(bearingTo(0, 10))).toBe("south");
  expect(windOf(bearingTo(-10, -10))).toBe("north-west");
  expect(windOf(-Math.PI / 2)).toBe("west");
});

it("draws the town from its own plan and lists every place", () => {
  const html = sheet(1);
  // The server render escapes apostrophes (Regent's Park, St Paul's).
  for (const district of DISTRICTS) expect(html).toContain(district.name.replace(/'/g, "&#x27;"));
  expect(html.match(/class="map-pin/g)).toHaveLength(plan.sites.length);
  expect(html.match(/class="map-street"/g)).toHaveLength(plan.streets.length);
  expect(html.match(/class="map-bridge"/g)).toHaveLength(plan.bridges.length);
  expect(html).toContain(`${plan.bridges.length} bridges`);
});

it("says nothing about other islands when the home island is alone", () => {
  expect(islandNotes(archipelagoPlacements(1), plan)).toEqual([]);
  expect(sheet(1)).not.toContain("The other islands");
});

it("names each other island by where it lies and tells how it is turned", () => {
  const islands = archipelagoPlacements(5);
  const notes = islandNotes(islands, plan);
  expect(notes).toHaveLength(4);
  expect(new Set(notes.map((note) => note.name)).size).toBe(4);
  for (const note of notes) {
    const island = islands[note.index]!;
    expect(note.where).toBe(windOf(bearingTo(island.x, island.z)));
    expect(note.text).toContain("Tower Wharf");
  }
  const html = sheet(5);
  expect(html).toContain("The other islands");
  expect(html).toContain("4 more islands lie");
  for (const note of notes) expect(html).toContain(note.name);
});

it("gives every island its own name even when the sea is full", () => {
  const notes = islandNotes(archipelagoPlacements(9), plan);
  expect(new Set(notes.map((note) => note.name)).size).toBe(8);
});

it("turns a place's bearing with its island", () => {
  // An island turned a quarter turn carries a place on its east side round to the north.
  const quarter = [{ id: "home", x: 0, z: 0, rotation: 0 }, { id: "a", x: 0, z: -1000, rotation: Math.PI / 2 }];
  const east = { ...plan, sites: plan.sites.map((site) => DISTRICTS[site.district]?.kind === "port" ? { ...site, x: 100, z: 0 } : site) };
  expect(islandNotes(quarter, east)[0]!.text).toContain("stands on the east side at home; here it faces north.");
});

it("offers to fly only while looking around, and marks the walker only in play", () => {
  expect(sheet(3, "explore")).toContain("FLY THERE");
  expect(sheet(3, "title")).not.toContain("FLY THERE");
  expect(sheet(1, "play", { x: 10, z: 20 })).toContain("You are here");
  expect(sheet(1, "explore")).not.toContain("You are here");
});
