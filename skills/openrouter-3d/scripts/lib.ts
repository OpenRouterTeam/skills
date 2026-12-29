import { existsSync, readFileSync } from "node:fs";
import { delimiter, join } from "node:path";

export const MODELS_ENDPOINT = "https://openrouter.ai/api/alpha/3d/models";
export const IMAGES_ENDPOINT = "https://openrouter.ai/api/v1/images";
export const BACKGROUND_MODEL = "recraft/remove-background";

export function fail(message: string): never {
  console.error(`Error: ${message}`);
  process.exit(1);
}

export function requireApiKey(): string {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) fail("set OPENROUTER_API_KEY (https://openrouter.ai/keys)");
  return apiKey;
}

export function readInput(path: string): Buffer {
  if (!existsSync(path)) fail(`no such file: ${path}`);
  return readFileSync(path);
}

export function wholeNumber(value: string, flag: string, min: number): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min) throw new Error(`${flag} must be a whole number of at least ${min}`);
  return n;
}

/** Detect an image format from its bytes. File extensions are often wrong. */
export function detectImageFormat(bytes: Uint8Array): "png" | "jpeg" | "webp" | "gif" | undefined {
  const head = Buffer.from(bytes.subarray(0, 12));
  if (head.subarray(0, 4).toString("hex") === "89504e47") return "png";
  if (head.subarray(0, 3).toString("hex") === "ffd8ff") return "jpeg";
  if (head.toString("latin1", 0, 4) === "RIFF" && head.toString("latin1", 8, 12) === "WEBP") return "webp";
  if (head.toString("latin1", 0, 4) === "GIF8") return "gif";
  return undefined;
}

export type ImageLimits = { maxBytes: number; minSide: number; maxSide: number };

type ThreeDModel = {
  id: string;
  input_modalities: {
    type: string;
    supported_inputs?: {
      max_content_size_bytes?: { value: number };
      side_length?: { min?: number; max?: number };
    };
  }[];
};

export function imageLimits(models: ThreeDModel[], id: string): ImageLimits {
  const model = models.find((m) => m.id === id);
  if (!model) throw new Error(`${id} is not a 3D model. Available: ${models.map((m) => m.id).join(", ")}`);
  const image = model.input_modalities.find((m) => m.type === "image");
  if (!image) throw new Error(`${id} does not accept image input`);
  return {
    maxBytes: image.supported_inputs?.max_content_size_bytes?.value ?? Infinity,
    minSide: image.supported_inputs?.side_length?.min ?? 1,
    maxSide: image.supported_inputs?.side_length?.max ?? Infinity,
  };
}

export type Box = { left: number; top: number; width: number; height: number };

/** Alpha at or below this is background-removal residue, not subject. */
export const FAINT_ALPHA = 32;
/** How far a channel must differ from a plain backdrop to count as subject. */
const BACKDROP_TOLERANCE = 16;

/**
 * Find the subject in raw RGBA pixels. With transparency, that is every pixel
 * that is not nearly transparent. Without it, a plain backdrop is recognized by
 * its matching corners. Returns undefined when neither applies.
 */
export function subjectBox(rgba: Uint8Array, width: number, height: number): Box | undefined {
  const at = (x: number, y: number) => (y * width + x) * 4;
  let transparent = false;
  for (let i = 3; i < rgba.length && !transparent; i += 4) transparent = rgba[i] <= FAINT_ALPHA;

  const corners = [at(0, 0), at(width - 1, 0), at(0, height - 1), at(width - 1, height - 1)];
  const differs = (i: number, j: number) =>
    [0, 1, 2].some((c) => Math.abs(rgba[i + c] - rgba[j + c]) > BACKDROP_TOLERANCE);
  if (!transparent && corners.some((i) => differs(i, corners[0]))) return undefined;
  const isSubject = transparent
    ? (i: number) => rgba[i + 3] > FAINT_ALPHA
    : (i: number) => differs(i, corners[0]);

  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!isSubject(at(x, y))) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < 0 ? undefined : { left, top, width: right - left + 1, height: bottom - top + 1 };
}

export const MARGIN = 0.06;

/** Side of the output square, and the size of the subject inside it. */
export function squareLayout(box: Box, side: number) {
  const scale = (side * (1 - 2 * MARGIN)) / Math.max(box.width, box.height);
  const width = Math.max(1, Math.round(box.width * scale));
  const height = Math.max(1, Math.round(box.height * scale));
  return { width, height, left: Math.round((side - width) / 2), top: Math.round((side - height) / 2) };
}

const CHROME_NAMES = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "chrome.exe", "msedge.exe"];
const CHROME_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
];

export function findChrome(env: NodeJS.ProcessEnv = process.env, paths = CHROME_PATHS): string | undefined {
  if (env.CHROME_PATH) return existsSync(env.CHROME_PATH) ? env.CHROME_PATH : undefined;
  const onPath = (env.PATH ?? "").split(delimiter).filter(Boolean)
    .flatMap((dir) => CHROME_NAMES.map((name) => join(dir, name)));
  return [...onPath, ...paths].find((path) => existsSync(path));
}

/** Put values into the template in one pass, so inserted text is never re-scanned. */
export function fillTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/__([A-Z]+)__/g, (match, key) => values[key] ?? match);
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}
