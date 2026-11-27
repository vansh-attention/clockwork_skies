import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";

// Draws all 32 residents as the game draws them (same figures, material and outline pass), standing in a grid:
// a front sheet, a three-quarter sheet and a sheet of faces. Each row of eight is two places' people.
// Run against the local Vite server: node tools/resident-cast-sheet.mjs [URL] [--output DIR] [--label NAME]
const arg = (name, fallback) => { const at = process.argv.indexOf(name); return at >= 0 ? process.argv[at + 1] : fallback; };
const output = arg("--output", "artifacts/residents");
const label = arg("--label", "cast");
const url = process.argv.slice(2).find((value) => value.startsWith("http")) ?? "http://127.0.0.1:5173/?debug=1";
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
try {
  await page.goto(url);
  await page.waitForFunction(() => typeof window.render_game_to_text === "function", { timeout: 60000 });
  const sheets = await page.evaluate(async () => {
    const loaded = (pattern) => performance.getEntriesByType("resource").find((entry) => pattern.test(entry.name))?.name;
    const T = await import(loaded(/\/three\.js\?/));
    const { IllustratedComposer } = await import(loaded(/packages\/render\/dist\/index\.js/) ?? loaded(/@clockwork_render|clockwork\/render/));
    const { createHumanGait, updateHumanGait, humanPose } = await import("/src/courier/humanGait.ts");
    const { createFigure, createFigureMaterial, createFigurePose, poseFigure } = await import("/src/courier/figure.ts");
    const { createResidentAgents, residentLook } = await import("/src/city/residents.ts");

    const renderer = new T.WebGLRenderer({ antialias: false });
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.setClearColor(0xe4ddc9, 1);
    const composer = new IllustratedComposer(renderer);
    composer.setThickness(0.7);
    const camera = new T.PerspectiveCamera(30, 1, 0.15, 100);
    const material = createFigureMaterial();
    const agents = createResidentAgents();
    const people = agents.map((agent, index) => {
      const figure = createFigure(residentLook(agent, index), material);
      const gait = createHumanGait();
      updateHumanGait(gait, { dt: 1 / 60, distance: 0, speed: 0, heading: 0, y: 0, reduced: false, scale: figure.scale, pace: figure.pace, leg: figure.leg });
      poseFigure(figure, humanPose(gait, createFigurePose(), figure.leg));
      return figure;
    });

    const COLUMNS = 8;
    function sheet(width, height, place) {
      const canvas = document.createElement("canvas");
      canvas.width = width * COLUMNS; canvas.height = height * Math.ceil(people.length / COLUMNS);
      const pen = canvas.getContext("2d");
      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);
      composer.resize(width, height);
      camera.aspect = width / height; camera.updateProjectionMatrix();
      for (const [index, figure] of people.entries()) {
        const scene = new T.Scene();
        scene.add(figure.group);
        scene.updateMatrixWorld(true);
        place(new T.Box3().setFromObject(figure.group).max.y);
        composer.render(scene, camera);
        const x = (index % COLUMNS) * width, y = Math.floor(index / COLUMNS) * height;
        pen.drawImage(renderer.domElement, x, y);
        pen.fillStyle = "#4a4338"; pen.font = "13px sans-serif";
        pen.fillText(`${index} · ${agents[index].id.replace("resident-", "")}`, x + 6, y + 16);
        scene.remove(figure.group);
      }
      return canvas.toDataURL("image/png");
    }
    const body = (angle) => () => { camera.position.set(Math.sin(angle) * 9.6, 2, -Math.cos(angle) * 9.6); camera.lookAt(0, 1.95, 0); };
    const face = (height) => { camera.position.set(0.55, height - 0.52, -2.7); camera.lookAt(0, height - 0.55, 0); };
    // The player, for comparison: face from the front and from one side, beside resident 11's.
    const { Palette } = await import("/src/city/kit.ts");
    const { createCourierModel, animateHuman } = await import("/src/courier/models.ts");
    const player = createCourierModel(new Palette(), true);
    if (player.figure) {
      const gait = createHumanGait();
      updateHumanGait(gait, { dt: 1 / 60, distance: 0, speed: 0, heading: 0, y: 0, reduced: false, scale: player.figure.scale, pace: player.figure.pace, leg: player.figure.leg });
      animateHuman(player, humanPose(gait, createFigurePose(), player.figure.leg));
    }
    function compare() {
      const size = 500, canvas = document.createElement("canvas");
      canvas.width = size * 4; canvas.height = size;
      const pen = canvas.getContext("2d");
      renderer.setSize(size, size, false); composer.resize(size, size);
      camera.aspect = 1; camera.updateProjectionMatrix();
      const shots = [[player.group, 0.15], [player.group, 0.75], [people[11].group, 0.15], [people[11].group, 0.75]];
      for (const [slot, [group, angle]] of shots.entries()) {
        const scene = new T.Scene();
        scene.add(group); scene.updateMatrixWorld(true);
        const top = new T.Box3().setFromObject(group).max.y;
        camera.position.set(Math.sin(angle) * 2.3, top - 0.5, -Math.cos(angle) * 2.3); camera.lookAt(0, top - 0.52, 0);
        composer.render(scene, camera);
        pen.drawImage(renderer.domElement, slot * size, 0);
        scene.remove(group);
      }
      return canvas.toDataURL("image/png");
    }
    return {
      compare: compare(),
      front: sheet(250, 440, body(0)),
      "three-quarter": sheet(250, 440, body(0.7)),
      back: sheet(250, 440, body(Math.PI - 0.5)),
      faces: sheet(250, 250, face),
    };
  });
  for (const [name, data] of Object.entries(sheets)) {
    await writeFile(`${output}/${label}-${name}.png`, Buffer.from(data.split(",")[1], "base64"));
  }
  if (errors.length) throw new Error(errors.join("; "));
  console.log(`Wrote ${Object.keys(sheets).map((name) => `${output}/${label}-${name}.png`).join(", ")}`);
} finally {
  await browser.close();
}
