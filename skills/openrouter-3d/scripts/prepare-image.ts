import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";
import {
  BACKGROUND_MODEL, FAINT_ALPHA, IMAGES_ENDPOINT, MODELS_ENDPOINT,
  detectImageFormat, fail, imageLimits, readInput, requireApiKey, squareLayout, subjectBox,
} from "./lib.js";

const USAGE = `Usage: npx tsx prepare-image.ts INPUT --model ID [--output FILE] [--keep-background] [--yes]

Crop a local PNG, JPEG, WebP, or GIF to its subject and center it on a white square
that fits the 3D model's limits.

  --model ID          3D model the image is for
  --output FILE       Default: prepared.png
  --keep-background   Skip background removal. Free.
  --yes               Pay for background removal. Without it, print the price and exit.`;

const DEFAULT_SIDE = 2048;

async function getJson(url: string, init?: RequestInit): Promise<any> {
  const res = await fetch(url, init);
  if (!res.ok) fail(`${url} returned HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

async function removeBackground(image: Buffer, apiKey: string): Promise<{ image: Buffer; cost: number | null }> {
  const { width, height } = await sharp(image).metadata();
  if (Math.min(width, height) < 256) fail(`${BACKGROUND_MODEL} needs at least 256 pixels per side. Use a larger image or --keep-background`);
  // No prompt: this model rejects one with a 400.
  const result = await getJson(IMAGES_ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: BACKGROUND_MODEL,
      input_references: [{ type: "image_url", image_url: { url: `data:image/png;base64,${image.toString("base64")}` } }],
    }),
  });
  const b64 = result.data?.[0]?.b64_json;
  if (!b64) fail("background removal returned no image");
  return { image: Buffer.from(b64, "base64"), cost: result.usage?.cost ?? null };
}

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      model: { type: "string" },
      output: { type: "string", default: "prepared.png" },
      "keep-background": { type: "boolean", default: false },
      yes: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
} catch (error) {
  fail(`${(error as Error).message}\n\n${USAGE}`);
}
if (args.values.help) {
  console.log(USAGE);
  process.exit(0);
}
const [input, ...extra] = args.positionals;
const { model, output, yes, "keep-background": keepBackground } = args.values;
if (!input || extra.length > 0 || !model) fail(`give one input image and --model\n\n${USAGE}`);
if (resolve(input) === resolve(output)) fail("--output would overwrite the input");

const source = readInput(input);
const format = detectImageFormat(source);
if (!format) fail(`${input} is not a PNG, JPEG, WebP, or GIF. Convert it first`);

const apiKey = requireApiKey();
const { data: models } = await getJson(MODELS_ENDPOINT, { headers: { Authorization: `Bearer ${apiKey}` } });
let limits;
try {
  limits = imageLimits(models, model);
} catch (error) {
  fail((error as Error).message);
}

if (!keepBackground && !yes) {
  const { endpoints } = await getJson(`${IMAGES_ENDPOINT}/models/${BACKGROUND_MODEL}/endpoints`);
  const price = endpoints?.[0]?.pricing?.[0]?.cost_usd;
  if (price === undefined) fail(`${BACKGROUND_MODEL} lists no price, so nothing can be quoted`);
  console.error(`${BACKGROUND_MODEL}: $${price} for this image\nNothing submitted. Add --yes to run it, or --keep-background to skip it for free.`);
  process.exit(0);
}

// Apply the camera's rotation tag, which would otherwise be lost.
let image: Buffer = await sharp(source).rotate()
  .resize({ width: DEFAULT_SIDE, height: DEFAULT_SIDE, fit: "inside", withoutEnlargement: true })
  .png().toBuffer();
let cost: number | null = 0;
if (!keepBackground) ({ image, cost } = await removeBackground(image, apiKey));

const { data: pixels, info } = await sharp(image).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const found = subjectBox(pixels, info.width, info.height);
if (!found) console.error("Warning: could not tell the subject from its background, so the whole image was kept.");
const box = found ?? { left: 0, top: 0, width: info.width, height: info.height };
for (let i = 3; i < pixels.length; i += 4) if (pixels[i] <= FAINT_ALPHA) pixels[i] = 0;
const subject = await sharp(pixels, { raw: { width: info.width, height: info.height, channels: 4 } })
  .extract(box).png().toBuffer();

async function render(side: number): Promise<Buffer> {
  const { width, height, left, top } = squareLayout(box, side);
  const resized = await sharp(subject).resize(width, height, { fit: "fill" }).png().toBuffer();
  return sharp({ create: { width: side, height: side, channels: 3, background: "white" } })
    .composite([{ input: resized, left, top }]).png().toBuffer();
}

const natural = Math.round(Math.max(box.width, box.height) / 0.88);
let side = Math.max(limits.minSide, Math.min(natural, DEFAULT_SIDE, limits.maxSide));
let result = await render(side);
while (result.length > limits.maxBytes && side > limits.minSide) {
  side = Math.max(limits.minSide, Math.floor(side * 0.85));
  result = await render(side);
}
if (result.length > limits.maxBytes) fail(`could not fit the image into ${limits.maxBytes} bytes`);
writeFileSync(output, result);

console.log(JSON.stringify({
  saved: resolve(output), input_format: format, subject: box, side, bytes: result.length,
  background_removed: !keepBackground, cost,
}, null, 2));
