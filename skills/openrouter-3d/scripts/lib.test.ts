import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Document, NodeIO } from "@gltf-transform/core";
import { EXTMeshoptCompression } from "@gltf-transform/extensions";
import { MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";
import { buildPreview, countTriangles, readGlb } from "./glb.js";
import { detectImageFormat, fillTemplate, findChrome, imageLimits, squareLayout, subjectBox, wholeNumber } from "./lib.js";

const scripts = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "openrouter-3d-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const image = {
  type: "image",
  supported_inputs: {
    formats: { values: ["image/jpeg", "image/png"] },
    max_content_size_bytes: { value: 4000 },
    max_total_content_size_bytes: { value: 6000 },
    side_length: { min: 128, max: 1000 },
  },
};
const models = [
  {
    id: "tencent/both",
    input_modalities: [{ type: "text" }, image],
    pricing: { request: "1.4", image_request: "1.3" },
    supported_parameters: {
      face_count: { min: 3000, max: 1500000 }, output_format: { values: ["glb", "stl"] },
      enable_pbr: { type: "boolean" }, images: { type: "boolean" },
    },
  },
  {
    id: "other/image",
    input_modalities: [{ type: "image", supported_inputs: {} }],
    pricing: { request: "0.504" },
    supported_parameters: { face_count: { min: 10000, max: 3500000 } },
    allowed_passthrough_parameters: ["texture"],
  },
  {
    id: "tencent/hy-3d-3.6",
    input_modalities: [{ type: "text" }, image],
    pricing: { request: "1.4", image_request: "1.3" },
    supported_parameters: {
      face_count: { min: 3000, max: 1500000 }, output_format: { values: ["glb"] },
      enable_pbr: { type: "boolean" }, images: { type: "boolean" },
    },
  },
  {
    id: "tencent/hy-3d-3.1",
    input_modalities: [{ type: "text" }],
    pricing: { request: "0.4" },
    supported_parameters: {
      face_count: { min: 3000, max: 1500000 }, output_format: { values: ["glb", "stl"] }, enable_pbr: { type: "boolean" },
    },
  },
  { id: "tencent/text", input_modalities: [{ type: "text" }], pricing: { request: "0.4" }, supported_parameters: {} },
];

// A stand-in for curl that serves the model list and fails on anything else, so
// no test can submit a job.
writeFileSync(join(dir, "models.json"), JSON.stringify({ data: models }));
writeFileSync(join(dir, "curl"), `#!/usr/bin/env bash
case "$*" in *"/alpha/3d/models"*) cat "${dir}/models.json" ;; *) echo "unexpected curl: $*" >&2; exit 99 ;; esac
`);
chmodSync(join(dir, "curl"), 0o755);

function generate(...args: string[]) {
  const run = spawnSync("bash", [join(scripts, "generate-3d.sh"), ...args], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, OPENROUTER_API_KEY: "test" },
  });
  return { status: run.status, stderr: run.stderr };
}

async function png(name: string, width: number, height: number, padding = 0): Promise<string> {
  const path = join(dir, name);
  const bytes = await sharp({ create: { width, height, channels: 3, background: "red" } }).png().toBuffer();
  writeFileSync(path, Buffer.concat([bytes, Buffer.alloc(padding)]));
  return path;
}

test("quotes each model's own surcharges", async () => {
  const photo = await png("photo.png", 200, 200);
  const quote = (model: string, ...args: string[]) => {
    const run = generate("--model", model, ...args);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stderr, /usage\.cost/);
    assert.match(run.stderr, /Nothing submitted/);
    return run.stderr;
  };
  const extras = ["--pbr", "--faces", "50000"];

  const free = quote("tencent/hy-3d-3.6", "--image", photo, ...extras);
  assert.match(free, /Base price: +\$1\.30\n/);
  assert.match(free, /PBR: \+\$0\.00\n/);
  assert.match(free, /Expected charge: \$1\.30\n/);

  const views = ["--view", `back_view=${photo}`, "--view", `left_view=${photo}`];
  assert.match(quote("tencent/hy-3d-3.6", "--image", photo, ...views, ...extras), /Expected charge: \$1\.70\n/);
  assert.match(quote("tencent/hy-3d-3.6", "--prompt", "a boat", ...extras), /Expected charge: \$1\.40\n/);

  assert.match(quote("tencent/hy-3d-3.1", "--prompt", "a boat"), /Expected charge: \$0\.40\n/);
  assert.match(quote("tencent/hy-3d-3.1", "--prompt", "a boat", ...extras), /Expected charge: \$0\.80\n/);
  assert.match(quote("tencent/hy-3d-3.1", "--prompt", "a boat", "--format", "stl"), /Expected charge: \$0\.50\n/);
});

test("gives no expected charge when an option's price is unknown", async () => {
  const photo = await png("p.png", 200, 200);
  for (const model of ["other/image", "tencent/both"]) {
    const run = generate("--model", model, "--image", photo, "--faces", "20000");
    assert.match(run.stderr, /Unknown effect on price: custom face count/);
    assert.doesNotMatch(run.stderr, /Expected charge/);
  }
  assert.match(generate("--model", "other/image", "--image", photo).stderr, /Expected charge: \$0\.504\n/);
});

test("rejects bad images before quoting", async () => {
  const run = async (...args: string[]) => generate("--model", "tencent/both", "--image", ...args);
  const heavy = await png("heavy.png", 200, 200, 5000);
  const medium = await png("medium.png", 200, 200, 2500);
  writeFileSync(join(dir, "webp.png"), await sharp({ create: { width: 200, height: 200, channels: 3, background: "red" } }).webp().toBuffer());

  assert.match((await run(heavy)).stderr, /accepts at most 4000 bytes per image/);
  assert.match((await run(medium, "--view", `back_view=${medium}`)).stderr, /add up to more than 6000 bytes/);
  assert.match((await run(await png("small.png", 100, 200))).stderr, /100x200 pixels/);
  assert.match((await run(await png("wide.png", 1001, 128))).stderr, /1001x128 pixels/);
  assert.match((await run(join(dir, "webp.png"))).stderr, /does not accept image\/webp/);
  assert.equal((await run(heavy)).status, 1);
});

test("rejects bad arguments", async () => {
  const photo = await png("args.png", 200, 200);
  const cases: [string[], RegExp][] = [
    [["--prompt", "x"], /--model is required/],
    [["--model", "tencent/both"], /--prompt or --image is required/],
    [["--model", "tencent/both", "--prompt", "x", "--image", photo], /not both/],
    [["--model", "nope", "--prompt", "x"], /not a 3D model/],
    [["--model", "tencent/text", "--image", photo], /does not accept image input/],
    [["--model", "tencent/both", "--prompt", "x", "--faces", "10"], /--faces must fit/],
    [["--model", "tencent/both", "--prompt", "x", "--faces", "many"], /whole number/],
    [["--model", "tencent/both", "--prompt", "x", "--format", "fbx"], /--format must be one of/],
    [["--model", "tencent/both", "--prompt", "x", "--view", `back_view=${photo}`], /--view needs --image/],
    [["--model", "other/image", "--image", photo, "--pbr"], /does not support --pbr/],
    [["--model", "other/image", "--image", photo, "--provider-options", "nope"], /must be JSON/],
    [["--model", "other/image", "--image", photo, "--provider-options", '{"seed":{"bad":1}}'], /accepts these provider options/],
    [["--wat"], /unknown option/],
  ];
  for (const [args, message] of cases) {
    const run = generate(...args);
    assert.equal(run.status, 1, args.join(" "));
    assert.match(run.stderr, message);
  }
});

test("detects formats from bytes", async () => {
  const base = sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } });
  for (const format of ["png", "jpeg", "webp", "gif"] as const) {
    assert.equal(detectImageFormat(await base.clone().toFormat(format).toBuffer()), format);
  }
  assert.equal(detectImageFormat(Buffer.from("<svg></svg>")), undefined);
  assert.equal(detectImageFormat(Buffer.alloc(0)), undefined);
});

test("finds the subject and ignores faint residue", () => {
  const rgba = new Uint8Array(20 * 10 * 4);
  const set = (x: number, y: number, alpha: number) => { rgba[(y * 20 + x) * 4 + 3] = alpha; };
  set(0, 0, 20);
  set(5, 2, 255);
  set(9, 7, 200);
  assert.deepEqual(subjectBox(rgba, 20, 10), { left: 5, top: 2, width: 5, height: 6 });
});

test("finds the subject on a plain backdrop, and gives up on a busy one", () => {
  const rgba = new Uint8Array(10 * 10 * 4).fill(255);
  rgba.set([200, 0, 0], (4 * 10 + 3) * 4);
  assert.deepEqual(subjectBox(rgba, 10, 10), { left: 3, top: 4, width: 1, height: 1 });
  rgba.set([0, 0, 0], 0);
  assert.equal(subjectBox(rgba, 10, 10), undefined);
});

test("centers the subject with a 6% margin", () => {
  assert.deepEqual(squareLayout({ left: 0, top: 0, width: 200, height: 100 }, 1000), { width: 880, height: 440, left: 60, top: 280 });
});

test("reads limits per model", () => {
  assert.deepEqual(imageLimits(models as never, "tencent/both"), { maxBytes: 4000, minSide: 128, maxSide: 1000 });
  assert.throws(() => imageLimits(models as never, "tencent/text"), /does not accept image input/);
  assert.throws(() => imageLimits(models as never, "nope"), /not a 3D model/);
});

test("checks numbers, templates, and the Chrome path", () => {
  assert.equal(wholeNumber("150", "--n", 100), 150);
  for (const bad of ["x", "1.5", "99"]) assert.throws(() => wholeNumber(bad, "--n", 100));
  assert.equal(fillTemplate("__A__ __B__ __C__", { A: "__B__", B: "$&" }), "__B__ $& __C__");
  assert.equal(findChrome({ PATH: "" }, []), undefined);
  assert.equal(findChrome({ CHROME_PATH: "/missing" }), undefined);
});

/** Two placements of one untextured triangle mesh, plus a second mesh, without normals. */
function plainScene(): Document {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const mesh = (size: number) => doc.createMesh().addPrimitive(doc.createPrimitive().setAttribute("POSITION",
    doc.createAccessor().setType("VEC3").setBuffer(buffer).setArray(new Float32Array([0, 0, 0, size, 0, 0, 0, size, 0]))));
  const shared = mesh(1);
  doc.createScene()
    .addChild(doc.createNode().setMesh(shared).setTranslation([-2, 0, 0]))
    .addChild(doc.createNode().setMesh(shared).setTranslation([2, 0, 0]).setScale([2, 2, 2]))
    .addChild(doc.createNode().setMesh(mesh(3)));
  return doc;
}

test("counts triangles as drawn and builds an offline page", async () => {
  const path = join(dir, "plain.glb");
  writeFileSync(path, await new NodeIO().writeBinary(plainScene()));
  const doc = await readGlb(path);
  assert.equal(countTriangles(doc), 3);
  const { html, full, preview } = await buildPreview(doc, path, { maxTriangles: 1000, maxTexture: 256 });
  assert.deepEqual([full, preview], [3, 3]);
  // assert.ok keeps a failure from printing the whole page.
  assert.ok(html.includes("The MIT License"));
  assert.ok(!/<script[^>]+src=|<link|__(TITLE|LICENSE|INFO|MODEL|SCRIPT)__/.test(html));
});

test("previews a Meshopt-compressed GLB", async () => {
  await MeshoptEncoder.ready;
  const path = join(dir, "meshopt.glb");
  const packed = plainScene();
  packed.createExtension(EXTMeshoptCompression).setRequired(true);
  const io = new NodeIO().registerExtensions([EXTMeshoptCompression]).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
  writeFileSync(path, await io.writeBinary(packed));
  assert.ok(readFileSync(path).includes("EXT_meshopt_compression"));
  const { html, full } = await buildPreview(await readGlb(path), path, { maxTriangles: 1000, maxTexture: 256 });
  assert.equal(full, 3);
  const [, model] = html.match(/id="model"[^>]*>([^<]+)</)!;
  assert.ok(!Buffer.from(model, "base64").includes("EXT_meshopt_compression"));
});

test("rejects a truncated GLB", async () => {
  const path = join(dir, "cut.glb");
  const bytes = Buffer.from(await new NodeIO().writeBinary(plainScene()));
  writeFileSync(path, bytes.subarray(0, bytes.length - 8));
  const run = spawnSync(process.execPath, ["--import", "tsx", join(scripts, "preview.ts"), path], { encoding: "utf8", cwd: scripts });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /cut short/);
  assert.equal(readFileSync(path).length, bytes.length - 8);
});
