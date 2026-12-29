import { readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Logger, NodeIO, Primitive, type Document } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { dedup, listTextureSlots, prune, quantize, simplify, weld } from "@gltf-transform/functions";
import { build } from "esbuild";
import { MeshoptDecoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";
import { escapeHtml, fail, fillTemplate, readInput } from "./lib.js";

const SCRIPTS = dirname(fileURLToPath(import.meta.url));

export async function readGlb(path: string): Promise<Document> {
  const bytes = readInput(path);
  if (bytes.toString("latin1", 0, 4) !== "glTF") fail(`${path} is not a GLB file`);
  if (bytes.readUInt32LE(8) !== bytes.length) {
    fail(`${path} is ${bytes.length} bytes but its header says ${bytes.readUInt32LE(8)}. The download was cut short`);
  }
  if (bytes.subarray(20, 20 + bytes.readUInt32LE(12)).includes("KHR_draco_mesh_compression")) {
    fail(`${path} has Draco-compressed geometry, which this tool cannot read. Export it without compression first`);
  }
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
  try {
    return (await io.readBinary(bytes)).setLogger(new Logger(Logger.Verbosity.ERROR));
  } catch (error) {
    fail(`could not read ${path}: ${(error as Error).message}`);
  }
}

function primitiveTriangles(primitive: Primitive): number {
  const count = primitive.getIndices()?.getCount() ?? primitive.getAttribute("POSITION")?.getCount() ?? 0;
  switch (primitive.getMode()) {
    case Primitive.Mode.TRIANGLES: return Math.floor(count / 3);
    case Primitive.Mode.TRIANGLE_STRIP:
    case Primitive.Mode.TRIANGLE_FAN: return Math.max(0, count - 2);
    default: return 0;
  }
}

/** Triangles as drawn: a mesh placed twice counts twice. */
export function countTriangles(doc: Document): number {
  let total = 0;
  const root = doc.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  scene?.traverse((node) => {
    for (const primitive of node.getMesh()?.listPrimitives() ?? []) total += primitiveTriangles(primitive);
  });
  return total;
}

export function describeTextures(doc: Document) {
  return doc.getRoot().listTextures().map((texture) => {
    const [width, height] = texture.getSize() ?? [0, 0];
    return { used_for: listTextureSlots(texture), width, height, type: texture.getMimeType() };
  });
}

async function simplifyTo(doc: Document, target: number): Promise<void> {
  await MeshoptSimplifier.ready;
  await doc.transform(weld());
  // Start with the least visible change and loosen only if the mesh stays too dense.
  for (const error of [0.002, 0.01, 0.05]) {
    const now = countTriangles(doc);
    if (now <= target * 1.05) return;
    await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: target / now, error }));
  }
}

async function shrinkTextures(doc: Document, maxSide: number): Promise<void> {
  const seeThrough = new Set(doc.getRoot().listMaterials()
    .filter((material) => material.getAlphaMode() !== "OPAQUE").map((material) => material.getBaseColorTexture()));
  for (const texture of doc.getRoot().listTextures()) {
    const image = texture.getImage();
    if (!image) continue;
    if (texture.getMimeType() === "image/ktx2") fail("this model has KTX2 textures, which the preview cannot show. Convert them to PNG or JPEG first");
    const resized = sharp(image).resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true });
    if (seeThrough.has(texture)) {
      texture.setImage(await resized.png().toBuffer()).setMimeType("image/png");
    } else {
      texture.setImage(await resized.removeAlpha().jpeg({ quality: 88 }).toBuffer()).setMimeType("image/jpeg");
    }
  }
}

async function bundleViewer(source: string): Promise<string> {
  const result = await build({
    stdin: { contents: source, resolveDir: SCRIPTS, loader: "js" },
    bundle: true, minify: true, format: "esm", write: false, legalComments: "none", logLevel: "silent",
  });
  return result.outputFiles[0].text.replaceAll("</script", "<\\/script");
}

export type PreviewOptions = { maxTriangles: number; maxTexture: number };

/** Turn a GLB into one self-contained HTML page. `doc` is changed in place. */
export async function buildPreview(doc: Document, path: string, options: PreviewOptions) {
  const full = countTriangles(doc);
  if (full === 0) fail(`${path} has no triangles to show`);
  for (const animation of doc.getRoot().listAnimations()) animation.dispose();
  await doc.transform(dedup());
  await simplifyTo(doc, options.maxTriangles);
  await shrinkTextures(doc, options.maxTexture);
  await doc.transform(prune(), quantize());
  // Write plain geometry: the page has no decoder.
  doc.disposeExtension(EXTMeshoptCompression.EXTENSION_NAME);
  const preview = countTriangles(doc);

  const glb = await new NodeIO().registerExtensions(ALL_EXTENSIONS).writeBinary(doc);
  const template = readFileSync(`${SCRIPTS}/viewer-template.html`, "utf8");
  const [, source] = template.match(/<script type="module">([\s\S]*?)<\/script>/)!;
  const license = readFileSync(fileURLToPath(new URL("../LICENSE", import.meta.resolve("three"))), "utf8");
  const count = (n: number) => n.toLocaleString("en-US");
  const html = fillTemplate(template.replace(source, "__SCRIPT__"), {
    TITLE: escapeHtml(basename(path)),
    LICENSE: `This page includes Three.js (https://threejs.org).\n\n${license.trim()}`,
    INFO: preview === full ? `${count(full)} triangles.` : `Preview: ${count(preview)} of ${count(full)} triangles.`,
    MODEL: Buffer.from(glb).toString("base64"),
    SCRIPT: await bundleViewer(source),
  });
  return { html, full, preview };
}
