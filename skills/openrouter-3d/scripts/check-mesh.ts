import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import puppeteer from "puppeteer-core";
import { buildPreview, countTriangles, describeTextures, readGlb } from "./glb.js";
import { fail, findChrome } from "./lib.js";

const USAGE = `Usage: npx tsx check-mesh.ts MODEL.glb [--output FILE] [--front SIDE]

Render the front, back, both sides, a close-up, and an untextured view into one PNG.

  --output FILE   Default: the model's name with -check.png
  --front SIDE    The tile that shows the subject's real front: front, back, left, or
                  right. Default: front. Set it when the subject faces another way.`;

const TILE = 720;
const SIDES = ["front", "right", "back", "left"];

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      output: { type: "string" },
      front: { type: "string", default: "front" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (!args.values.help && args.positionals.length !== 1) throw new Error("give one GLB file");
  if (!SIDES.includes(args.values.front)) throw new Error(`--front must be one of ${SIDES.join(", ")}`);
} catch (error) {
  fail(`${(error as Error).message}\n\n${USAGE}`);
}
if (args.values.help) {
  console.log(USAGE);
  process.exit(0);
}
const [input] = args.positionals;
const output = args.values.output ?? `${input.replace(/\.glb$/i, "")}-check.png`;
if (resolve(input) === resolve(output)) fail("--output would overwrite the model");

const doc = await readGlb(input);
const facts = { triangles: countTriangles(doc), textures: describeTextures(doc) };

const executablePath = findChrome();
if (!executablePath) {
  console.log(JSON.stringify({ saved: null, ...facts }, null, 2));
  fail("no Chrome, Chromium, or Edge found, so nothing was rendered. Set CHROME_PATH, or build a page with preview.ts and ask the user to open it and check the model");
}

const { html } = await buildPreview(doc, input, { maxTriangles: 400_000, maxTexture: 2048 });
const dir = mkdtempSync(join(tmpdir(), "check-mesh-"));
let browser;
let problem: string | undefined;
try {
  const page = join(dir, "preview.html");
  writeFileSync(page, html);
  browser = await puppeteer.launch({
    executablePath,
    // Software WebGL covers machines without a GPU. Chrome cannot sandbox root.
    args: ["--enable-unsafe-swiftshader", ...(process.getuid?.() === 0 ? ["--no-sandbox"] : [])],
  });
  const tab = await browser.newPage();
  await tab.goto(pathToFileURL(page).href);
  await tab.waitForSelector("html[data-ready]", { timeout: 120_000 });
  const state = await tab.evaluate(`document.documentElement.dataset.ready === "true" ? "" : document.getElementById("info").textContent`);
  if (state) throw new Error(String(state));
  const url = await tab.evaluate(`renderSheet(${JSON.stringify(args.values.front)}, ${TILE})`);
  writeFileSync(output, Buffer.from(String(url).split(",")[1], "base64"));
} catch (error) {
  problem = (error as Error).message;
} finally {
  await browser?.close();
  rmSync(dir, { recursive: true, force: true });
}
if (problem) fail(`could not render ${input}: ${problem}`);
console.log(JSON.stringify({ saved: resolve(output), ...facts }, null, 2));
