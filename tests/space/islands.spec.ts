import { test, expect, type Page } from "@playwright/test";

/**
 * More islands (`?islands=5`): the copies load a slice at a time without holding the page, and every check the single
 * island passes still holds with them loaded: the title, walking and jumping, all eight places in the overview, and a
 * visit to a copy whose people are made on the way.
 */
type Islands = {
  loaded: number; planned: number; peopled: number; pending: number; longestSliceMs: number; longestFrameMs: number; slowestSlice: string;
  sliceP90Ms: number;
};
type State = { mode: string; calls: number; islands: Islands; parts: string[]; population: number; animals: number; courier: { position: number[] } | null };
const state = (page: Page) => page.evaluate(() => JSON.parse((window as unknown as { render_game_to_text(): string }).render_game_to_text())) as Promise<State>;
const distance = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]!));
/**
 * The loader's own script time. Nine slices in ten must take under a frame (16 ms). On the software renderer the page
 * competes with the renderer for the processor and any single slice can be paused, so the longest is held only to a
 * bound no real stall fits under: building an island takes over half a second. The native benchmark
 * (tools/islands-benchmark.mjs) holds slices to 4 ms on a real graphics card.
 */
const LOADER_MS = 16;
const PAUSED_MS = 250;

test("five islands load a slice at a time, and the single island's checks all still hold", async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto("/?debug=1&islands=5");
  await expect(page).toHaveTitle("Little Islands");
  await expect(page.getByRole("heading", { name: /little.*islands/i })).toBeVisible();

  // Every copy is made and shown.
  await expect.poll(async () => (await state(page)).islands?.loaded, { timeout: 150_000 }).toBe(5);
  const loaded = await state(page);
  expect(loaded.islands).toMatchObject({ planned: 5, pending: 0, peopled: 0 });
  expect(loaded.islands.sliceP90Ms).toBeLessThan(LOADER_MS);
  expect(loaded.islands.longestSliceMs, `slowest slice: ${loaded.islands.slowestSlice}`).toBeLessThan(PAUSED_MS);
  for (const id of ["island-1", "island-2", "island-3", "island-4"]) expect(loaded.parts).toContain(`${id} life`);
  // The home island and its people are as they were.
  expect(loaded.parts).toContain("Little London island");
  expect(loaded.population).toBe(32);
  expect(loaded.animals).toBe(4);
  // Copies draw in the home island's own calls; each adds at most grass, pennants and smoke where it is in view.
  expect(loaded.calls).toBeGreaterThan(1);
  expect(loaded.calls).toBeLessThanOrEqual(110);

  // Walking and jumping, as on one island.
  await page.getByRole("button", { name: /TAKE A WALK/ }).click();
  await expect(page.locator("main")).toHaveAttribute("data-phase", "play");
  await expect.poll(async () => (await state(page)).courier?.position).toBeTruthy();
  const start = (await state(page)).courier!.position;
  await page.keyboard.down("w");
  try { await expect.poll(async () => distance(start, (await state(page)).courier!.position), { timeout: 60_000 }).toBeGreaterThan(2); }
  finally { await page.keyboard.up("w"); }
  expect((await state(page)).calls).toBeLessThanOrEqual(140);

  // The overview: all eight places on the home island, with the copies round it.
  await page.getByRole("button", { name: /VIEW THE ISLAND/ }).click();
  await expect(page.locator("main")).toHaveAttribute("data-phase", "explore");
  const districts = page.getByRole("navigation", { name: "Districts" }).getByRole("button");
  await expect(districts).toHaveCount(8);
  for (const [i, name] of ["Regent's Park", "St Paul's", "Tower Wharf", "Battersea", "Westminster", "Kew Gardens", "Covent Garden", "Bloomsbury"].entries()) {
    await districts.nth(i).click();
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  }
  await page.keyboard.press("Escape");

  // A visit to a copy: its people and pets are made on the way, a few at a time.
  await page.evaluate(() => (window as unknown as { __CLOCKWORK_ISLANDS__: { focus(index: number): void } }).__CLOCKWORK_ISLANDS__.focus(1));
  await expect.poll(async () => (await state(page)).islands.peopled, { timeout: 120_000 }).toBe(1);
  const visited = (await state(page)).islands;
  expect(visited.pending).toBe(0);
  expect(visited.sliceP90Ms).toBeLessThan(LOADER_MS);
  expect(visited.longestSliceMs, `slowest slice: ${visited.slowestSlice}`).toBeLessThan(PAUSED_MS);
  expect(errors).toEqual([]);
});
