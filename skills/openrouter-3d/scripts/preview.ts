import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { type PreviewOptions, buildPreview, readGlb } from "./glb.js";
import { fail, wholeNumber } from "./lib.js";

const USAGE = `Usage: npx tsx preview.ts MODEL.glb [--output FILE] [--triangles N] [--texture-size N]

Build one HTML file that shows the model in any browser, offline. The GLB is not changed.

  --output FILE       Default: the model's name with .html
  --triangles N       Most triangles to keep. Default: 150000
  --texture-size N    Longest texture side in pixels. Default: 2048`;

let options: PreviewOptions & { input: string; output: string };
try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      output: { type: "string" },
      triangles: { type: "string", default: "150000" },
      "texture-size": { type: "string", default: "2048" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    process.exit(0);
  }
  if (positionals.length !== 1) throw new Error("give one GLB file");
  const [input] = positionals;
  options = {
    input,
    output: values.output ?? `${input.replace(/\.glb$/i, "")}.html`,
    maxTriangles: wholeNumber(values.triangles, "--triangles", 100),
    maxTexture: wholeNumber(values["texture-size"], "--texture-size", 16),
  };
} catch (error) {
  fail(`${(error as Error).message}\n\n${USAGE}`);
}
if (resolve(options.input) === resolve(options.output)) fail("--output would overwrite the model");

const { html, full, preview } = await buildPreview(await readGlb(options.input), options.input, options);
writeFileSync(options.output, html);
console.log(JSON.stringify({
  saved: resolve(options.output), bytes: Buffer.byteLength(html), preview_triangles: preview, full_triangles: full,
}, null, 2));
