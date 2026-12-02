import { test, expect, type Page } from "@playwright/test";

/**
 * Click a spot (the approved plan's Stage 3): a still left click on the street walks her there by herself, and she
 * comes to rest; a still right click opens no menu and hops.
 */
type Courier = { mode: string; position: number[]; routing: boolean; motion: { speed: number } };
const courier = (page: Page) => page.evaluate(() => JSON.parse((window as unknown as { render_game_to_text(): string }).render_game_to_text()).courier as Courier);
const distance = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[2]! - b[2]!);

test("a click on the street walks her there, and a right click hops without a menu", async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto("/?debug=1");
  await page.getByRole("button", { name: /TAKE A WALK/ }).click();
  await expect.poll(async () => (await courier(page))?.mode).toBe("walk");
  // Let the camera's swoop down to her finish.
  await page.waitForTimeout(4000);

  const canvas = page.locator("canvas").first();
  const box = (await canvas.boundingBox())!;
  const start = (await courier(page)).position;
  // Watched on every frame in the page: at about a frame a second (software rendering) a short route can begin and
  // end between two of the test's own looks.
  await page.evaluate(() => {
    const win = window as unknown as { __routed: boolean; render_game_to_text(): string };
    win.__routed = false;
    const watch = () => {
      if (JSON.parse(win.render_game_to_text()).courier?.routing) win.__routed = true;
      if (!win.__routed) requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
  // A still click on the street ahead of her, a little above the middle of the view.
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.42);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __routed: boolean }).__routed), { timeout: 60_000 }).toBe(true);
  await expect.poll(async () => {
    const now = await courier(page);
    return !now.routing && distance(start, now.position) > 3 && now.motion.speed < 0.1;
  }, { timeout: 150_000 }).toBe(true);

  // A still right click: the page's own menu never opens, and she hops.
  await page.evaluate(() => {
    const win = window as unknown as { __menuBlocked: boolean | null; render_game_to_text(): string; __hop: number };
    win.__menuBlocked = null;
    window.addEventListener("contextmenu", (event) => { win.__menuBlocked = event.defaultPrevented; }, { once: true });
    const floor = JSON.parse(win.render_game_to_text()).courier.position[1];
    win.__hop = 0;
    const sample = () => {
      win.__hop = Math.max(win.__hop, JSON.parse(win.render_game_to_text()).courier.position[1] - floor);
      if (win.__hop <= 0.2) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.42, { button: "right" });
  await expect.poll(() => page.evaluate(() => (window as unknown as { __menuBlocked: boolean | null }).__menuBlocked), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __hop: number }).__hop), { timeout: 60_000 }).toBeGreaterThan(0.2);
  expect(errors).toEqual([]);
});
