---
name: openrouter-3d
description: "Generate textured 3D models (GLB and other mesh formats) from an image or text prompt with OpenRouter's asynchronous 3D API. Use when the user asks to turn a photo, drawing, or description into a 3D model, mesh, GLB, or game or print asset, wants a stylized 3D character from a photo, wants to change a 3D model they generated, asks which 3D models OpenRouter has, has a GLB to check or preview in a browser, or needs to resume or download a 3D job."
---

# OpenRouter 3D

Generate 3D models with OpenRouter's async `POST /api/alpha/3d`. Requires `OPENROUTER_API_KEY` (get one at https://openrouter.ai/keys), `bash`, `curl`, and `jq`. If the key is unset, stop and ask.

This is an alpha API: models, prices, and parameters can change. `GET https://openrouter.ai/api/alpha/3d` returns a live guide with the current schemas. Trust it over this file.

## Pick a workflow

| The user has or wants | Do this |
|---|---|
| A photo or drawing to turn into 3D | [Prepare the image](#prepare-the-image), [generate](#generate), [check](#check-and-preview), preview |
| A cartoon, toy, or film-style character from a photo | Follow [stylized-character.md](references/stylized-character.md). The user picks a design before you pay for 3D. |
| A description only | [Generate](#generate) with `--prompt`, check, preview |
| Photos of the same subject from several sides | Follow [multi-view.md](references/multi-view.md) |
| A change to a model you already made | Follow [change-a-model.md](references/change-a-model.md). Edit the 2D image, then generate again. |
| A GLB to look at in a browser | [`preview.ts`](#check-and-preview) |
| "Which 3D models are there?" or "What does it cost?" | [Find a model](#find-a-model) |
| An interrupted or finished job | `generate-3d.sh --job ID` |

Rigging and animation are not available. Say so before generating if the user needs them.

## Ask before you spend

`generate-3d.sh` and `prepare-image.ts` print a price and stop unless you pass `--yes`.

1. Run without `--yes`.
2. Tell the user the price. If the script names options that can change it, look up this model's surcharges in the [live guide](https://openrouter.ai/api/alpha/3d) and add them. If the guide does not say, tell the user that the effect is unknown. The final charge is `usage.cost` in the finished job.
3. Add `--yes` only after the user agrees. A yes covers that one run. Ask again before a retry with new settings.

## Set up the optional tools

`generate-3d.sh` needs no setup. The `.ts` tools need Node.js 22.12 or later and one install:

```bash
# <skill-path> is the directory that contains this SKILL.md
cd <skill-path>/scripts && npm install
```

Run them from `<skill-path>/scripts` and use absolute paths for the user's files.

## Find a model

3D models are **not** in `/api/v1/models`, even with `output_modalities=all`. Use their own endpoint:

```bash
curl -sS https://openrouter.ai/api/alpha/3d/models \
  -H "Authorization: Bearer $OPENROUTER_API_KEY" \
  | jq '.data[] | {id, input_modalities, pricing, supported_parameters}'
```

- `input_modalities`: whether the model takes text, images, or both, and its image format, byte, and pixel limits.
- `pricing.image_request` is the base USD price from an image and `pricing.request` from text. Options can add surcharges, which differ by model and are only in the live guide.
- `supported_parameters`: the `output_format` values you can request, the `face_count` range, and whether `enable_pbr` and `images` work. `output_modalities` can list more formats than `output_format` accepts.

## Prepare the image

The mesh copies what is in the picture, including its mistakes. Use one whole subject with its limbs apart. The model invents every side it cannot see.

```bash
npx tsx prepare-image.ts /path/photo.jpg --model tencent/hy-3d-3.6 --output /path/prepared.png
```

This removes the background (paid), crops to the subject, centers it on white, and fits the model's size limits. It reads the real format from the file, since extensions are often wrong. `--keep-background` skips the paid step, which suits images that already have a plain background.

**Look at the result before generating.** Check for missing ears, feet, or tails, and for leftover background.

`generate-3d.sh` rejects local images that are too large in bytes, and PNGs with the wrong pixel size. It cannot read the pixel size of JPEG or WebP files, so run those through `prepare-image.ts`.

## Generate

```bash
bash <skill-path>/scripts/generate-3d.sh --model tencent/hy-3d-3.6 \
  --image prepared.png --pbr --output model.glb
```

| Option | Request field | Notes |
|---|---|---|
| `--image SRC` / `--prompt TEXT` | `image_url` / `prompt` | Exactly one. Local file or `https://` URL. |
| `--view ROLE=SRC` | `images[]` | Repeatable. See [multi-view.md](references/multi-view.md). |
| `--faces N` | `face_count` | About 50,000 suits web and games. 500,000 or more suits renders and sculpting. Without it, `tencent/hy-3d-3.6` returns about 2 million. |
| `--pbr` | `enable_pbr` | Adds metallic, roughness, and normal maps. |
| `--format FMT` | `output_format` | Omit for the model's default. |
| `--provider-options JSON` | `provider.options` | Settings only one provider has. See [models.md](references/models.md). |
| `--job ID` | | Resume or download an existing job at no new charge. |

Generation usually takes 4 to 8 minutes and can queue first, so tell the user and run it in the background if you can. The script prints the job ID on submit. **If it is interrupted, resume with `--job`. Never submit again to check progress: that is a second charge.**

## Check and preview

```bash
npx tsx check-mesh.ts /path/model.glb   # writes model-check.png
npx tsx preview.ts /path/model.glb      # writes model.html
```

**Look at `model-check.png` before calling the model done.** It shows the front, back, both sides, a close-up, and an untextured view. Count the limbs, compare the eyes, tail, and outline with the input image, and look at the sides the photo did not show. If the face is in another tile, such as "Right side", run it again with `--front right`. It needs Chrome, Chromium, or Edge. Without one, ask the user to open the preview and check.

`model.html` is one offline file for the user, with about 150,000 triangles and 2K textures. The GLB is unchanged and keeps full detail. Both tools read GLB only.

Tell the user the total cost, the file paths, and any visible flaws. Do not generate again to fix a flaw without asking.

## Without the script

1. `POST /api/alpha/3d` returns `202` with `{ id, polling_url }`. Send base64 images from a file (`--data-binary @body.json`), because they exceed the command-line length limit.
2. `GET <polling_url>` every 5 to 10 seconds until `completed`, `failed`, or `expired`.
3. `GET` the URL in `unsigned_urls[0]` with the API key. It answers `302`. Fetch the `Location` URL **without** the API key.
4. Compare the file size with `metadata.size_bytes`. Dropped connections leave a truncated file that can still open. Resume with `curl -C -`.

Files are deleted from OpenRouter at `expires_at`, so download them right away.

## Errors

| Status | Meaning |
|---|---|
| `400` | Invalid field. `errors[]` names each one. |
| `402` | Not enough credits, or a spend limit was reached. |
| `403` | The key is restricted to a non-Global data region, or cannot use the model or file. |
| `410` | The file has expired. |
| `413` | The image or request is too large. |
| `429` | Rate limited. Wait, then retry. |

A job that is unfinished after 30 minutes becomes `failed` and is not charged.

## References

- [Stylized character](references/stylized-character.md)
- [Several views](references/multi-view.md)
- [Change a finished model](references/change-a-model.md)
- [Model quirks](references/models.md)
- [Live 3D API guide](https://openrouter.ai/api/alpha/3d)
- [OpenRouter documentation](https://openrouter.ai/docs)
